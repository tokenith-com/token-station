package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"syscall"
	"testing"
	"time"
)

func TestStreamFailureDiagnosticsClassifiesSafeStages(t *testing.T) {
	callerCanceled, cancel := context.WithCancel(context.Background())
	cancel()
	callerDeadline, deadlineCancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer deadlineCancel()
	for _, tc := range []struct {
		name  string
		ctx   context.Context
		err   error
		wrote bool
		code  string
	}{
		{name: "client cancellation", ctx: callerCanceled, err: &ProviderInvocationError{Err: NewHTTPError(499, "request_cancelled", "safe"), Disposition: ProviderErrorClient}, code: "client_cancelled"},
		{name: "idle timeout", ctx: context.Background(), err: errCodexStreamIdle, code: "upstream_idle_timeout"},
		{name: "upstream deadline", ctx: context.Background(), err: NewHTTPError(504, "provider_upstream_timeout", "safe"), code: "upstream_deadline"},
		{name: "proxy timeout", ctx: context.Background(), err: NewHTTPError(504, "provider_proxy_timeout", "safe"), code: "proxy_timeout"},
		{name: "downstream write", ctx: context.Background(), err: syscall.EPIPE, wrote: true, code: "downstream_write"},
		{name: "caller deadline", ctx: callerDeadline, err: context.DeadlineExceeded, code: "caller_deadline"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := streamFailureDiagnostics(tc.ctx, tc.err, tc.wrote, tc.wrote, 7)
			if got["failure_stage"] != tc.code || got["bytes_written"] != int64(7) {
				t.Fatalf("diagnostics=%v, want stage=%q", got, tc.code)
			}
			if _, ok := got["error"]; ok {
				t.Fatal("diagnostics must not include raw error text")
			}
		})
	}
}

func TestStreamAuditPayloadAddsBoundedDiagnostics(t *testing.T) {
	tracker := &streamWriteTracker{writer: io.Discard}
	payload := tracker.auditPayload(504, "provider_upstream_timeout", NewHTTPError(504, "provider_upstream_timeout", "private detail"), Provider{})
	diagnostics, ok := payload["stream_diagnostics"].(map[string]any)
	if !ok || diagnostics["failure_stage"] != "upstream_deadline" || diagnostics["response_started"] != false {
		t.Fatalf("missing diagnostics: %#v", payload)
	}
	if _, ok := diagnostics["error"]; ok {
		t.Fatal("stream diagnostics must remain structured and bounded")
	}
}

func TestStreamDiagnosticsBeforeResourceRelease(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":{"message":"unavailable"}}`)
	}))
	defer upstream.Close()
	for _, leased := range []bool{true, false} {
		t.Run(fmt.Sprintf("leased=%t", leased), func(t *testing.T) {
			app, key := newMetricsFailoverGateway(t, upstream.URL, upstream.URL)
			store := app.store.(*GormStore)
			if !leased {
				tx := store.db.Model(&ProviderResource{}).Where("provider_id IN ?", []string{"prv_metrics_0", "prv_metrics_1"}).Update("max_concurrency", 0)
				if tx.Error != nil || tx.RowsAffected != 2 {
					t.Fatalf("disable leases: rows=%d err=%v", tx.RowsAffected, tx.Error)
				}
			}
			resp := postStream(t, app.Handler(), "/v1/chat/completions", map[string]any{
				"model": "metrics-failover-model", "stream": true,
				"messages": []any{map[string]string{"role": "user", "content": "fixture"}},
			}, key)
			detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
			if err != nil {
				t.Fatal(err)
			}
			var payload struct {
				Diagnostics map[string]any `json:"stream_diagnostics"`
			}
			if err := json.Unmarshal([]byte(detail["payload"].(RequestPayloadLog).ResponseBody), &payload); err != nil {
				t.Fatal(err)
			}
			d := payload.Diagnostics
			if resp.Code != 503 || len(detail["attempts"].([]RouteAttemptLog)) != 2 || d["caller_context"] != "active" || d["attempt_context"] != "active" || d["failure_stage"] != "upstream_invocation" {
				t.Fatalf("unexpected failure state: status=%d diagnostics=%v", resp.Code, d)
			}
		})
	}
}

func TestStreamDiagnosticsOnlyUseFinalAttempt(t *testing.T) {
	tracker := &streamWriteTracker{writer: io.Discard}
	caller, cancel := context.WithCancel(t.Context())
	defer cancel()
	lease, stop := context.WithCancel(context.WithValue(caller, gatewayCallerContextKey{}, caller))
	stop()
	tracker.snapshotAttempt(lease, 1)
	cancel()
	const code = "provider_upstream_unavailable"
	attempts := []RouteAttempt{{Invoked: true, ErrorCode: code}}
	check := func(wantCaller, wantAttempt string) {
		t.Helper()
		payload := tracker.auditPayloadWithContext(t.Context(), attempts, 503, code, NewHTTPError(503, code, "fixture"), Provider{})
		d := payload["stream_diagnostics"].(map[string]any)
		if d["caller_context"] != wantCaller || d["attempt_context"] != wantAttempt {
			t.Fatalf("unexpected diagnostics: %v", d)
		}
	}
	check("active", "canceled")
	attempts = append(attempts, RouteAttempt{ErrorCode: code})
	check("active", "active")
	if _, ok := tracker.auditPayloadWithContext(t.Context(), attempts, 200, "", nil, Provider{})["stream_diagnostics"]; ok {
		t.Fatal("successful failover retained stale failure diagnostics")
	}
}

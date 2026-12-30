package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestGatewayDispatchStopsAfterCallerEnds(t *testing.T) {
	for _, kind := range []string{"live", "canceled", "deadline", "custom cause", "effort deadline"} {
		t.Run(kind, func(t *testing.T) {
			var hits atomic.Int32
			backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				hits.Add(1)
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"id":"fixture","choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}`)
			}))
			defer backup.Close()
			store := newTestMemoryStore(t)
			caller, stop := context.WithCancelCause(t.Context())
			defer stop(nil)
			if strings.HasSuffix(kind, "deadline") {
				var cancel context.CancelFunc
				caller, cancel = context.WithTimeout(caller, 200*time.Millisecond)
				defer cancel()
			}
			routes := []RouteSelection{
				{Provider: Provider{ID: "primary", Type: ProviderOpenAICodex}},
				{Provider: Provider{ID: "backup", Type: ProviderOpenAICompatible, BaseURL: backup.URL}, ProviderModel: "synthetic"},
			}
			calls := 0
			_, route, _, attempts, err := executeRoutedWithStore(caller, store, RoutedCall{Routes: routes}, true, func(ctx context.Context, route RouteSelection, _ bool, _ int) (any, Usage, error) {
				calls++
				if route.Provider.ID == "primary" {
					switch kind {
					case "canceled":
						stop(nil)
					case "custom cause":
						stop(errors.New("synthetic stop"))
					case "deadline", "effort deadline":
						<-caller.Done()
					}
					if kind == "effort deadline" {
						return nil, Usage{}, newProviderHTTPError(400, nil, []byte(`{"error":{"message":"reasoning_effort is unsupported"}}`))
					}
					return nil, Usage{}, classifyCodexHTTPError(503, nil, []byte(`{"error":{"code":"server_error"}}`))
				}
				adapter := OpenAICompatibleAdapter{Client: backup.Client()}
				return adapter.Chat(ctx, route.Provider, route.ProviderModel, ChatCompletionRequest{Model: route.ProviderModel, Messages: []ChatMessage{{Role: "user", Content: "fixture"}}})
			})
			status, code := statusAndCode(err)
			if kind == "live" {
				if calls != 2 || len(attempts) != 2 || hits.Load() != 1 || status != 200 {
					t.Fatalf("live control: calls=%d attempts=%d hits=%d status=%d", calls, len(attempts), hits.Load(), status)
				}
				return
			}
			wantStatus, wantCode := 503, "codex_upstream_unavailable"
			if kind == "effort deadline" {
				wantStatus, wantCode = 400, "provider_invalid_request"
			}
			if calls != 1 || len(attempts) != 1 || hits.Load() != 0 || route.Provider.ID != "primary" || status != wantStatus || code != wantCode || attempts[0].ErrorCode != wantCode {
				t.Fatalf("calls=%d attempts=%d hits=%d final=%d/%s", calls, len(attempts), hits.Load(), status, code)
			}
		})
	}
}

type dispatchCancellationStore struct {
	Store
	cancel           context.CancelFunc
	capacityErr      error
	checks, releases int
}

func (s *dispatchCancellationStore) CheckProviderResourceCapacity(ctx context.Context, _ string) (string, context.Context, error) {
	s.checks++
	s.cancel()
	return "lease", ctx, s.capacityErr
}

func (s *dispatchCancellationStore) ReleaseProviderResourceCapacity(_, _ string) { s.releases++ }

func TestGatewayDispatchStopsDuringCapacityCheck(t *testing.T) {
	for _, tc := range []struct {
		name         string
		err          error
		wantCode     string
		wantReleases int
	}{
		{"capacity rejected", NewHTTPError(503, "capacity_unavailable", "Unavailable"), "capacity_unavailable", 0},
		{"lease acquired", nil, "request_cancelled", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			caller, cancel := context.WithCancel(t.Context())
			defer cancel()
			store := &dispatchCancellationStore{Store: newTestMemoryStore(t), cancel: cancel, capacityErr: tc.err}
			routes := []RouteSelection{{Route: ModelRoute{ProviderResourceID: "resource"}}, {}}
			_, _, _, attempts, err := executeRoutedWithStore(caller, store, RoutedCall{Routes: routes}, false, func(context.Context, RouteSelection, bool, int) (bool, Usage, error) {
				t.Fatal("invoked a provider after cancellation")
				return false, Usage{}, nil
			})
			if store.checks != 1 || store.releases != tc.wantReleases || len(attempts) != 1 || attempts[0].Invoked || AsHTTPError(err).Code != tc.wantCode {
				t.Fatalf("checks=%d releases=%d attempts=%d error=%v", store.checks, store.releases, len(attempts), err)
			}
		})
	}
}

func TestCodexBackoffPreservesTypedUpstreamFailure(t *testing.T) {
	caller, stop := context.WithCancelCause(t.Context())
	defer stop(nil)
	calls := 0
	adapter := CodexSubscriptionAdapter{MaxRequestRetries: 1, Client: &http.Client{Transport: roundTripperFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		stop(errors.New("synthetic cancellation"))
		return &http.Response{StatusCode: 503, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"error":{"code":"server_error"}}`)), Request: r}, nil
	})}}
	_, err := adapter.openResponsesWithRetry(caller, "https://fixture.invalid/responses", ProviderResourceCredentials{AccessToken: "test-token", AccountID: "test-account"}, nil, "test-model", ResponsesRequest{}, nil, nil)
	if calls != 1 || AsHTTPError(err).Code != "codex_upstream_unavailable" {
		t.Fatalf("calls=%d error=%v", calls, err)
	}
}

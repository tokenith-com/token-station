package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/alicebob/miniredis/v2"
	pluginmeta "tokenhub/backend/internal/plugin"
)

func enableSettlementTestWallet(t *testing.T, store *GormStore, key APIKey, model string) {
	t.Helper()
	if err := store.db.Model(&Project{}).Where("id = ?", key.ProjectID).Update("team_id", "settlement-team").Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Model(&Model{}).Where("name = ?", model).Update("input_price_usd_per1_m", 1).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Create(&teamWallet{TeamID: "settlement-team", BalanceMicros: 1_000_000, UpdatedAt: time.Now().UTC()}).Error; err != nil {
		t.Fatal(err)
	}
}

func TestGatewaySynchronousTeamWalletSettlement(t *testing.T) {
	for _, tc := range []struct {
		name, path          string
		cacheHit, failWrite bool
	}{
		{"chat", "/v1/chat/completions", false, false},
		{"responses", "/v1/responses", false, false},
		{"compact", "/v1/responses/compact", false, false},
		{"cached chat", "/v1/chat/completions", true, false},
		{"cached responses", "/v1/responses", true, false},
		{"cached compact", "/v1/responses/compact", true, false},
		{"persistence failure", "/v1/chat/completions", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const output = "unpaid-provider-output"
			const responsesJSON = `{"id":"resp_fixture","status":"completed","output_text":"unpaid-provider-output","usage":{"input_tokens":50000,"output_tokens":1,"total_tokens":50001}}`
			server, store, secret := func() (*Server, *GormStore, string) {
				if tc.path == "/v1/responses/compact" && !tc.cacheHit {
					s, secret := newResponsesCompactCacheFailOpenTestServer(t, output)
					mustCodexSubscriptionAdapterForTest(t, s).Client = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
						return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(responsesJSON)), Request: req}, nil
					})}
					return s, s.store.(*GormStore), secret
				}
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					if tc.path == "/v1/chat/completions" {
						prompt := 50000
						if tc.failWrite {
							prompt = 1
						}
						_ = json.NewEncoder(w).Encode(map[string]any{"id": "chat_fixture", "choices": []any{map[string]any{"message": map[string]string{"role": "assistant", "content": output}}}, "usage": map[string]int{"prompt_tokens": prompt, "completion_tokens": 1, "total_tokens": prompt + 1}})
						return
					}
					_, _ = io.WriteString(w, responsesJSON)
				}))
				t.Cleanup(upstream.Close)
				return newReasoningEffortGateway(t, upstream.URL, ProviderOpenAICompatible)
			}()
			model := store.ListModels()[0].Name
			enableSettlementTestWallet(t, store, store.ListAPIKeys()[0], model)
			want := errTeamWalletSettlementExceeded
			if tc.failWrite {
				want = errCallSettlement
				if err := store.db.Exec(`CREATE TRIGGER fail_usage BEFORE INSERT ON usage_records BEGIN SELECT RAISE(ABORT, 'private-sql-error'); END`).Error; err != nil {
					t.Fatal(err)
				}
			}
			if tc.cacheHit {
				hook := pluginmeta.GatewayHookDescriptor{PluginID: "tokenhub.test-settlement", HookID: "hit", Stage: pluginmeta.StageCacheLookup, Priority: 1000, Writes: []pluginmeta.GatewayDataClass{pluginmeta.DataProviderResponse, pluginmeta.DataUsage}, FailurePolicy: pluginmeta.FailurePolicyFailOpen}
				if err := server.gatewayChain.RegisterHook(hook); err != nil {
					t.Fatal(err)
				}
				if err := server.gatewayHooks.RegisterHandler(hook, pluginmeta.GatewayHookHandlerFunc(func(context.Context, pluginmeta.GatewayHookInput) (pluginmeta.GatewayHookResult, error) {
					return rawProviderCallResult(t, map[string]any{"id": output}, Usage{PromptTokens: 50000, CompletionTokens: 1, TotalTokens: 50001}), nil
				})); err != nil {
					t.Fatal(err)
				}
			}
			cacheWrites := registerFailingCacheHook(t, server, pluginmeta.StageCacheWrite)
			traces := &recordingTraceEmitter{}
			server.traceEmitter, server.config.TracingCapturePayloads = traces, true
			payload := map[string]any{"model": model, "input": "hello", "max_output_tokens": 1}
			if tc.path == "/v1/chat/completions" {
				payload = map[string]any{"model": model, "messages": []map[string]string{{"role": "user", "content": "hello"}}, "max_tokens": 1}
			}
			resp := doReasoningJSON(t, server.Handler(), tc.path, payload, secret)
			id := resp.Result().Header.Get("X-Request-Id")
			if resp.Code != want.Status || id == "" || !strings.Contains(resp.Body.String(), id) || !strings.Contains(resp.Body.String(), want.Code) || strings.Contains(resp.Body.String(), output) || strings.Contains(resp.Body.String(), "private-sql-error") {
				t.Fatalf("unexpected settlement response: %d %s", resp.Code, resp.Body)
			}
			if *cacheWrites != 0 || resp.Result().Header.Get("X-Tokenhub-Cache") != "" {
				t.Fatal("unpaid output was published as a cache hit or written to cache")
			}
			detail, err := store.GetRequestDetail(id)
			if err != nil {
				t.Fatal(err)
			}
			log := detail["log"].(RequestLog)
			snapshot := detail["payload"].(RequestPayloadLog)
			if log.StatusCode != want.Status || log.ErrorCode != want.Code || len(detail["usage"].([]UsageRecord)) != 0 || strings.Contains(snapshot.ResponseBody, output) || !strings.Contains(snapshot.ResponseBody, want.Code) {
				t.Fatalf("unexpected audit: status=%d code=%s response=%s", log.StatusCode, log.ErrorCode, snapshot.ResponseBody)
			}
			attempts := detail["attempts"].([]RouteAttemptLog)
			if tc.cacheHit && len(attempts) != 0 || !tc.cacheHit && (len(attempts) != 1 || attempts[0].StatusCode != 200 || attempts[0].TotalTokens == 0) {
				t.Fatalf("unexpected provider attempt evidence: %+v", attempts)
			}
			got := traces.take()
			if len(got) != 1 || got[0].StatusCode != want.Status || got[0].ErrorCode != want.Code || got[0].Usage.CostUSD != 0 || got[0].Usage.TotalTokens != 0 || strings.Contains(got[0].ResponseBody, output) {
				t.Fatal("trace did not reflect the unpaid failure")
			}
			wallet, err := store.TeamWallet("settlement-team")
			if err != nil || wallet.BalanceMicros != 1_000_000 || wallet.ReservedMicros != 0 {
				t.Fatalf("wallet not fully released: %+v %v", wallet, err)
			}
		})
	}
}

func TestTeamWalletFailureReconcilesQuotaOnce(t *testing.T) {
	for _, backend := range []string{"sqlite", "redis"} {
		t.Run(backend, func(t *testing.T) {
			store, project, key, _ := setupUserQuotaTest(t, map[string]any{"daily_tokens": 10, "monthly_tokens": 10, "rate_limit_rpm": 5, "token_limit_tpm": 10, "max_concurrency": 1})
			var redis *miniredis.Miniredis
			if backend == "redis" {
				redis = miniredis.RunT(t)
				billing, err := newRedisBillingCoordinator(t.Context(), "redis://"+redis.Addr(), time.Minute)
				if err != nil {
					t.Fatal(err)
				}
				store.billingRedis = billing
			}
			enableSettlementTestWallet(t, store, key, "user-quota-model")
			if err := store.db.Model(&APIKey{}).Where("id = ?", key.ID).Updates(map[string]any{"rate_limit_rpm": 5, "token_limit_tpm": 10, "limit_max_concurrency": 1}).Error; err != nil {
				t.Fatal(err)
			}
			call, err := store.StartCall(t.Context(), project, key, "user-quota-model", 10)
			if err != nil || !call.UserQuotaEnabled || call.TeamWalletReservedMicros != 10 || call.TokenLimitBucket == "" || call.UserTokenLimitBucket == "" {
				t.Fatalf("expected ten tokens held on both scopes: %v", err)
			}
			// A committed stream normally keeps the reservation on missing usage;
			// the zeroed unpaid usage must not trigger that fallback.
			call.StreamOutputCommitted = true
			for pass, tokens := range []int64{15, 1} {
				result := store.FinishCall(call, RouteSelection{}, Usage{PromptTokens: tokens}, 200, "", "", "")
				if result.Failure != errTeamWalletSettlementExceeded || result.Replay != (pass == 1) {
					t.Fatalf("pass %d: unexpected result %+v", pass, result)
				}
			}
			var buckets []QuotaBucket
			if err := store.db.Where("key_id IN ?", []string{key.ID, call.UserQuotaID}).Find(&buckets).Error; err != nil {
				t.Fatal(err)
			}
			want := 8 // key and user minutes, canonical key, attributed key and user periods
			if redis != nil {
				want -= 2
				for _, scope := range []string{key.ID, call.UserQuotaID} {
					bucket := redisBillingMinuteKey(scope, call.TokenLimitBucket)
					if redis.HGet(bucket, "tokens") != "0" || redis.HGet(bucket, "requests") != "1" {
						t.Fatalf("Redis minute counters leaked tokens or lost the request for %s", scope)
					}
				}
			}
			if len(buckets) != want {
				t.Fatalf("got %d quota buckets, want %d", len(buckets), want)
			}
			for _, bucket := range buckets {
				if bucket.QuotaCounter != (QuotaCounter{Requests: 1}) {
					t.Fatalf("unexpected unpaid usage in %s/%s: %+v", bucket.KeyID, bucket.Scope, bucket.QuotaCounter)
				}
			}
			if len(store.ListAlerts()) != 1 || len(store.ListUsageRecords()) != 0 {
				t.Fatal("replay duplicated a mismatch or recorded unpaid usage")
			}
			next, err := store.StartCall(t.Context(), project, key, "user-quota-model", 10)
			if err != nil {
				t.Fatalf("reservation or lease still held: %v", err)
			}
			if result := store.FinishCall(next, RouteSelection{}, Usage{PromptTokens: 1}, 200, "", "", ""); result.Failure != nil {
				t.Fatal(result.Failure)
			}
			wallet, err := store.TeamWallet("settlement-team")
			if err != nil || wallet.BalanceMicros != 999999 || wallet.ReservedMicros != 0 {
				t.Fatalf("expected only the next request to debit: %+v %v", wallet, err)
			}
		})
	}
}

func TestBackgroundWalletMismatchSettlesRedisOnce(t *testing.T) {
	store, project, key, _ := setupUserQuotaTest(t, map[string]any{"rate_limit_rpm": 5, "token_limit_tpm": 10})
	redis := miniredis.RunT(t)
	billing, err := newRedisBillingCoordinator(t.Context(), "redis://"+redis.Addr(), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	store.billingRedis = billing
	const model = "user-quota-model"
	enableSettlementTestWallet(t, store, key, model)
	if err := store.db.Model(&APIKey{}).Where("id = ?", key.ID).Updates(map[string]any{"rate_limit_rpm": 5, "token_limit_tpm": 10}).Error; err != nil {
		t.Fatal(err)
	}
	job, err := store.CreateResponseJob(ResponseJob{ProjectID: project.ID, APIKeyID: key.ID, Model: model}, []byte(`{"model":"user-quota-model","input":"fixture","background":true}`))
	if err != nil {
		t.Fatal(err)
	}
	claimed, ok, err := store.ClaimResponseJob("worker", time.Minute, time.Minute)
	if err != nil || !ok || claimed.ID != job.ID {
		t.Fatalf("claim: ok=%v err=%v", ok, err)
	}
	call, retained, err := store.AdmitResponseJob(t.Context(), job.ID, "worker", claimed.LeaseEpoch, key, model, 10)
	if err != nil || !retained || !call.RedisBillingAdmitted || !call.UserQuotaEnabled || call.TeamWalletReservedMicros != 10 {
		t.Fatalf("expected a ten-token admission with a wallet hold: retained=%v err=%v", retained, err)
	}
	checkMinute := func(tokens string) {
		t.Helper()
		for _, bucket := range []string{redisBillingMinuteKey(key.ID, call.TokenLimitBucket), redisBillingMinuteKey(call.UserQuotaID, call.UserTokenLimitBucket)} {
			if redis.HGet(bucket, "requests") != "1" || redis.HGet(bucket, "tokens") != tokens {
				t.Fatalf("expected one request and %s tokens for %s", tokens, bucket)
			}
		}
	}
	checkMinute("10")
	for pass, tokens := range []int64{15, 1} {
		finished, settled, err := store.FinalizeResponseJob(call, job.ID, "worker", claimed.LeaseEpoch, responseJobStatusSucceeded, []byte(`{"id":"resp_fixture"}`), RouteSelection{}, Usage{PromptTokens: tokens}, http.StatusOK, "", "", "", "", time.Minute)
		if err != nil || settled != (pass == 0) || finished.Status != responseJobStatusFailed || finished.ErrorCode != errTeamWalletSettlementExceeded.Code {
			t.Fatalf("pass %d: settled=%v status=%s code=%s err=%v", pass, settled, finished.Status, finished.ErrorCode, err)
		}
		checkMinute("0")
	}
}

func TestGatewayReadLimitAuthenticatedRejection(t *testing.T) {
	server, store, secret := newReasoningEffortGateway(t, "")
	server.config.MaxMultimodalRequestBytes = 64
	traces := &recordingTraceEmitter{}
	server.traceEmitter, server.config.TracingCapturePayloads = traces, true
	for _, path := range []string{"/v1/chat/completions", "/v1/responses", "/v1/responses/compact"} {
		t.Run(path, func(t *testing.T) {
			// Trailing whitespace forces a read error after the model was decoded.
			const prefix = `{"model":"private-fixture","stream":true}`
			limit := server.config.MaxMultimodalRequestBytes
			var body io.Reader = strings.NewReader(prefix + strings.Repeat(" ", 80))
			if path == "/v1/responses" {
				// Exercise the same reader error without allocating the replay ceiling.
				limit = server.responsesDecodeLimit()
				body = io.MultiReader(strings.NewReader(prefix), iotest.ErrReader(&http.MaxBytesError{Limit: limit}))
			}
			r := httptest.NewRequest(http.MethodPost, path, body)
			r.Header.Set("Authorization", "Bearer "+secret)
			w := httptest.NewRecorder()
			server.Handler().ServeHTTP(w, r)
			id := w.Result().Header.Get("X-Request-Id")
			if id == "" || w.Code != 413 || !strings.Contains(w.Body.String(), id) || strings.Contains(w.Body.String(), "private-fixture") {
				t.Fatalf("unexpected read rejection %d %s", w.Code, w.Body)
			}
			detail, err := store.GetRequestDetail(id)
			if err != nil {
				t.Fatal(err)
			}
			log := detail["log"].(RequestLog)
			key := store.ListAPIKeys()[0]
			if log.StatusCode != 413 || log.ErrorCode != "payload_too_large" || log.APIKeyID != key.ID || log.ProjectID != key.ProjectID || log.ModelName != "" || log.ProviderID != "" || len(detail["attempts"].([]RouteAttemptLog)) != 0 || len(detail["usage"].([]UsageRecord)) != 0 {
				t.Fatalf("unexpected read rejection metadata: %+v", log)
			}
			payload := detail["payload"].(RequestPayloadLog)
			diagnosis := requestErrorDetailFromPayload(payload, log)
			if payload.RequestBody != "" || payload.RequestTruncated || strings.Contains(payload.ResponseBody, "private-fixture") || diagnosis["size_check"] != "read" || diagnosis["before_upstream"] != true || diagnosis["limit_bytes"] != limit || diagnosis["observed_min_bytes"] != limit+1 {
				t.Fatalf("expected only read diagnostics: %+v", diagnosis)
			}
			got := traces.take()
			if len(got) != 1 || got[0].Kind != CompletionKindRejected || got[0].Call.RequestID != id || got[0].RequestBody != "" || got[0].Call.Model.Name != "" || got[0].Call.Stream {
				t.Fatal("rejection trace did not omit the partially decoded request")
			}
		})
	}
	unauthenticated := doReasoningJSON(t, server.Handler(), "/v1/chat/completions", map[string]string{"input": strings.Repeat("x", 100)}, "invalid")
	if unauthenticated.Code != http.StatusUnauthorized || len(store.ListRequestLogs()) != 3 || len(traces.take()) != 0 {
		t.Fatal("unauthenticated requests must not be attributed to a key")
	}
}

package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	pluginmeta "tokenhub/backend/internal/plugin"
)

type responseJobMeter struct {
	MockAdapter
	tokens int64
	calls  int
}

func (a *responseJobMeter) Responses(_ context.Context, _ Provider, _ string, req ResponsesRequest) (any, Usage, error) {
	a.calls++
	usage := Usage{PromptTokens: a.tokens - 2, CompletionTokens: 2, TotalTokens: a.tokens}
	return map[string]any{
		"id": "resp_metered", "object": "response", "model": req.Model, "output": []any{},
		"output_text": "metered result", "usage": openAIResponsesUsageObject(usage),
	}, usage, nil
}

func TestBackgroundResponsesWalletSettlement(t *testing.T) {
	for _, tc := range []struct {
		name, status, holdStatus, code string
		tokens, paid                   int64
		logStatus, writes              int
	}{
		{"success", "completed", teamWalletCallSettled, "", 5, 5, http.StatusOK, 1},
		{"mismatch", "failed", teamWalletCallFailed, errTeamWalletSettlementExceeded.Code, 50, 0, http.StatusConflict, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, store, _ := newBackgroundResponseTestServer(t)
			projectID := store.ListAPIKeys()[0].ProjectID
			const teamID = "response-job-team"
			store.CreateResource("teams", AdminResource{ID: teamID, Name: "Job team", Status: StatusActive})
			user, err := store.CreateAdminUser(AdminUser{Username: "job-member", Email: "member@example.test", Role: "user", TeamID: teamID, Status: StatusActive}, "JobFixturePass123!")
			if err != nil {
				t.Fatal(err)
			}
			if err := store.db.Model(&Project{}).Where("id = ?", projectID).Update("team_id", teamID).Error; err != nil {
				t.Fatal(err)
			}
			if err := store.db.Model(&Model{}).Where("name = ?", "gpt-background").Updates(map[string]any{"input_price_usd_per1_m": 1, "output_price_usd_per1_m": 1}).Error; err != nil {
				t.Fatal(err)
			}
			if err := store.db.Create(&teamWallet{TeamID: teamID, BalanceMicros: 1000, UpdatedAt: time.Now().UTC()}).Error; err != nil {
				t.Fatal(err)
			}
			rpm, tpm := int64(5), int64(1000)
			key, secret, err := store.CreateAPIKey(projectID, APIKey{
				Name: "Job member key", OwnerUserID: user.ID, Status: StatusActive, Allowed: []string{"gpt-background"},
				RateLimitRPM: &rpm, TokenLimitTPM: &tpm, Limits: QuotaLimits{MaxConcurrency: 1},
			}, "")
			if err != nil {
				t.Fatal(err)
			}
			store.CreateResource("quota-policies", AdminResource{ID: "job-policy", Name: "Job policy", Status: StatusActive, Fields: map[string]any{
				"scope": "user", "scope_id": user.ID, "daily_tokens": tpm, "monthly_tokens": tpm,
				"rate_limit_rpm": rpm, "token_limit_tpm": tpm, "max_concurrency": 1,
			}})
			meter := &responseJobMeter{tokens: tc.tokens}
			server.adapterRegistry.Register(ProviderMock, meter, AdapterCapabilityResponses)
			traces := &recordingTraceEmitter{}
			server.traceEmitter = traces
			hook := pluginmeta.GatewayHookDescriptor{
				PluginID: "tokenhub.test-job-settlement", HookID: "observe", Stage: pluginmeta.StageCacheWrite, Priority: 1000,
				Reads: []pluginmeta.GatewayDataClass{pluginmeta.DataProviderResponse, pluginmeta.DataUsage}, FailurePolicy: pluginmeta.FailurePolicyFailOpen,
			}
			if err := server.gatewayChain.RegisterHook(hook); err != nil {
				t.Fatal(err)
			}
			writes := 0
			if err := server.gatewayHooks.RegisterHandler(hook, pluginmeta.GatewayHookHandlerFunc(func(ctx context.Context, input pluginmeta.GatewayHookInput) (pluginmeta.GatewayHookResult, error) {
				writes++
				var hold teamWalletCall
				var job ResponseJob
				var usage Usage
				if err := store.db.First(&hold, "request_id = ?", input.RequestID).Error; err != nil || hold.Status != teamWalletCallSettled || hold.SettledMicros != tc.paid {
					t.Errorf("cache_write before wallet settlement: status=%s charge=%d err=%v", hold.Status, hold.SettledMicros, err)
				}
				if err := store.db.First(&job, "request_id = ?", input.RequestID).Error; err != nil || job.Status != responseJobStatusSucceeded || job.ResultCiphertext == "" {
					t.Errorf("cache_write before durable success: status=%s err=%v", job.Status, err)
				}
				if ctx.Err() != nil || !bytes.Contains(input.Data[pluginmeta.DataProviderResponse], []byte("metered result")) || json.Unmarshal(input.Data[pluginmeta.DataUsage], &usage) != nil || usage.TotalTokens != tc.tokens {
					t.Errorf("cache_write got an invalid result or cancelled context: tokens=%d err=%v", usage.TotalTokens, ctx.Err())
				}
				return pluginmeta.GatewayHookResult{}, nil
			})); err != nil {
				t.Fatal(err)
			}

			id := submitBackgroundResponsePayload(t, server.Handler(), secret, map[string]any{
				"model": "gpt-background", "input": "fixture", "max_output_tokens": 8, "background": true,
			})
			body := waitForResponseJobStatus(t, server.Handler(), secret, id, tc.status)
			if got := completedResponseJobHookCalls(server, &writes); meter.calls != 1 || got != tc.writes {
				t.Errorf("provider calls=%d cache writes=%d, want 1 and %d", meter.calls, got, tc.writes)
			}
			job, ok, err := store.GetResponseJob(id)
			if err != nil || !ok || job.ErrorCode != tc.code || job.RequestID == "" || job.ReservedTokens != 0 {
				t.Fatalf("unexpected job: found=%v code=%s reserved=%d err=%v", ok, job.ErrorCode, job.ReservedTokens, err)
			}
			logs := store.ListRequestLogs()
			if len(logs) != 1 || logs[0].RequestID != job.RequestID || logs[0].StatusCode != tc.logStatus || logs[0].ErrorCode != tc.code {
				t.Fatalf("unexpected settlement log: %+v", logs)
			}
			var attempts []RouteAttemptLog
			if err := store.db.Where("request_id = ?", job.RequestID).Find(&attempts).Error; err != nil || len(attempts) != 1 || attempts[0].TotalTokens != tc.tokens {
				t.Fatalf("lost provider evidence: attempts=%+v err=%v", attempts, err)
			}
			if got := traces.take(); len(got) != 1 || got[0].StatusCode != tc.logStatus || got[0].ErrorCode != tc.code || got[0].Usage.TotalTokens != tc.paid || (tc.paid == 0 && got[0].Usage.CostUSD != 0) {
				t.Fatal("trace did not reflect the settled result")
			}
			var hold teamWalletCall
			if err := store.db.First(&hold, "request_id = ?", job.RequestID).Error; err != nil || hold.Status != tc.holdStatus || hold.SettledMicros != tc.paid || hold.ReservedMicros <= 0 {
				t.Fatalf("unexpected hold: %+v err=%v", hold, err)
			}
			wallet, err := store.TeamWallet(teamID)
			if err != nil || wallet.BalanceMicros != 1000-tc.paid || wallet.ReservedMicros != 0 {
				t.Fatalf("unexpected wallet: %+v err=%v", wallet, err)
			}
			var leases int64
			if err := store.db.Model(&InFlightLease{}).Count(&leases).Error; err != nil || leases != 0 {
				t.Fatalf("outstanding leases=%d err=%v", leases, err)
			}
			checkResponseJobQuota(t, store, key.ID, user.ID, tc.paid)
			records := store.ListUsageRecords()
			if tc.paid > 0 {
				if body["output_text"] != "metered result" || len(records) != 1 || records[0].TotalTokens != tc.paid {
					t.Fatal("successful result or usage missing")
				}
				return
			}
			failure, _ := body["error"].(map[string]any)
			if failure["code"] != tc.code || body["output_text"] != nil || job.ResultCiphertext != "" || job.UpstreamResponseID != "" || len(records) != 0 {
				t.Fatal("unpaid result exposed or usage recorded")
			}
			var audit AuditEvent
			if err := store.db.First(&audit, "correlation_id = ? AND action = ?", job.RequestID, "team_wallet.settlement_failed").Error; err != nil {
				t.Fatal(err)
			}
			var evidence map[string]int64
			if json.Unmarshal([]byte(audit.AfterSnapshot), &evidence) != nil || evidence["total_tokens"] != tc.tokens || evidence["reserved_micros"] != hold.ReservedMicros || evidence["charge_micros"] != tc.tokens {
				t.Fatalf("unexpected mismatch evidence: %v", evidence)
			}
		})
	}
}

// Intervene after the provider succeeded, so these cases test the finalizer's
// decision rather than an upstream call that happened to return an error.
type fencedResponseJobStore struct {
	*GormStore
	beforeFinalize func(id, owner string, epoch int64)
}

func (s *fencedResponseJobStore) FinalizeResponseJob(call CallContext, id, owner string, epoch int64, status string, result []byte, route RouteSelection, usage Usage, statusCode int, code, message, ip, agent string, ttl time.Duration) (ResponseJob, bool, error) {
	if status == responseJobStatusSucceeded && len(result) > 0 {
		s.beforeFinalize(id, owner, epoch)
	}
	return s.GormStore.FinalizeResponseJob(call, id, owner, epoch, status, result, route, usage, statusCode, code, message, ip, agent, ttl)
}

func TestBackgroundResponsesCacheWriteRequiresFencedSuccess(t *testing.T) {
	for _, outcome := range []string{"cancelled", "ownership lost", "transaction rolled back"} {
		t.Run(outcome, func(t *testing.T) {
			cfg := responseJobTestConfig()
			store, _ := newBackgroundResponseTestStore(t, cfg)
			key := store.ListAPIKeys()[0]
			job, err := store.CreateResponseJob(ResponseJob{ProjectID: key.ProjectID, APIKeyID: key.ID, Model: "gpt-background"}, []byte(`{"request":{"model":"gpt-background","input":"fixture","background":true}}`))
			if err != nil {
				t.Fatal(err)
			}
			claimed, ok, err := store.ClaimResponseJob("worker", time.Minute, time.Minute)
			if err != nil || !ok || claimed.ID != job.ID {
				t.Fatalf("claim: ok=%v err=%v", ok, err)
			}
			intervened := false
			fenced := &fencedResponseJobStore{GormStore: store, beforeFinalize: func(id, owner string, epoch int64) {
				intervened = true
				switch outcome {
				case "cancelled":
					if _, ok, err := store.CancelResponseJob(id, "test", time.Minute); err != nil || !ok {
						t.Fatalf("cancel: ok=%v err=%v", ok, err)
					}
				case "ownership lost":
					if _, ok, err := store.ShutdownResponseJob(id, owner, epoch, time.Minute); err != nil || !ok {
						t.Fatalf("shutdown: ok=%v err=%v", ok, err)
					}
				case "transaction rolled back":
					if err := store.db.Exec(`CREATE TRIGGER reject_usage BEFORE INSERT ON usage_records BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END`).Error; err != nil {
						t.Fatal(err)
					}
				}
			}}
			server := newTestServerWithShutdown(t, fenced, cfg, false)
			writes := registerFailingCacheHook(t, server, pluginmeta.StageCacheWrite)
			server.processResponseJob(claimed, claimed.LeaseOwner, time.Minute, time.Minute)
			current, ok, err := store.GetResponseJob(job.ID)
			if err != nil || !ok || !intervened || *writes != 0 || current.ResultCiphertext != "" || current.Status == responseJobStatusSucceeded {
				t.Fatalf("intervened=%v writes=%d job status=%s found=%v err=%v", intervened, *writes, current.Status, ok, err)
			}
		})
	}
}

func checkResponseJobQuota(t *testing.T, store *GormStore, keyID, userID string, paid int64) {
	t.Helper()
	period := QuotaCounter{Requests: 1}
	if paid > 0 {
		period.PromptTokens, period.CompletionTokens, period.TotalTokens = paid-2, 2, paid
		period.CostUSD = float64(period.PromptTokens)/1e6 + float64(period.CompletionTokens)/1e6
	}
	for _, owner := range []struct{ key, user string }{
		{keyID, unattributedQuotaUserID}, {keyID, userID}, {userQuotaBucketKey(userID), userID},
	} {
		for _, scope := range []string{"day", "month", "minute"} {
			want := period
			if scope == "minute" {
				if owner.key == keyID && owner.user == userID {
					continue // Attributed key history exists only for day and month.
				}
				want = QuotaCounter{Requests: 1, TotalTokens: paid}
			}
			var rows []QuotaBucket
			err := store.db.Where("key_id = ? AND attributed_user_id = ? AND scope = ?", owner.key, owner.user, scope).Find(&rows).Error
			if err != nil || len(rows) != 1 || rows[0].QuotaCounter != want {
				t.Errorf("quota %s/%s/%s: got %+v err=%v, want %+v", owner.key, owner.user, scope, rows, err, want)
			}
		}
	}
}

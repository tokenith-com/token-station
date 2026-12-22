package server

import (
	"context"
	"testing"
	"time"
)

func TestTeamWalletResponseJobLifecycle(t *testing.T) {
	for _, mode := range []string{"requeue", "lost", "mismatch", "success"} {
		t.Run(mode, func(t *testing.T) {
			store, _ := newBackgroundResponseTestStore(t, responseJobTestConfig())
			key := store.ListAPIKeys()[0]
			if err := store.db.Model(&Project{}).Where("id = ?", key.ProjectID).Update("team_id", "jobs").Error; err != nil {
				t.Fatal(err)
			}
			if err := store.db.Model(&Model{}).Where("name = ?", "gpt-background").Update("input_price_usd_per1_m", 1).Error; err != nil {
				t.Fatal(err)
			}
			if err := store.db.Create(&teamWallet{TeamID: "jobs", BalanceMicros: 100, UpdatedAt: time.Now().UTC()}).Error; err != nil {
				t.Fatal(err)
			}
			job, err := store.CreateResponseJob(ResponseJob{ID: NewID("resp"), APIKeyID: key.ID, ProjectID: key.ProjectID, Model: "gpt-background"}, []byte(`{"request":{"model":"gpt-background","input":"fixture"}}`))
			if err != nil {
				t.Fatal(err)
			}
			claimed, ok, err := store.ClaimResponseJob("worker", time.Minute, time.Minute)
			if err != nil || !ok {
				t.Fatalf("claim %v %v", ok, err)
			}
			epoch := claimed.LeaseEpoch
			call, ok, err := store.AdmitResponseJob(context.Background(), job.ID, "worker", epoch, key, job.Model, 10)
			if err != nil || !ok || !call.TeamWalletEnabled || call.TeamWalletReservedMicros != 10 {
				t.Fatalf("admission %v %v %d", ok, err, call.TeamWalletReservedMicros)
			}
			defer store.ReleaseResponseJobAdmission(call.RequestID)
			if mode != "requeue" {
				if ok, err := store.MarkResponseJobPhase(job.ID, "worker", epoch, responseJobPhaseDispatched, call.RequestID); err != nil || !ok {
					t.Fatalf("dispatch %v %v", ok, err)
				}
			}
			finish := func(tokens int64) (ResponseJob, bool, error) {
				return store.FinalizeResponseJob(call, job.ID, "worker", epoch, responseJobStatusSucceeded, []byte(`{"id":"result"}`), RouteSelection{}, Usage{PromptTokens: tokens}, 200, "", "", "", "", time.Minute)
			}
			want := int64(100)
			switch mode {
			case "requeue", "lost":
				if _, changed, err := store.ShutdownResponseJob(job.ID, "worker", epoch, time.Minute); err != nil || !changed {
					t.Fatalf("shutdown %v %v", changed, err)
				}
			case "mismatch":
				result, changed, err := finish(15)
				if err != nil || !changed || result.Status != responseJobStatusFailed || result.ErrorCode != errTeamWalletSettlementExceeded.Code || len(result.ResultJSON) != 0 || len(store.ListAlerts()) != 1 {
					t.Fatalf("exception %v %v %s %s", changed, err, result.Status, result.ErrorCode)
				}
				var n int64
				if err := store.db.Model(&UsageRecord{}).Where("request_id = ?", call.RequestID).Count(&n).Error; err != nil || n != 0 {
					t.Fatalf("unpaid usage recorded: %d %v", n, err)
				}
			case "success":
				want = 95
				if _, changed, err := finish(5); err != nil || !changed {
					t.Fatalf("settle %v %v", changed, err)
				}
			}
			if _, changed, err := finish(5); err != nil || changed {
				t.Fatalf("stale finalizer %v %v", changed, err)
			}
			wallet, err := store.TeamWallet("jobs")
			if err != nil || wallet.BalanceMicros != want {
				t.Fatalf("remaining wallet %+v %v", wallet, err)
			}
			wantStatus := teamWalletCallReleased
			switch mode {
			case "success":
				wantStatus = teamWalletCallSettled
			case "mismatch":
				wantStatus = teamWalletCallFailed
			}
			var hold teamWalletCall
			if err := store.db.First(&hold, "request_id = ?", call.RequestID).Error; err != nil || hold.Status != wantStatus || hold.SettledMicros != 100-want {
				t.Fatalf("unexpected reservation %+v %v", hold, err)
			}
		})
	}
}

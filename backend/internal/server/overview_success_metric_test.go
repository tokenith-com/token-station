package server

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// The overview reads successes from the projection. Before migration 39 the
// projection had no such metric, so the console success rate was always 0%.
func TestOverviewProjectionCountsSuccesses(t *testing.T) {
	store := NewMemoryStore()
	t.Cleanup(func() { _ = store.Close() })
	now := time.Now().UTC().Truncate(time.Second)
	logs := []RequestLog{
		usageSummaryLog("success_ok", "p1", "k1", "u1", http.StatusOK, now),
		usageSummaryLog("success_slow", "p1", "k1", "u1", http.StatusCreated, now.Add(time.Second)),
		usageSummaryLog("success_error", "p1", "k1", "u1", http.StatusBadGateway, now.Add(2*time.Second)),
		usageSummaryLog("success_cancelled", "p1", "k1", "u1", 499, now.Add(3*time.Second)),
		usageSummaryLog("success_playground", "admin_playground", "k1", "u1", http.StatusOK, now.Add(4*time.Second)),
	}
	logs[3].ErrorCode = "request_cancelled"
	if err := store.db.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	global := UsageSummaryScope{Global: true}
	query := UsageSummaryQuery{UsageRecords: global, RequestLogs: global}
	expected, err := store.QueryUsageSummary(context.Background(), query)
	if err != nil {
		t.Fatal(err)
	}
	got, progress, err := store.QueryOverviewSummary(context.Background(), query)
	if err != nil || !progress.Ready {
		t.Fatalf("progress=%+v err=%v", progress, err)
	}
	if expected.RequestCount != 4 || expected.SuccessCount != 2 || expected.Errors != 1 {
		t.Fatalf("legacy summary=%+v", expected)
	}
	assertUsageSummaryEqual(t, usageSummaryPayload(got), usageSummaryPayload(expected))
	if got.SuccessCount != 2 {
		t.Fatalf("projection success_count = %d, want 2", got.SuccessCount)
	}
}

// Status-only edits and deletes must keep the projected successes in step.
func TestOverviewProjectionSuccessesFollowUpdatesAndDeletes(t *testing.T) {
	store := NewMemoryStore()
	t.Cleanup(func() { _ = store.Close() })
	now := time.Now().UTC().Truncate(time.Second)
	logs := []RequestLog{
		usageSummaryLog("success_edit_ok", "p1", "k1", "u1", http.StatusOK, now),
		usageSummaryLog("success_edit_err", "p1", "k1", "u1", http.StatusBadGateway, now.Add(time.Second)),
	}
	if err := store.db.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	global := UsageSummaryScope{Global: true}
	query := UsageSummaryQuery{UsageRecords: global, RequestLogs: global}
	check := func() {
		t.Helper()
		expected, err := store.QueryUsageSummary(context.Background(), query)
		if err != nil {
			t.Fatal(err)
		}
		got, progress, err := store.QueryOverviewSummary(context.Background(), query)
		if err != nil || !progress.Ready {
			t.Fatalf("progress=%+v err=%v", progress, err)
		}
		assertUsageSummaryEqual(t, usageSummaryPayload(got), usageSummaryPayload(expected))
	}
	check()
	if err := store.db.Model(&RequestLog{}).Where("id = ?", "success_edit_err").Update("status_code", http.StatusOK).Error; err != nil {
		t.Fatal(err)
	}
	check()
	if err := store.db.Delete(&RequestLog{}, "id = ?", "success_edit_ok").Error; err != nil {
		t.Fatal(err)
	}
	check()
}

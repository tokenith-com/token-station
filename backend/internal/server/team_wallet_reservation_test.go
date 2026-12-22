package server

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestTeamWalletReservationBudget(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	output, cache := 3.0, 6.0
	model := Model{InputPriceUSDPer1M: 1, OutputPriceUSDPer1M: 1, Metadata: map[string]string{"max_output_tokens": "8192"}, PricingPeriods: []ModelPricingPeriod{{StartTime: "11:00", EndTime: "13:00", OutputPriceUSDPer1M: &output, CacheWrite1hPriceUSDPer1M: &cache}}}
	for _, tc := range []struct {
		name string
		ctx  context.Context
		at   time.Time
		want int64
	}{
		{"peak cache and output", context.Background(), now, 9 * 4100},
		{"off peak", context.Background(), now.Add(2 * time.Hour), 2 * 4100},
		{"unspecified output", withTextBudget(context.Background(), 0, 1, 0), now, 9 * 8196},
		{"explicit output", withTextBudget(context.Background(), 4096, 1, 0), now, 9 * 4100},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := teamWalletReservation(tc.ctx, model, 4100, tc.at)
			if err != nil || got != tc.want {
				t.Fatalf("reserved %d, %v, want %d", got, err, tc.want)
			}
		})
	}
	if got, err := teamWalletReservation(context.Background(), Model{InputPriceUSDPer1M: 0.01}, 1, now); err != nil || got != 1 {
		t.Fatalf("fractional micro: %d %v", got, err)
	}
	for _, price := range []float64{math.NaN(), math.Inf(1), -1, math.MaxFloat64, 0} {
		if _, err := teamWalletReservation(context.Background(), Model{InputPriceUSDPer1M: price}, 100, now); err == nil {
			t.Errorf("accepted unusable price %v", price)
		}
	}
}

func TestTeamWalletMismatch(t *testing.T) { testWalletMismatch(t, newTestMemoryStore(t)) }

func testWalletMismatch(t *testing.T, store *GormStore) {
	t.Helper()
	now := time.Now().UTC()
	if err := store.db.Create(&teamWallet{TeamID: "mismatch", BalanceMicros: 1_000_000, UpdatedAt: now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Transaction(func(tx *gorm.DB) error {
		return reserveTeamWalletCall(tx, "mismatch", "mismatch-id", walletSettlementRate, 1_000_000, now)
	}); err != nil {
		t.Fatal(err)
	}
	call := CallContext{RequestID: "mismatch-id", TeamWalletEnabled: true, StartedAt: now}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			store.FinishCall(call, RouteSelection{}, Usage{CostUSD: 1.25, PromptTokens: 7, CompletionTokens: 3}, http.StatusOK, "", "", "")
		})
	}
	wg.Wait()
	wallet, err := store.TeamWallet("mismatch")
	if err != nil || wallet.BalanceMicros != 1_000_000 {
		t.Fatalf("wallet %+v %v", wallet, err)
	}
	var hold teamWalletCall
	if err := store.db.First(&hold, "request_id = ?", call.RequestID).Error; err != nil || hold.Status != teamWalletCallFailed || hold.SettledMicros != 0 {
		t.Fatalf("failed reservation %+v %v", hold, err)
	}
	var events []AuditEvent
	if err := store.db.Where("correlation_id = ?", call.RequestID).Find(&events).Error; err != nil || len(events) != 1 {
		t.Fatalf("audit %+v %v", events, err)
	}
	var snapshot map[string]int64
	if err := json.Unmarshal([]byte(events[0].AfterSnapshot), &snapshot); err != nil || snapshot["charge_micros"] != 1_250_000 || snapshot["reserved_micros"] != 1_000_000 || snapshot["shortfall_micros"] != 250_000 || snapshot["input_tokens"] != 7 || snapshot["output_tokens"] != 3 {
		t.Fatalf("snapshot %v %v", snapshot, err)
	}
	var alerts []AlertEvent
	if err := store.db.Where("resource_id = ?", call.RequestID).Find(&alerts).Error; err != nil || len(alerts) != 1 || alerts[0].Code != errTeamWalletSettlementExceeded.Code {
		t.Fatalf("alerts %+v %v", alerts, err)
	}
}

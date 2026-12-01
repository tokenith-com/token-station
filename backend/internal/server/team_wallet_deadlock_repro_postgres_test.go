//go:build integration

package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"gorm.io/gorm"
)

// TestPostgresTeamWalletAdmissionSettlementLockOrder holds admission's key lock
// until settlement blocks, then verifies both real transaction paths can commit.
func TestPostgresTeamWalletAdmissionSettlementLockOrder(t *testing.T) {
	admin, url := openPostgresAdmin(t)
	schema := createPostgresSchema(t, admin, "tokenhub_deadlock_repro_")
	dsn, err := withSearchPath(url, schema)
	if err != nil {
		t.Fatal(err)
	}
	store, err := NewStoreWithDialect(dsn, Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := store.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	sqlDB.SetMaxOpenConns(5)
	if _, err := store.CreateResourceChecked("teams", AdminResource{ID: "repro-team", Name: "Synthetic reproduction team", Status: StatusActive}); err != nil {
		t.Fatal(err)
	}
	project, err := store.CreateProjectChecked(Project{ID: "repro-project", Name: "Deadlock reproduction", Status: StatusActive, TeamID: "repro-team"})
	if err != nil {
		t.Fatal(err)
	}
	model := store.AddModel(Model{ID: "repro-model", Name: "repro-model", Modality: "chat", Status: StatusActive, InputPriceUSDPer1M: 1, OutputPriceUSDPer1M: 1})
	key, _, err := store.CreateAPIKey(project.ID, APIKey{ID: "repro-key", Name: "Synthetic reproduction key", Allowed: []string{model.Name}, Status: StatusActive}, "synthetic-repro-key-only")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := store.db.Create(&teamWallet{TeamID: project.TeamID, BalanceMicros: 100_000_000, UpdatedAt: now}).Error; err != nil {
		t.Fatal(err)
	}
	prior, err := store.StartCall(context.Background(), project, key, model.Name, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if !prior.TeamWalletEnabled {
		t.Fatal("fixture did not enable team wallet billing")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	admissionTx := store.db.WithContext(ctx).Begin()
	if admissionTx.Error != nil {
		t.Fatal(admissionTx.Error)
	}
	defer admissionTx.Rollback()
	if err := store.lockScopeForUpdate(admissionTx, "api_key", key.ID); err != nil {
		t.Fatal(err)
	}
	settlementPID := make(chan int, 1)
	settlementDone := make(chan error, 1)
	go func() {
		settlementDone <- store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var pid int
			if err := tx.Raw("SELECT pg_backend_pid()").Scan(&pid).Error; err != nil {
				return err
			}
			settlementPID <- pid
			return store.finishCallTransaction(tx, prior, RouteSelection{}, Usage{CostUSD: 0.0001}, http.StatusOK, "", "127.0.0.1", "local-lock-order-regression", now, time.Millisecond)
		})
	}()
	// Hold the same first lock that admission takes, while settlement starts.
	// The old order takes the wallet lock before waiting here, creating a cycle.
	var pid int
	select {
	case pid = <-settlementPID:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		var blocked bool
		if err := admin.QueryRowContext(ctx, "SELECT cardinality(pg_blocking_pids($1)) > 0", pid).Scan(&blocked); err != nil {
			t.Fatal(err)
		}
		if blocked {
			break
		}
		select {
		case err := <-settlementDone:
			t.Fatalf("settlement completed without waiting for admission: %v", err)
		case <-ticker.C:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	_, admissionErr := store.admitCallTransaction(ctx, admissionTx, key, model.Name, 1000, "repro-next-request")
	if admissionErr != nil {
		_ = admissionTx.Rollback().Error
	} else {
		admissionErr = admissionTx.Commit().Error
	}
	var settlementErr error
	select {
	case settlementErr = <-settlementDone:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if admissionErr != nil || settlementErr != nil {
		t.Fatalf("both transactions must commit: admission=%v settlement=%v", admissionErr, settlementErr)
	}
	var reservation teamWalletCall
	if err := store.db.First(&reservation, "request_id = ?", prior.RequestID).Error; err != nil {
		t.Fatal(err)
	}
	if reservation.Status != teamWalletCallSettled || reservation.SettledMicros != 100 {
		t.Fatalf("incorrect settlement: status=%s settled=%d", reservation.Status, reservation.SettledMicros)
	}
	var logs int64
	if err := store.db.Model(&RequestLog{}).Where("request_id = ?", prior.RequestID).Count(&logs).Error; err != nil {
		t.Fatal(err)
	}
	if logs != 1 {
		t.Fatalf("expected one request log, got %d", logs)
	}
	var wallet teamWallet
	if err := store.db.First(&wallet, "team_id = ?", project.TeamID).Error; err != nil {
		t.Fatal(err)
	}
	wantBalance := int64(100_000_000 - 100 - 2000)
	if wallet.BalanceMicros != wantBalance {
		t.Fatalf("wallet balance=%d, want %d", wallet.BalanceMicros, wantBalance)
	}
}

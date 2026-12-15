package server

import (
	"context"
	"testing"
	"time"

	"tokenhub/backend/internal/dbschema"
)

// A database already at schema 38 must adopt migration 39: it gains the
// successes column, clears the stale request-log totals, and re-queues history
// for the online backfill.
func TestOverviewSuccessMetricMigrationUpgradesExistingDatabase(t *testing.T) {
	store := NewMemoryStore()
	t.Cleanup(func() { _ = store.Close() })
	now := time.Now().UTC().Truncate(time.Second)
	logs := []RequestLog{
		usageSummaryLog("upgrade_ok", "p1", "k1", "u1", 200, now),
		usageSummaryLog("upgrade_fail", "p1", "k1", "u1", 503, now.Add(time.Second)),
	}
	// A schema-38 database has no successes column or metric in its triggers.
	for _, trigger := range []string{
		"overview_request_logs_update",
		"overview_request_logs_delete",
		"overview_request_logs_subtract_replaced",
	} {
		if err := store.db.Exec("DROP TRIGGER " + trigger).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := store.db.Exec("ALTER TABLE overview_totals DROP COLUMN successes").Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Exec("DELETE FROM schema_migrations WHERE version = 39").Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	// With the update trigger gone, inserts leave rows pending; mark them
	// projected to emulate the schema-38 totals that never recorded successes.
	if err := store.db.Exec("UPDATE request_logs SET overview_projected = 1").Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Exec("UPDATE overview_projection_progress SET ready = 1 WHERE source = 'request_logs'").Error; err != nil {
		t.Fatal(err)
	}
	sqlDB, err := store.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	runner, err := dbschema.NewRunner(sqlDB, dbschema.DialectSQLite, SchemaMigrationRegistry(), dbschema.WithExternalCoordination())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := runner.Migrate(context.Background()); err != nil {
		t.Fatal(err)
	}
	var columns int64
	if err := store.db.Raw("SELECT COUNT(*) FROM pragma_table_info('overview_totals') WHERE name = 'successes'").Scan(&columns).Error; err != nil {
		t.Fatal(err)
	}
	if columns != 1 {
		t.Fatal("migration 39 did not add overview_totals.successes")
	}
	var pending int64
	if err := store.db.Raw("SELECT COUNT(*) FROM request_logs WHERE overview_projected = 0").Scan(&pending).Error; err != nil {
		t.Fatal(err)
	}
	if pending != int64(len(logs)) {
		t.Fatalf("pending request logs = %d, want %d", pending, len(logs))
	}
	var state string
	if err := store.db.Raw("SELECT state FROM data_backfills WHERE id = 'overview-v1-request_logs'").Scan(&state).Error; err != nil {
		t.Fatal(err)
	}
	if state != dbschema.BackfillStatePending {
		t.Fatalf("request-log backfill state = %q, want pending", state)
	}
	executor, err := store.overviewBackfillExecutor()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := executor.RunOnlineBatch(context.Background()); err != nil {
		t.Fatal(err)
	}
	global := UsageSummaryScope{Global: true}
	summary, progress, err := store.QueryOverviewSummary(context.Background(), UsageSummaryQuery{UsageRecords: global, RequestLogs: global})
	if err != nil || !progress.Ready {
		t.Fatalf("progress=%+v err=%v", progress, err)
	}
	if summary.SuccessCount != 1 || summary.RequestCount != 2 {
		t.Fatalf("summary=%+v, want 1/%d successes", summary, 2)
	}
}

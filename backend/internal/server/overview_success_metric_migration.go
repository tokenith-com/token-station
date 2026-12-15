package server

import (
	"context"
	"fmt"

	"tokenhub/backend/internal/dbschema"
)

// Migration 39 adds the successes metric the overview summary needs for its
// success rate. Request logs already carry the data, but the projection stored
// only request_count and errors, so the overview always reported zero
// successes. Usage records never count successes, so their metric set stays
// unchanged.
//
// The plan avoids double-counting: the metric-carrying request-log triggers are
// dropped, the stale totals are cleared, every request-log row is marked
// pending, the online backfill job is re-queued, and only then are the
// triggers recreated with the widened metric set. The summary reports
// "preparing" until the backfill drains.
func overviewSuccessMetricMigrations() []dbschema.Migration {
	return []dbschema.Migration{{
		Version: 39, Name: "add-overview-success-metric", StatementBudget: 40,
		Go:               addOverviewSuccessMetric,
		ChecksumOverride: "tokenhub-schema-overview-success-metric-v1",
	}}
}

func addOverviewSuccessMetric(ctx context.Context, db dbschema.MigrationExecer) error {
	// Probe PostgreSQL first because a SQLite PRAGMA would abort its transaction.
	var schema string
	if err := db.QueryRowContext(ctx, `SELECT current_schema()`).Scan(&schema); err == nil {
		if _, err := db.ExecContext(ctx, `ALTER TABLE overview_totals ADD COLUMN IF NOT EXISTS successes NUMERIC NOT NULL DEFAULT 0`); err != nil {
			return fmt.Errorf("add overview_totals.successes: %w", err)
		}
		return requeueOverviewRequestProjection(ctx, db, "postgres")
	}
	exists, err := sqliteColumnExists(ctx, db, "overview_totals", "successes")
	if err != nil {
		return err
	}
	if !exists {
		if _, err := db.ExecContext(ctx, `ALTER TABLE overview_totals ADD COLUMN successes NUMERIC NOT NULL DEFAULT 0`); err != nil {
			return fmt.Errorf("add overview_totals.successes: %w", err)
		}
	}
	return requeueOverviewRequestProjection(ctx, db, "sqlite")
}

func requeueOverviewRequestProjection(ctx context.Context, db dbschema.MigrationExecer, driver string) error {
	statements := append(overviewRequestLogTriggerDropStatements(driver),
		// With the metric-carrying triggers gone, clearing stale totals and
		// re-marking every row cannot deduct a previous contribution again.
		`DELETE FROM overview_totals WHERE source = 'request_logs'`,
		`UPDATE request_logs SET overview_projected = 0`,
		// An empty source needs no backfill: stay complete so prepare/migrate
		// leave the job in the state migration 36 registered.
		`UPDATE overview_projection_progress SET ready = CASE WHEN EXISTS (SELECT 1 FROM request_logs) THEN 0 ELSE 1 END WHERE source = 'request_logs'`,
		`UPDATE data_backfills SET state = CASE WHEN EXISTS (SELECT 1 FROM request_logs) THEN 'pending' ELSE 'complete' END,
			remaining = CASE WHEN EXISTS (SELECT 1 FROM request_logs) THEN -1 ELSE 0 END,
			lease_owner = '', lease_expires_at = ''
		WHERE id = 'overview-v1-request_logs'`,
	)
	statements = append(statements, overviewRequestLogTriggerCreateStatements(driver)...)
	for _, statement := range statements {
		if _, err := db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("re-project overview request logs: %w", err)
		}
	}
	return nil
}

// The insert, capture and discard triggers from migration 35 carry no metric
// columns, so only the update, delete and replace-subtraction triggers embed
// the metric set and need rewriting. SQLite keeps migration 35's REPLACE
// capture machinery; PostgreSQL has no such migration.
func overviewRequestLogTriggerDropStatements(driver string) []string {
	table := "request_logs"
	if driver == "postgres" {
		return []string{
			"DROP TRIGGER IF EXISTS overview_" + table + "_update ON " + table,
			"DROP TRIGGER IF EXISTS overview_" + table + "_delete ON " + table,
			"DROP FUNCTION IF EXISTS overview_" + table + "_update_fn()",
			"DROP FUNCTION IF EXISTS overview_" + table + "_delete_fn()",
		}
	}
	return []string{
		"DROP TRIGGER IF EXISTS overview_" + table + "_update",
		"DROP TRIGGER IF EXISTS overview_" + table + "_delete",
		"DROP TRIGGER IF EXISTS overview_" + table + "_subtract_replaced",
	}
}

func overviewRequestLogTriggerCreateStatements(driver string) []string {
	table := "request_logs"
	add := overviewProjectionDelta(table, "NEW", 1, driver, overviewMetricColumnsV2)
	subtract := overviewProjectionDelta(table, "OLD", -1, driver, overviewMetricColumnsV2)
	if driver == "postgres" {
		return []string{
			"CREATE FUNCTION overview_" + table + "_update_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " + subtract + " " + add + " RETURN NEW; END $$",
			"CREATE FUNCTION overview_" + table + "_delete_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " + subtract + " RETURN OLD; END $$",
			"CREATE TRIGGER overview_" + table + "_update AFTER UPDATE OF " + overviewTriggerFields(table) + " ON " + table + " FOR EACH ROW WHEN (NEW.overview_projected > 0 AND (OLD.overview_projected > 0 OR NEW.overview_projected = 1)) EXECUTE FUNCTION overview_" + table + "_update_fn()",
			"CREATE TRIGGER overview_" + table + "_delete AFTER DELETE ON " + table + " FOR EACH ROW WHEN (OLD.overview_projected > 0) EXECUTE FUNCTION overview_" + table + "_delete_fn()",
		}
	}
	subtract += overviewSQLiteOverflowSQLFor(table, "OLD", overviewMetricColumnsV2)
	add += overviewSQLiteOverflowSQLFor(table, "NEW", overviewMetricColumnsV2)
	return []string{
		fmt.Sprintf("CREATE TRIGGER overview_%s_update AFTER UPDATE OF %s ON %s WHEN NEW.overview_projected > 0 AND (OLD.overview_projected > 0 OR NEW.overview_projected = 1) BEGIN %s %s END", table, overviewTriggerFields(table), table, subtract, add),
		fmt.Sprintf("CREATE TRIGGER overview_%s_delete AFTER DELETE ON %s WHEN OLD.overview_projected > 0 BEGIN %s END", table, table, subtract),
		fmt.Sprintf("CREATE TRIGGER overview_%s_subtract_replaced AFTER UPDATE OF consume ON overview_previous_%s BEGIN %s END", table, table, subtract),
	}
}

func overviewTriggerFields(table string) string {
	fields := append([]string{"overview_projected"}, overviewDimensionColumns...)
	if table == "usage_records" {
		fields = append(fields, "input_tokens", "cached_input_tokens", "cache_write_tokens", "output_tokens", "reasoning_tokens", "total_tokens", "cost_usd")
	} else {
		fields = append(fields, "status_code", "error_code")
	}
	return joinComma(fields)
}

func joinComma(values []string) string {
	result := ""
	for i, value := range values {
		if i > 0 {
			result += ", "
		}
		result += value
	}
	return result
}

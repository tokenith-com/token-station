package dbcli

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"tokenhub/backend/internal/dbschema"
	"tokenhub/backend/internal/server"
)

func cliTestEnv(t *testing.T) string {
	t.Helper()
	databaseURL := "sqlite://" + filepath.Join(t.TempDir(), "cli.db")
	t.Setenv("TOKENHUB_DATABASE_URL", databaseURL)
	return databaseURL
}

func runCLI(t *testing.T, args ...string) (int, string) {
	t.Helper()
	var stdout, stderr bytes.Buffer
	code := Run(context.Background(), args, &stdout, &stderr)
	return code, stdout.String() + stderr.String()
}

func prepareEarlierSQLite(t *testing.T, databaseURL string, version int64) *sql.DB {
	t.Helper()
	_, db, err := server.OpenRawDatabase(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	var registry []dbschema.Migration
	for _, migration := range server.SchemaMigrationRegistry() {
		if migration.Version <= version {
			registry = append(registry, migration)
		}
	}
	baseline, err := dbschema.SQLiteBaselineStatements()
	if err != nil {
		t.Fatal(err)
	}
	runner, err := dbschema.NewRunner(db, dbschema.DialectSQLite, registry, dbschema.WithFreshBaseline(baseline))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := runner.Adopt(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestMigrateTeamWalletReservationIndexBeforeServing(t *testing.T) {
	for _, existing := range []bool{false, true} {
		t.Run(fmt.Sprintf("existing_index=%t", existing), func(t *testing.T) {
			url := cliTestEnv(t)
			db := prepareEarlierSQLite(t, url, 39)
			// The previous release created the heartbeat table outside the ledger.
			// Do not run prepare: only the migration may supply the index.
			if _, err := db.Exec(`CREATE TABLE instance_heartbeats (
				instance_id TEXT PRIMARY KEY, release TEXT NOT NULL, started_at TEXT NOT NULL, last_seen TEXT NOT NULL)`); err != nil {
				t.Fatal(err)
			}
			const index = "idx_team_wallet_calls_reserved"
			if existing {
				if _, err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_team_wallet_calls_reserved ON team_wallet_calls(team_id) WHERE status = 'reserved'`); err != nil {
					t.Fatal(err)
				}
			}
			checkIndex := func(wantIndex bool) {
				t.Helper()
				// Read the schema first: migrate uses a different connection, and
				// EXPLAIN alone can still see this connection's old schema cache.
				var exists bool
				err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM pragma_index_list('team_wallet_calls')
					WHERE name = ? AND partial = 1 AND "unique" = 0)`, index).Scan(&exists)
				if err != nil || exists != wantIndex {
					t.Fatalf("partial index present=%t, want %t: %v", exists, wantIndex, err)
				}
				var id, parent, unused int
				var plan string
				err = db.QueryRow(`EXPLAIN QUERY PLAN SELECT SUM(reserved_micros) FROM team_wallet_calls
					WHERE team_id = ? AND status = 'reserved'`, "fixture").Scan(&id, &parent, &unused, &plan)
				if err != nil || strings.Contains(plan, index) != wantIndex {
					t.Fatalf("want index=%t, plan=%q err=%v", wantIndex, plan, err)
				}
			}
			checkIndex(existing)
			var before, after int
			if err := db.QueryRow("PRAGMA schema_version").Scan(&before); err != nil {
				t.Fatal(err)
			}
			code, output := runCLI(t, "migrate")
			if code != 0 || !strings.Contains(output, "applied 40 ") {
				t.Fatalf("migrate v39: code=%d output=%q", code, output)
			}
			checkIndex(true)
			if err := db.QueryRow("PRAGMA schema_version").Scan(&after); err != nil || (existing && before != after) {
				t.Fatalf("unexpected schema change: before=%d after=%d err=%v", before, after, err)
			}
			store, err := server.OpenStoreWithConfig(url, server.Config{Environment: "test"})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = store.Close() })
			checkIndex(true)
			if code, output := runCLI(t, "migrate"); code != 0 || !strings.Contains(output, "nothing to migrate") {
				t.Fatalf("repeat migrate: code=%d output=%q", code, output)
			}
		})
	}
}

func TestMigrateTeamWalletReservationIndexRejectsConflictingPredicate(t *testing.T) {
	url := cliTestEnv(t)
	db := prepareEarlierSQLite(t, url, 39)
	const conflicting = `CREATE INDEX idx_team_wallet_calls_reserved ON team_wallet_calls(team_id) WHERE status = 'RESERVED'`
	if _, err := db.Exec(conflicting); err != nil {
		t.Fatal(err)
	}
	if code, output := runCLI(t, "migrate"); code == 0 || !strings.Contains(output, "unexpected definition") {
		t.Fatalf("migrate conflicting index: code=%d output=%q", code, output)
	}
	var definition string
	if err := db.QueryRow(`SELECT sql FROM sqlite_master WHERE name = 'idx_team_wallet_calls_reserved'`).Scan(&definition); err != nil || definition != conflicting {
		t.Fatalf("conflicting index changed: definition=%q err=%v", definition, err)
	}
	if _, err := db.Exec(`DROP INDEX idx_team_wallet_calls_reserved`); err != nil {
		t.Fatal(err)
	}
	if code, output := runCLI(t, "repair", "--version", "40"); code != 0 || !strings.Contains(output, "migration re-applied") {
		t.Fatalf("repair after conflict resolution: code=%d output=%q", code, output)
	}
	if code, output := runCLI(t, "verify"); code != 0 {
		t.Fatalf("verify after repair: code=%d output=%q", code, output)
	}
}

func TestOverviewBackfillsRegisteredByPrepareAndMigrate(t *testing.T) {
	for _, command := range []string{"prepare", "migrate"} {
		t.Run(command, func(t *testing.T) {
			url := cliTestEnv(t)
			db := prepareEarlierSQLite(t, url, 11)
			if _, err := db.Exec("INSERT INTO usage_records (id, input_tokens) VALUES ('history', 7)"); err != nil {
				t.Fatal(err)
			}
			if code, output := runCLI(t, command); code != 0 {
				t.Fatalf("%s: %s", command, output)
			}
			s, err := openSession(url)
			if err != nil {
				t.Fatal(err)
			}
			defer s.close()
			if err := requireBackfillsComplete(t.Context(), s); err == nil || !strings.Contains(err.Error(), "overview-v1-usage_records") {
				t.Fatalf("contract preflight: %v", err)
			}
			var state string
			if err := db.QueryRow("SELECT state FROM data_backfills WHERE id = 'overview-v1-request_logs'").Scan(&state); err != nil || state != "complete" {
				t.Fatalf("empty source state=%s err=%v", state, err)
			}
		})
	}
}

func TestOverviewUpgradeDetectsPreviouslyReplacedSQLiteRows(t *testing.T) {
	url := cliTestEnv(t)
	db := prepareEarlierSQLite(t, url, 34)
	for _, statement := range []string{
		"PRAGMA recursive_triggers=OFF",
		"INSERT INTO usage_records (id, input_tokens) VALUES ('existing', 5)",
		"REPLACE INTO usage_records (id, input_tokens) VALUES ('existing', 8)",
	} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	store, err := server.OpenStoreForMaintenance(url, server.Config{Environment: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	global := server.UsageSummaryScope{Global: true}
	summary, progress, err := store.QueryOverviewSummary(t.Context(), server.UsageSummaryQuery{UsageRecords: global, RequestLogs: global})
	if err != nil || !progress.Ready || summary.UsageRecordCount != 1 || summary.InputTokens != 8 {
		t.Fatalf("summary=%+v progress=%+v err=%v", summary, progress, err)
	}
}

func TestUnknownCommandExitsTwo(t *testing.T) {
	cliTestEnv(t)
	code, output := runCLI(t, "bogus")
	if code != 2 || !strings.Contains(output, "unknown db command") {
		t.Fatalf("expected exit 2 with unknown-command message, got %d %q", code, output)
	}
}

func TestStatusAndMigrateOnUnadoptedDatabase(t *testing.T) {
	cliTestEnv(t)
	code, output := runCLI(t, "status")
	if code != 0 || !strings.Contains(output, "baseline recorded:   false") {
		t.Fatalf("status on empty database: code=%d output=%q", code, output)
	}
	code, output = runCLI(t, "migrate")
	if code != 1 || !strings.Contains(output, "adoption baseline") {
		t.Fatalf("migrate before adoption must require preparation, got %d %q", code, output)
	}
}

func TestServingRequiresPreparationAndDoesNotInitializeData(t *testing.T) {
	databaseURL := cliTestEnv(t)
	config := server.ConfigFromEnv()
	if store, err := server.OpenStoreWithConfig(databaseURL, config); err == nil {
		_ = store.Close()
		t.Fatal("serving unexpectedly prepared the database")
	} else if !strings.Contains(err.Error(), "tokenstation db prepare") {
		t.Fatalf("missing preparation instructions: %v", err)
	}

	if code, output := runCLI(t, "prepare"); code != 0 {
		t.Fatalf("prepare: code=%d output=%q", code, output)
	}
	store, err := server.OpenStoreWithConfig(databaseURL, config)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store.GetProject("prj_default"); ok {
		t.Error("serving seeded the default project")
	}
	if _, _, _, found, err := store.LoadProviderCatalogSnapshot(false); err != nil || found {
		t.Errorf("serving seeded the provider catalog or could not inspect it: found=%v err=%v", found, err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TOKENHUB_SEED_DEMO", "true")
	if code, output := runCLI(t, "prepare", "--initialize"); code != 0 {
		t.Fatalf("initialize: code=%d output=%q", code, output)
	}
	store, err = server.OpenStoreWithConfig(databaseURL, config)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()
	if _, ok := store.GetProject("prj_default"); !ok {
		t.Error("explicit initialization did not seed the default project")
	}
	if _, _, _, found, err := store.LoadProviderCatalogSnapshot(false); err != nil || !found {
		t.Errorf("explicit initialization did not seed the provider catalog: found=%v err=%v", found, err)
	}
	if len(store.ListProviderModels()) == 0 {
		t.Error("explicit initialization did not prepare the demo provider inventory")
	}
}

func TestPrepareAdoptsLegacyDatabaseWithoutPublishingHeartbeat(t *testing.T) {
	databaseURL := cliTestEnv(t)
	_, db, err := server.OpenRawDatabase(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	// A known pre-ledger TokenHub table selects the frozen legacy-adoption
	// path instead of the fresh-baseline replay.
	if _, err := db.Exec("CREATE TABLE projects (id TEXT PRIMARY KEY)"); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	code, output := runCLI(t, "prepare")
	if code != 0 || !strings.Contains(output, "database prepared") {
		t.Fatalf("prepare legacy database: code=%d output=%q", code, output)
	}
	code, output = runCLI(t, "verify")
	if code != 0 || !strings.Contains(output, "schema: verified") {
		t.Fatalf("verify prepared legacy database: code=%d output=%q", code, output)
	}

	_, db, err = server.OpenRawDatabase(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close() //nolint:errcheck // test cleanup
	var baselineCount, heartbeatTableCount, heartbeatCount int
	if err := db.QueryRow("SELECT COUNT(*) FROM schema_migrations WHERE version = 1 AND dirty = 0").Scan(&baselineCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'instance_heartbeats'").Scan(&heartbeatTableCount); err != nil {
		t.Fatal(err)
	}
	if heartbeatTableCount > 0 {
		if err := db.QueryRow("SELECT COUNT(*) FROM instance_heartbeats").Scan(&heartbeatCount); err != nil {
			t.Fatal(err)
		}
	}
	if baselineCount != 1 || heartbeatCount != 0 {
		t.Fatalf("prepare state: baseline=%d heartbeats=%d, want 1 and 0", baselineCount, heartbeatCount)
	}
}

func TestCommandsOnAdoptedDatabase(t *testing.T) {
	databaseURL := cliTestEnv(t)
	// Opening the store once adopts the database and records the baseline.
	// The file handle is released by the test process; nothing reopens it.
	if _, err := server.NewSQLiteStore(databaseURL); err != nil {
		t.Fatalf("open store: %v", err)
	}

	code, output := runCLI(t, "status")
	if code != 0 || !strings.Contains(output, "baseline recorded:   true") || !strings.Contains(output, fmt.Sprintf("current version:     %d", server.CurrentCompatibilityManifest().TargetVersion)) {
		t.Fatalf("status on adopted database: code=%d output=%q", code, output)
	}
	code, output = runCLI(t, "verify")
	if code != 0 || !strings.Contains(output, "ledger: verified") || !strings.Contains(output, "schema: verified") {
		t.Fatalf("verify on adopted database: code=%d output=%q", code, output)
	}
	code, output = runCLI(t, "migrate")
	if code != 0 || !strings.Contains(output, "nothing to migrate") {
		t.Fatalf("migrate on adopted database: code=%d output=%q", code, output)
	}
}

func TestRepairRequiresDirtyVersion(t *testing.T) {
	databaseURL := cliTestEnv(t)
	if _, err := server.NewSQLiteStore(databaseURL); err != nil {
		t.Fatal(err)
	}
	code, output := runCLI(t, "repair", "--version", "0")
	if code != 1 || !strings.Contains(output, "requires --version") {
		t.Fatalf("repair without version: code=%d output=%q", code, output)
	}
	code, output = runCLI(t, "repair", "--version", "1")
	if code != 1 || !strings.Contains(output, "not_dirty") {
		t.Fatalf("repair on clean version: code=%d output=%q", code, output)
	}
}

func TestContractDryRunOnAdoptedDatabase(t *testing.T) {
	databaseURL := cliTestEnv(t)
	// Open the store once to adopt, then simulate a drained serving instance:
	// the heartbeat table exists but holds no live rows. Without the table the
	// cluster preflight fails closed (it cannot prove no instance is serving).
	store, err := server.NewSQLiteStore(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	stopHeartbeat := store.StartInstanceHeartbeat("cli-test")
	stopHeartbeat()
	code, output := runCLI(t, "contract", "--dry-run")
	if code != 0 || !strings.Contains(output, "pending contract migrations: 0") || !strings.Contains(output, "dry run") {
		t.Fatalf("contract dry run: code=%d output=%q", code, output)
	}
	// Executing without the maintenance assertion is refused even with
	// nothing pending; on sqlite the internal backup only happens after it.
	code, output = runCLI(t, "contract")
	if code != 1 || !strings.Contains(output, "--maintenance") {
		t.Fatalf("contract without maintenance assertion: code=%d output=%q", code, output)
	}
}

func TestSQLiteContractBackupStoreDoesNotPublishHeartbeat(t *testing.T) {
	databaseURL := cliTestEnv(t)
	config := server.ConfigFromEnv()
	config.DatabaseURL = databaseURL
	config.SQLiteBackupDir = t.TempDir()

	if code, output := runCLI(t, "prepare"); code != 0 {
		t.Fatalf("prepare: code=%d output=%q", code, output)
	}
	runtimeStore, err := server.OpenStoreWithConfig(databaseURL, config)
	if err != nil {
		t.Fatal(err)
	}
	stopHeartbeat := runtimeStore.StartInstanceHeartbeat("cli-test")
	stopHeartbeat()
	if err := runtimeStore.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := openSession(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer s.close()
	maintenanceStore, err := server.OpenStoreForMaintenance(databaseURL, config)
	if err != nil {
		t.Fatal(err)
	}
	defer maintenanceStore.Close() //nolint:errcheck // test cleanup
	backup, err := maintenanceStore.CreateSQLiteBackup("tokenhub-db-contract", 30)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := maintenanceStore.GetSQLiteBackup(backup.ID); err != nil {
		t.Fatalf("verify backup: %v", err)
	}
	if err := requireNoLiveInstances(context.Background(), s); err != nil {
		t.Fatalf("maintenance backup store must not block contract: %v", err)
	}
}

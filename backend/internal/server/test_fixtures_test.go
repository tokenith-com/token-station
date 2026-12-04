package server

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattn/go-sqlite3"
)

var (
	emptyTestSQLite testSQLiteTemplate
	baseTestSQLite  testSQLiteTemplate
	demoTestSQLite  testSQLiteTemplate
)

type testSQLiteSeed func(Store, Config) error

type testSQLiteSeedInputs struct {
	catalog, adminPassword, secretKey, month string
}

type testSQLiteTemplate struct {
	once   sync.Once
	store  *GormStore
	inputs testSQLiteSeedInputs
	err    error
}

func testMemorySQLiteURL() string {
	return fmt.Sprintf("file:%s?mode=memory&cache=shared", NewID("mem"))
}

func newTestMemoryStore(t testing.TB) *MemoryStore {
	t.Helper()
	return newTestMemoryStoreWithConfig(t, ConfigFromEnv())
}

func newTestMemoryStoreWithConfig(t testing.TB, config Config) *MemoryStore {
	t.Helper()
	return emptyTestSQLite.open(t, config, nil)
}

func newBaseTestMemoryStore(t testing.TB) *MemoryStore {
	t.Helper()
	return baseTestSQLite.open(t, ConfigFromEnv(), BootstrapBaseDataWithConfig)
}

func newDemoTestMemoryStore(t testing.TB) *MemoryStore {
	t.Helper()
	return demoTestSQLite.open(t, ConfigFromEnv(), SeedDemoDataWithConfig)
}

func (template *testSQLiteTemplate) open(t testing.TB, config Config, seed testSQLiteSeed) *GormStore {
	t.Helper()
	inputs := testSQLiteSeedInputs{}
	if seed != nil {
		// Tests with their own catalog or generated bootstrap password must run
		// their own bootstrap. Do not snapshot those inputs for other tests.
		if config.ModelCatalogFile != defaultModelCatalogFile() || strings.TrimSpace(config.BootstrapAdminPassword) == "" {
			return seedTestMemoryStore(t, config, seed)
		}
		inputs = testSQLiteSeedInputs{config.ModelCatalogFile, config.BootstrapAdminPassword, config.SecretKey, time.Now().UTC().Format("2006-01")}
	}
	template.once.Do(func() {
		template.inputs = inputs
		templateConfig := Config{SecretKey: inputs.secretKey}
		template.store, template.err = OpenStoreForMaintenance(testMemorySQLiteURL(), templateConfig)
		if template.err == nil && seed != nil {
			template.err = seed(template.store, config)
		}
	})
	if seed != nil && template.inputs != inputs {
		return seedTestMemoryStore(t, config, seed)
	}
	if template.err != nil {
		t.Fatalf("prepare test SQLite template: %v", template.err)
	}
	// Open an independent copy through the normal serving path. The template
	// has no heartbeat or background workers.
	store, err := cloneTestSQLiteStore(t.Context(), template.store, config)
	if err != nil {
		t.Fatalf("open isolated test store: %v", err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Errorf("close test store: %v", err)
		}
	})
	return store
}

func seedTestMemoryStore(t testing.TB, config Config, seed testSQLiteSeed) *GormStore {
	t.Helper()
	store := newTestMemoryStoreWithConfig(t, config)
	if err := seed(store, config); err != nil {
		t.Fatalf("seed test store: %v", err)
	}
	return store
}

func closeTestSQLiteTemplates() {
	for _, template := range []*testSQLiteTemplate{&emptyTestSQLite, &baseTestSQLite, &demoTestSQLite} {
		if template.store != nil {
			_ = template.store.Close()
		}
	}
}

func cloneTestSQLiteStore(ctx context.Context, template *GormStore, config Config) (*GormStore, error) {
	sourceDB, err := template.db.DB()
	if err != nil {
		return nil, err
	}
	databaseURL := testMemorySQLiteURL()
	targetDB, err := sql.Open("sqlite3", databaseURL)
	if err != nil {
		return nil, err
	}
	defer targetDB.Close()
	source, err := sourceDB.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer source.Close()
	target, err := targetDB.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer target.Close()
	err = withSQLiteConn(target, func(dst *sqlite3.SQLiteConn) error {
		return withSQLiteConn(source, func(src *sqlite3.SQLiteConn) error {
			backup, err := dst.Backup("main", src, "main")
			if err != nil {
				return err
			}
			done, stepErr := backup.Step(-1)
			finishErr := backup.Finish()
			if stepErr != nil {
				return stepErr
			}
			if !done {
				return fmt.Errorf("copy of prepared test schema did not complete")
			}
			return finishErr
		})
	})
	if err != nil {
		return nil, err
	}
	return OpenStoreWithConfig(databaseURL, config)
}

func TestMemoryStoreFixturesIsolateWrites(t *testing.T) {
	first := newTestMemoryStore(t)
	second := newTestMemoryStore(t)
	first.AddModel(Model{Name: "fixture-only-model", Status: StatusActive})
	if len(first.ListModels()) != 1 || len(second.ListModels()) != 0 {
		t.Fatal("a write in one fixture was visible to another")
	}
}

func TestDemoMemoryStoreFixturesIsolateWrites(t *testing.T) {
	first := newDemoTestMemoryStore(t)
	if _, err := first.UpdateProject("prj_demo", Project{Name: "Changed demo project"}); err != nil {
		t.Fatal(err)
	}
	second := newDemoTestMemoryStore(t)
	project, exists := second.GetProject("prj_demo")
	if !exists || project.Name != "Demo Project" {
		t.Fatalf("new fixture copied an already modified project: %+v", project)
	}
	if secret, err := second.RevealAPIKey("key_demo"); err != nil || secret != "thk_demo_local" {
		t.Fatalf("copied fixture cannot reveal the demo key: %v", err)
	}
}

func newManagedTestServer(t testing.TB, store Store) *Server {
	t.Helper()
	return newManagedTestServerWithConfig(t, store, Config{AdminToken: "dev_admin_token"})
}

func newManagedTestServerWithConfig(t testing.TB, store Store, config Config) *Server {
	t.Helper()
	app := newTestServerWithShutdown(t, store, config, false)
	// Gateway fixtures can insert legacy routes and provider records directly.
	// Prepare that data explicitly before the tests begin sending requests.
	repairProviderAndRouteData(store, app.adapterRegistry)
	return app
}

func newTestServerWithClosedDatabase(t testing.TB, store Store, config Config) *Server {
	t.Helper()
	return newTestServerWithShutdown(t, store, config, true)
}

func newTestServerWithShutdown(t testing.TB, store Store, config Config, closesDatabase bool) *Server {
	t.Helper()
	app := NewWithConfig(store, config)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := app.Shutdown(ctx); err != nil && !(closesDatabase && isClosedDatabaseError(err)) {
			t.Errorf("shut down test server: %v", err)
		}
	})
	return app
}

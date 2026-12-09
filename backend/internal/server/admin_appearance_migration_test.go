package server

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"
)

func TestSQLiteAdminAppearanceUpgrade(t *testing.T) {
	testAdminAppearanceUpgrade(t, "sqlite://"+filepath.Join(t.TempDir(), "appearance-upgrade.db"), "schema36")
}

// Recreate the historical schema with real account/session records, then reopen
// through the production startup migration runner rather than calling SQL helpers.
func testAdminAppearanceUpgrade(t *testing.T, databaseURL, scenario string) {
	t.Helper()
	store, err := NewStoreWithDialect(databaseURL, Config{Environment: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	account := createTestAdminUser(t, store, "appearance-upgrade", "user")
	_, session, err := store.CreateAdminSession(account.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	saved := Appearance{Theme: "dark", Preset: "ocean-breeze", ContentWidth: "compact"}
	if _, err := store.SaveAdminUserAppearance(account.ID, saved); err != nil {
		t.Fatal(err)
	}

	statements := []string{`DELETE FROM schema_migrations WHERE version = 38`}
	switch scenario {
	case "schema36":
		statements = append(statements, `DELETE FROM schema_migrations WHERE version = 37`, `ALTER TABLE admin_users DROP COLUMN appearance`)
	case "broken37":
		statements = append(statements, `ALTER TABLE admin_users ALTER COLUMN appearance SET DEFAULT '{}'`, `ALTER TABLE admin_users ALTER COLUMN appearance SET NOT NULL`)
	case "repaired37":
		// The test deployment removed NOT NULL but retained migration 37's default.
		statements = append(statements, `ALTER TABLE admin_users ALTER COLUMN appearance DROP NOT NULL`, `ALTER TABLE admin_users ALTER COLUMN appearance SET DEFAULT '{}'`)
	case "fresh":
	default:
		t.Fatalf("unknown scenario %s", scenario)
	}
	for _, statement := range statements {
		if err := store.db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	upgraded, err := NewStoreWithDialect(databaseURL, Config{Environment: "test"})
	if err != nil {
		t.Fatalf("upgrade %s: %v", scenario, err)
	}
	t.Cleanup(func() { _ = upgraded.Close() })
	if err := VerifySchemaSemantics(t.Context(), databaseURL); err != nil {
		t.Fatalf("upgraded schema: %v", err)
	}
	user, valid := upgraded.ValidateAdminSession(session.Token)
	if !valid || user.ID != account.ID || user.Username != account.Username || user.Role != account.Role {
		t.Fatal("upgrade changed the account or invalidated its session")
	}
	if scenario != "schema36" && user.Appearance != saved {
		t.Fatalf("upgrade changed appearance: %+v", user.Appearance)
	}
	if err := upgraded.db.Exec(`UPDATE admin_users SET appearance = NULL WHERE id = ?`, account.ID).Error; err != nil {
		t.Fatalf("appearance must allow NULL: %v", err)
	}
	if err := upgraded.db.Exec(`INSERT INTO admin_users (id, username, email) VALUES ('appearance-default-check', 'appearance-default-check', 'appearance-default@example.test')`).Error; err != nil {
		t.Fatal(err)
	}
	var nullCount int64
	if err := upgraded.db.Raw(`SELECT COUNT(*) FROM admin_users WHERE id = 'appearance-default-check' AND appearance IS NULL`).Scan(&nullCount).Error; err != nil {
		t.Fatal(err)
	}
	if nullCount != 1 {
		t.Fatal("appearance default must match the nullable frozen baseline")
	}
	app := New(upgraded)
	response := doJSON(t, app.Handler(), http.MethodPut, "/api/admin/auth/appearance", saved, session.Token)
	if response.Code != http.StatusOK {
		t.Fatalf("save after upgrade: %d %s", response.Code, response.Body)
	}
	if got := appearanceFor(t, app.Handler(), session.Token); got != saved {
		t.Fatalf("appearance round trip: %+v", got)
	}
	if err := app.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := upgraded.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewStoreWithDialect(databaseURL, Config{Environment: "test"})
	if err != nil {
		t.Fatalf("repeat startup must be idempotent: %v", err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	if err := VerifySchemaSemantics(t.Context(), databaseURL); err != nil {
		t.Fatal(err)
	}
	if user, valid := reopened.ValidateAdminSession(session.Token); !valid || user.Appearance != saved {
		t.Fatal("appearance/session did not survive repeat startup")
	}
}

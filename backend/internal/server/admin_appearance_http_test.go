package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func newAppearanceTestServer(t *testing.T) (*Server, *GormStore, AdminUser, AdminUser) {
	t.Helper()
	store := newTestMemoryStore(t)
	alice, err := store.CreateAdminUser(AdminUser{Username: "appearance-alice", Email: "alice@example.test", Role: "user", Status: StatusActive}, "alice-password")
	if err != nil {
		t.Fatal(err)
	}
	bob, err := store.CreateAdminUser(AdminUser{Username: "appearance-bob", Email: "bob@example.test", Role: "user", Status: StatusActive}, "bob-password")
	if err != nil {
		t.Fatal(err)
	}
	return newManagedTestServer(t, store), store, alice, bob
}

func appearanceFor(t *testing.T, handler http.Handler, token string) Appearance {
	t.Helper()
	response := doJSON(t, handler, http.MethodGet, "/api/admin/auth/appearance", nil, token)
	if response.Code != http.StatusOK {
		t.Fatalf("read appearance: %d %s", response.Code, response.Body)
	}
	var payload struct {
		Appearance Appearance `json:"appearance"`
	}
	if err := json.Unmarshal([]byte(response.Body), &payload); err != nil {
		t.Fatal(err)
	}
	return payload.Appearance
}

func TestAdminAppearanceRoundTripsForCallerOnly(t *testing.T) {
	server, store, alice, bob := newAppearanceTestServer(t)
	_, aliceSession, err := store.AuthenticateAdminUser(alice.Username, "alice-password", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	_, bobSession, err := store.AuthenticateAdminUser(bob.Username, "bob-password", time.Hour)
	if err != nil {
		t.Fatal(err)
	}

	if got := appearanceFor(t, server.Handler(), aliceSession.Token); got != (Appearance{}) {
		t.Fatalf("new account unexpectedly has appearance %+v", got)
	}

	response := doJSON(t, server.Handler(), http.MethodPut, "/api/admin/auth/appearance",
		Appearance{Theme: "system", Preset: "ocean-breeze", ContentWidth: "compact"}, aliceSession.Token)
	if response.Code != http.StatusOK {
		t.Fatalf("save appearance: %d %s", response.Code, response.Body)
	}
	want := Appearance{Theme: "system", Preset: "ocean-breeze", ContentWidth: "compact"}
	if got := appearanceFor(t, server.Handler(), aliceSession.Token); got != want {
		t.Fatalf("alice appearance = %+v, want %+v", got, want)
	}
	// Preferences are per account: another caller still sees the default.
	if got := appearanceFor(t, server.Handler(), bobSession.Token); got != (Appearance{}) {
		t.Fatalf("bob inherited alice's appearance: %+v", got)
	}

	// Saving again replaces the whole record, including clearing a value.
	response = doJSON(t, server.Handler(), http.MethodPut, "/api/admin/auth/appearance",
		Appearance{Theme: "dark", Preset: "", ContentWidth: "full"}, aliceSession.Token)
	if response.Code != http.StatusOK {
		t.Fatalf("second save: %d %s", response.Code, response.Body)
	}
	if got := appearanceFor(t, server.Handler(), aliceSession.Token); got != (Appearance{Theme: "dark", ContentWidth: "full"}) {
		t.Fatalf("cleared preset was not persisted: %+v", got)
	}

	// A normal identity update must not wipe preferences.
	if _, err := store.UpdateAdminUser(alice.ID, AdminUser{Name: "Alice Renamed"}, ""); err != nil {
		t.Fatal(err)
	}
	if got := appearanceFor(t, server.Handler(), aliceSession.Token); got.Theme != "dark" || got.ContentWidth != "full" {
		t.Fatalf("identity update cleared appearance: %+v", got)
	}
}

func TestAdminAppearanceRejectsUnknownValues(t *testing.T) {
	server, _, alice, _ := newAppearanceTestServer(t)
	for _, test := range []struct {
		name       string
		body       Appearance
		wantCode   string
		httpStatus int
	}{
		{"theme", Appearance{Theme: "neon"}, "invalid_appearance_theme", http.StatusBadRequest},
		{"preset", Appearance{Preset: "../../etc/passwd"}, "invalid_appearance_preset", http.StatusBadRequest},
		{"width", Appearance{ContentWidth: "huge"}, "invalid_appearance_content_width", http.StatusBadRequest},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := doJSON(t, server.Handler(), http.MethodPut, "/api/admin/auth/appearance", test.body, "dev_admin_token")
			if response.Code != test.httpStatus || !strings.Contains(response.Body, `"code":"`+test.wantCode+`"`) {
				t.Fatalf("invalid value accepted: %d %s", response.Code, response.Body)
			}
		})
	}
	if got := appearanceFor(t, server.Handler(), "dev_admin_token"); got != (Appearance{}) {
		t.Fatalf("rejected writes still changed state: %+v", got)
	}
	_ = alice
}

func TestAdminAppearanceRequiresAuthentication(t *testing.T) {
	server, _, _, _ := newAppearanceTestServer(t)
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		req := doJSON(t, server.Handler(), method, "/api/admin/auth/appearance", Appearance{Theme: "dark"}, "not-a-session-token")
		if req.Code != http.StatusUnauthorized {
			t.Fatalf("%s without a session: %d %s", method, req.Code, req.Body)
		}
	}
}

func TestAdminAppearanceIsReturnedWithTheSession(t *testing.T) {
	_, store, alice, _ := newAppearanceTestServer(t)
	if _, err := store.SaveAdminUserAppearance(alice.ID, Appearance{Theme: "light", Preset: "lake-view"}); err != nil {
		t.Fatal(err)
	}
	user, _, err := store.AuthenticateAdminUser(alice.Username, "alice-password", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if user.Appearance.Theme != "light" || user.Appearance.Preset != "lake-view" {
		t.Fatalf("login payload lost appearance: %+v", user.Appearance)
	}
	if user.PasswordHash != "" {
		t.Fatal("login payload exposed the password hash")
	}
}

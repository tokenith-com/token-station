package server

import (
	"net/http"
	"testing"
	"time"
)

func TestCustomerReportEndpointsRequirePlatformAdministrator(t *testing.T) {
	app, store, customer := newCustomerReportFixture(t)
	endpoints := []struct{ method, path string }{
		{http.MethodGet, "/customers"},
		{http.MethodGet, "/jobs"},
		{http.MethodPost, "/snapshots"},
		{http.MethodGet, "/jobs/synthetic-report"},
		{http.MethodPost, "/jobs/synthetic-report/exports"},
		{http.MethodPost, "/jobs/synthetic-report/cancel"},
		{http.MethodPost, "/jobs/synthetic-report/retry"},
		{http.MethodGet, "/jobs/synthetic-report/download"},
	}
	for _, role := range []string{"team_leader", "user", "consumer", "security_admin"} {
		t.Run(role, func(t *testing.T) {
			user, err := store.CreateAdminUser(AdminUser{Username: "report-denied-" + role, Email: role + "@example.test", Name: "Synthetic denied user", Role: role, TeamID: customer.ID, Status: StatusActive}, "test-password-123")
			if err != nil {
				t.Fatal(err)
			}
			_, session, err := store.CreateAdminSession(user.ID, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			for _, endpoint := range endpoints {
				response := doJSON(t, app.Handler(), endpoint.method, customerReportBase+endpoint.path, map[string]string{}, session.Token)
				if response.Code != http.StatusForbidden {
					t.Errorf("%s %s: got %d, want 403", endpoint.method, endpoint.path, response.Code)
				}
			}
		})
	}
}

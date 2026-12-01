package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func TestCustomerReportJobsIncludeRecoverableSnapshots(t *testing.T) {
	app, store, customer := newCustomerReportFixture(t)
	admin, err := store.CreateAdminUser(AdminUser{Username: "recovery-admin", Email: "recovery@example.test", Name: "Recovery admin", Role: "admin", Status: StatusActive}, "test-password-123")
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := store.CreateAdminSession(admin.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for _, kind := range []string{"snapshot", "export"} {
		job := customerReportJob{ID: "recover-" + kind, Kind: kind, TeamID: customer.ID, ProjectID: customer.ProjectID, OwnerID: admin.ID, Status: "completed", QueryJSON: "{}", CustomerJSON: reportJSON(customer), CreatedAt: now, UpdatedAt: now, ExpiresAt: now.Add(customerReportTTL), LeaseUntil: now}
		if err := store.db.Create(&job).Error; err != nil {
			t.Fatal(err)
		}
	}
	response := doJSON(t, app.Handler(), http.MethodGet, customerReportBase+"/jobs", nil, session.Token)
	if response.Code != http.StatusOK {
		t.Fatalf("list jobs: %d %s", response.Code, response.Body)
	}
	var result struct {
		Data []customerReportJob `json:"data"`
	}
	if err := json.Unmarshal([]byte(response.Body), &result); err != nil {
		t.Fatal(err)
	}
	kinds := map[string]bool{}
	for _, job := range result.Data {
		kinds[job.Kind] = true
	}
	if !kinds["snapshot"] || !kinds["export"] {
		t.Fatalf("missing recoverable jobs: %+v", result.Data)
	}
}

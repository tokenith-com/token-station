package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func TestAdminRequestLogsListAccountLabelsAndFilterByAccount(t *testing.T) {
	store := newTestMemoryStore(t)
	server := newManagedTestServer(t, store)
	// The legacy admin token acts as the first listed user, so make it an admin.
	if _, err := store.CreateAdminUser(AdminUser{ID: "usr_platform_admin", Username: "admin", Name: "管理员", Email: "admin@example.test", Role: "admin", Status: StatusActive}, "member123456"); err != nil {
		t.Fatal(err)
	}
	member, err := store.CreateAdminUser(AdminUser{
		Username: "p1", Name: "deep员工1", Email: "p1@deep.com", Role: "user", Status: StatusActive,
	}, "member123456")
	if err != nil {
		t.Fatal(err)
	}
	other, err := store.CreateAdminUser(AdminUser{
		Username: "p2", Name: "other员工", Email: "p2@deep.com", Role: "user", Status: StatusActive,
	}, "member123456")
	if err != nil {
		t.Fatal(err)
	}
	memberProject, err := store.CreateProjectChecked(Project{ID: "prj_member", Name: "member", OwnerUserID: member.ID, Status: StatusActive})
	if err != nil {
		t.Fatal(err)
	}
	otherProject, err := store.CreateProjectChecked(Project{ID: "prj_other", Name: "other", OwnerUserID: other.ID, Status: StatusActive})
	if err != nil {
		t.Fatal(err)
	}
	memberKey, _, err := store.CreateAPIKey(memberProject.ID, APIKey{Name: "K1", Status: StatusActive}, "")
	if err != nil {
		t.Fatal(err)
	}
	otherKey, _, err := store.CreateAPIKey(otherProject.ID, APIKey{Name: "K2", Status: StatusActive}, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.db.Create(&[]RequestLog{
		{ID: "req-member-key", RequestID: "req-member-key", ProjectID: memberProject.ID, APIKeyID: memberKey.ID, StatusCode: http.StatusOK, CreatedAt: time.Now().UTC()},
		{ID: "req-other-key", RequestID: "req-other-key", ProjectID: otherProject.ID, APIKeyID: otherKey.ID, StatusCode: http.StatusOK, CreatedAt: time.Now().UTC()},
		{ID: "req-member-attributed", RequestID: "req-member-attributed", ProjectID: otherProject.ID, APIKeyID: otherKey.ID, AttributedUserID: member.ID, StatusCode: http.StatusOK, CreatedAt: time.Now().UTC()},
	}).Error; err != nil {
		t.Fatal(err)
	}

	response := doJSON(t, server.Handler(), http.MethodGet, "/api/admin/audit/requests", nil, "dev_admin_token")
	var all RequestLogPage
	if response.Code != http.StatusOK || json.Unmarshal([]byte(response.Body), &all) != nil {
		t.Fatalf("request logs = %d %s", response.Code, response.Body)
	}
	_ = all
	if len(all.Data) != 3 {
		t.Fatalf("expected 3 rows, got %d", len(all.Data))
	}
	if got := all.Accounts["req-member-key"]; got != "deep员工1 / p1@deep.com" {
		t.Fatalf("member key account label = %q", got)
	}
	if got := all.Accounts["req-member-attributed"]; got != "deep员工1 / p1@deep.com" {
		t.Fatalf("attributed account label = %q", got)
	}
	if got := all.Accounts["req-other-key"]; got != "other员工 / p2@deep.com" {
		t.Fatalf("other key account label = %q", got)
	}

	response = doJSON(t, server.Handler(), http.MethodGet, "/api/admin/audit/requests?account_user_id="+member.ID, nil, "dev_admin_token")
	var filtered RequestLogPage
	if response.Code != http.StatusOK || json.Unmarshal([]byte(response.Body), &filtered) != nil {
		t.Fatalf("filtered request logs = %d %s", response.Code, response.Body)
	}
	if filtered.Pagination.Total != 2 || len(filtered.Data) != 2 {
		t.Fatalf("expected 2 rows for the account, got %d", filtered.Pagination.Total)
	}
	for _, log := range filtered.Data {
		if log.RequestID == "req-other-key" {
			t.Fatalf("filter leaked another account's request: %+v", filtered.Data)
		}
	}
}

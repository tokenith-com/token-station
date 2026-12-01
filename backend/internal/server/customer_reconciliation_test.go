package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func newCustomerReportFixture(t *testing.T) (*Server, *GormStore, customerReportCustomer) {
	t.Helper()
	store := newTestMemoryStore(t)
	store.CreateResource("teams", AdminResource{ID: "report-team", Name: "Synthetic customer", Status: StatusActive})
	project := store.CreateProject(Project{ID: "report-project", Name: "Synthetic project", TeamID: "report-team", Status: StatusActive})
	app := newManagedTestServer(t, store)
	return app, store, customerReportCustomer{ID: "report-team", Name: "Synthetic customer", ProjectID: project.ID, ProjectName: project.Name}
}
func addCustomerReportEvidence(t *testing.T, store *GormStore, id string, at time.Time) {
	t.Helper()
	admission := meteringRequestSnapshot{RequestID: id, ProjectID: "report-project", ProjectName: "Historical project", TeamID: "report-team", APIKeyID: "historical-key", APIKeyName: "Historical key", ModelName: "synthetic-chat"}
	if err := store.db.Create(&meteringEntry{ID: id + ":admission", Kind: "admission", Scope: id, Payload: reportJSON(admission), CreatedAt: at}).Error; err != nil {
		t.Fatal(err)
	}
	settlement := map[string]any{"tenant": meteringShadowCharge{LegacyUSD: "0.123456", Status: "estimated"}}
	if err := store.db.Create(&meteringEntry{ID: id + ":settlement", Kind: "shadow_settlement", Scope: id, Payload: reportJSON(settlement), CreatedAt: at}).Error; err != nil {
		t.Fatal(err)
	}
}
func TestCustomerReportSnapshotAndArtifact(t *testing.T) {
	_, store, customer := newCustomerReportFixture(t)
	at := time.Now().UTC().Add(-time.Hour)
	addCustomerReportEvidence(t, store, "report-request", at)
	query := customerReportQuery{TeamID: customer.ID, From: at.Format("2006-01-02"), To: at.AddDate(0, 0, 1).Format("2006-01-02"), Timezone: "UTC", Locale: "zh-CN"}
	job := customerReportJob{ID: "snapshot-fixture", Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, Status: "running", LeaseOwner: "test-owner", QueryJSON: reportJSON(query), CustomerJSON: reportJSON(customer), CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(), ExpiresAt: time.Now().Add(customerReportTTL), LeaseUntil: time.Now()}
	if err := store.db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.buildCustomerReport(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if err := store.db.First(&job, "id = ?", job.ID).Error; err != nil {
		t.Fatal(err)
	}
	var summary customerReportSummary
	if err := json.Unmarshal([]byte(job.SummaryJSON), &summary); err != nil {
		t.Fatal(err)
	}
	if summary.Requests != 1 || summary.KnownAmount != "0.123456000000" || summary.UnknownDebit != 1 || summary.UnknownOutcome != 1 {
		t.Fatalf("Unexpected snapshot summary: %+v", summary)
	}
	// Source changes cannot change already persisted preview rows or exports.
	if err := store.db.Model(&meteringEntry{}).Where("scope = ?", "report-request").Update("payload", "{}").Error; err != nil {
		t.Fatal(err)
	}
	for _, format := range []string{"xlsx", "zip"} {
		data, actual, err := store.customerReportArtifact(context.Background(), job, "zh-CN", format)
		if err != nil {
			t.Fatal(err)
		}
		if actual != format {
			t.Fatalf("Unexpected format %s", actual)
		}
		archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			t.Fatal(err)
		}
		if len(archive.File) == 0 {
			t.Fatal("Empty report archive")
		}
		for _, file := range archive.File {
			if !strings.HasSuffix(file.Name, ".xml") {
				continue
			}
			reader, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			decoder := xml.NewDecoder(reader)
			for {
				_, err = decoder.Token()
				if err == io.EOF {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			_ = reader.Close()
		}
	}
}
func TestCustomerReportScopeAndValidation(t *testing.T) {
	app, store, customer := newCustomerReportFixture(t)
	admin := AdminUser{Role: "admin"}
	if _, err := app.customerReportScope(admin, customer.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := app.customerReportScope(AdminUser{Role: "team_leader", TeamID: "other-team"}, customer.ID); err == nil {
		t.Fatal("Cross-team customer was visible")
	}
	store.CreateProject(Project{ID: "second-project", Name: "Second", TeamID: customer.ID, Status: StatusActive})
	if _, err := app.customerReportScope(admin, customer.ID); err == nil {
		t.Fatal("Ambiguous customer mapping accepted")
	}
	query := customerReportQuery{TeamID: customer.ID, From: "2026-01-01", To: "2026-02-01", Timezone: "UTC", Locale: "en"}
	if err := query.validate(); err != nil {
		t.Fatal(err)
	}
	query.Timezone = "Invalid/Zone"
	if err := query.validate(); err == nil {
		t.Fatal("Invalid timezone accepted")
	}
}
func TestCustomerReportAuthorizationAndQueue(t *testing.T) {
	app, store, customer := newCustomerReportFixture(t)
	user, err := store.CreateAdminUser(AdminUser{Username: "report-member", Email: "report@example.test", Name: "Report member", Role: "user", Status: StatusActive}, "test-password-123")
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := store.CreateAdminSession(user.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	response := doJSON(t, app.Handler(), http.MethodGet, customerReportBase+"/customers", nil, session.Token)
	if response.Code != 403 {
		t.Fatalf("Member got %d", response.Code)
	}
	admin, err := store.CreateAdminUser(AdminUser{Username: "report-admin", Email: "report-admin@example.test", Name: "Report admin", Role: "admin", Status: StatusActive}, "test-password-123")
	if err != nil {
		t.Fatal(err)
	}
	_, adminSession, err := store.CreateAdminSession(admin.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	response = doJSON(t, app.Handler(), http.MethodPost, customerReportBase+"/snapshots", map[string]string{"team_id": customer.ID, "from": "2026-01-01", "to": "2026-02-01", "timezone": "UTC", "locale": "en"}, adminSession.Token)
	if response.Code != 202 {
		t.Fatalf("Snapshot got %d: %s", response.Code, response.Body)
	}
}
func TestCustomerReportWorkbookFormulaSafety(t *testing.T) {
	for _, value := range []string{"=1+1", " +SUM(A1:A2)", "\t@SUM(1)", "\n-1"} {
		if !strings.HasPrefix(reportCSVCell(value), "'") {
			t.Errorf("Unsafe CSV text: %q", value)
		}
	}
	data, err := customerReportWorkbook([]customerReportSheet{{Name: "安全 & notes", Rows: [][]string{{"ID", "Amount"}, {"=HYPERLINK(\"secret\")", "0.123456789012345678"}}}})
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range archive.File {
		reader, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(reader)
		_ = reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(body), "<f>") {
			t.Fatal("Export contains executable formula")
		}
	}
}

package server

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestCustomerReportRejectsMissingExportDetails(t *testing.T) {
	for _, positions := range [][]int{{}, {1}, {1, 3}, {1, 2, 3}} {
		t.Run(reportJSON(positions), func(t *testing.T) {
			_, store, customer := newCustomerReportFixture(t)
			job := customerReportJob{ID: "integrity", RowCount: 2, SummaryJSON: reportJSON(customerReportSummary{Requests: 2}), CustomerJSON: reportJSON(customer), QueryJSON: reportJSON(customerReportQuery{Timezone: "UTC"})}
			for _, position := range positions {
				if err := store.db.Create(&customerReportRow{SnapshotID: job.ID, Position: position, Payload: reportJSON(customerReportDetail{ID: "synthetic", At: time.Now().UTC()})}).Error; err != nil {
					t.Fatal(err)
				}
			}
			for _, format := range []string{"xlsx", "zip"} {
				data, _, err := store.customerReportArtifact(context.Background(), job, "en", format)
				if err == nil || len(data) != 0 || AsHTTPError(err).Code != "customer_report_incomplete" {
					t.Fatalf("%s: expected incomplete error and no artifact, got %v", format, err)
				}
			}
		})
	}
}

func TestCustomerReportPreservesTinyHistoricalAmounts(t *testing.T) {
	_, store, customer := newCustomerReportFixture(t)
	now := time.Now().UTC()
	at := now.Add(-time.Hour)
	if err := store.db.Create(&UsageRecord{ID: "tiny", RequestID: "tiny", ProjectID: customer.ProjectID, ModelName: "synthetic", CostUSD: 1e-13, CreatedAt: at}).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Create(&teamWalletCall{RequestID: "tiny", TeamID: customer.ID, Status: teamWalletCallReserved, ReservedMicros: 1, ExchangeRate: "1", CreatedAt: at}).Error; err != nil {
		t.Fatal(err)
	}
	q := customerReportQuery{TeamID: customer.ID, From: at.Format("2006-01-02"), To: at.AddDate(0, 0, 1).Format("2006-01-02"), Timezone: "UTC"}
	job := customerReportJob{ID: "tiny-report", Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, Status: "running", LeaseOwner: "test", CreatedAt: now, ExpiresAt: now.Add(customerReportTTL), QueryJSON: reportJSON(q), CustomerJSON: reportJSON(customer)}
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
	if summary.KnownAmount != "0.0000000000001" {
		t.Fatalf("nonzero historical amount rounded: %s", summary.KnownAmount)
	}
	for _, group := range summary.Groups {
		if group.KnownAmount != summary.KnownAmount {
			t.Fatalf("group rounded: %+v", group)
		}
	}
	sheets, err := store.customerReportSheets(context.Background(), job, "en")
	if err != nil {
		t.Fatal(err)
	}
	if sheets[4].Rows[1][12] != "0.0000000000001" {
		t.Fatalf("detail rounded: %v", sheets[4].Rows[1])
	}
	sum := new(big.Rat)
	for _, v := range []string{"0.00000000000001", "0.00000000000002"} {
		if err := reportAdd(sum, v); err != nil {
			t.Fatal(err)
		}
	}
	if reportDecimal(sum) != "0.00000000000003" {
		t.Fatal("decimal sum lost precision")
	}
	if err := reportAdd(sum, "NaN"); err == nil {
		t.Fatal("invalid amount silently ignored")
	}
}

func TestCustomerReportExpiredReadFailsBeforeCleanup(t *testing.T) {
	app, store, customer := newCustomerReportFixture(t)
	if err := app.customerReports.stop(context.Background()); err != nil {
		t.Fatal(err)
	}
	admin, err := store.CreateAdminUser(AdminUser{Username: "expiry-admin", Email: "expiry@example.test", Role: "admin", Status: StatusActive}, "test-password-123")
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := store.CreateAdminSession(admin.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	job := customerReportJob{ID: "expired-private", Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, Status: "completed", CreatedAt: now.Add(-8 * 24 * time.Hour), ExpiresAt: now.Add(-time.Second), QueryJSON: "private-query", CustomerJSON: "private-customer", SummaryJSON: `{"known_amount":"123.456"}`}
	if err := store.db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []struct{ method, path string }{{"GET", ""}, {"GET", "/download"}, {"POST", "/exports"}, {"POST", "/retry"}, {"POST", "/cancel"}} {
		response := doJSON(t, app.Handler(), endpoint.method, customerReportBase+"/jobs/"+job.ID+endpoint.path, nil, session.Token)
		if response.Code != http.StatusGone || !strings.Contains(response.Body, "customer_report_expired") {
			t.Fatalf("%s %s: %d %s", endpoint.method, endpoint.path, response.Code, response.Body)
		}
		if strings.Contains(response.Body, "123.456") || strings.Contains(response.Body, "private-query") {
			t.Fatal("expired financial contents leaked")
		}
	}
}

package server

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"
)

func TestCustomerReportLargeSnapshotDoesNotTruncateAtStatementLimit(t *testing.T) {
	_, store, customer := newCustomerReportFixture(t)
	at := time.Now().UTC().Add(-time.Hour)
	seeds := make([]meteringEntry, 10001)
	for i := range seeds {
		id := fmt.Sprintf("large-report-%06d", i)
		admission := meteringRequestSnapshot{RequestID: id, ProjectID: customer.ProjectID, TeamID: customer.ID, APIKeyID: "synthetic-key", ModelName: "synthetic-model"}
		seeds[i] = meteringEntry{ID: id + ":admission", Kind: "admission", Scope: id, Payload: reportJSON(admission), CreatedAt: at}
	}
	if err := store.db.CreateInBatches(seeds, 100).Error; err != nil {
		t.Fatal(err)
	}
	query := customerReportQuery{TeamID: customer.ID, From: at.Format("2006-01-02"), To: at.AddDate(0, 0, 1).Format("2006-01-02"), Timezone: "UTC", Locale: "en"}
	now := time.Now().UTC()
	job := customerReportJob{ID: "large-snapshot", Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, Status: "running", LeaseOwner: "test", QueryJSON: reportJSON(query), CustomerJSON: reportJSON(customer), CreatedAt: now, UpdatedAt: now, ExpiresAt: now.Add(customerReportTTL), LeaseUntil: now.Add(time.Hour)}
	if err := store.db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.buildCustomerReport(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if err := store.db.First(&job, "id = ?", job.ID).Error; err != nil {
		t.Fatal(err)
	}
	if job.RowCount != 10001 {
		t.Fatalf("Truncated report: got %d rows", job.RowCount)
	}
	var summary customerReportSummary
	if err := json.Unmarshal([]byte(job.SummaryJSON), &summary); err != nil {
		t.Fatal(err)
	}
	if summary.UnknownAmount != 10001 || summary.KnownAmount != "0.000000000000" {
		t.Fatalf("Missing settlements were treated as known: %+v", summary)
	}
	_, format, err := store.customerReportArtifact(context.Background(), job, "en", "xlsx")
	if err != nil {
		t.Fatal(err)
	}
	if format != "zip" {
		t.Fatalf("Large report should use ZIP, got %s", format)
	}
}

func TestCustomerReportExpiredJobsRemoveSensitiveData(t *testing.T) {
	_, store, customer := newCustomerReportFixture(t)
	now := time.Now().UTC()
	job := customerReportJob{ID: "expired-snapshot", Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, Status: "completed", QueryJSON: "private query", CustomerJSON: "private identity", SummaryJSON: "private amount", Artifact: []byte("private file"), CreatedAt: now.Add(-8 * 24 * time.Hour), UpdatedAt: now, ExpiresAt: now.Add(-time.Hour), LeaseUntil: now}
	if err := store.db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.db.Create(&customerReportRow{SnapshotID: job.ID, Position: 1, Payload: "private row"}).Error; err != nil {
		t.Fatal(err)
	}
	worker := customerReportWorker{store: store, owner: "cleanup-test"}
	worker.tick(context.Background())
	if err := store.db.First(&job, "id = ?", job.ID).Error; err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := store.db.Model(&customerReportRow{}).Where("snapshot_id = ?", job.ID).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if job.Status != "expired" || job.QueryJSON != "" || job.CustomerJSON != "" || job.SummaryJSON != "" || len(job.Artifact) != 0 || count != 0 {
		t.Fatal("Expired report retained private contents")
	}
}

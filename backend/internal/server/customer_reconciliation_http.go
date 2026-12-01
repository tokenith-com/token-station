package server

import (
	"encoding/json"
	"gorm.io/gorm"
	"net/http"
	"strconv"
	"time"
)

const customerReportBase = "/api/admin/customer-reconciliation"

func (s *Server) registerCustomerReportRoutes() {
	s.registerSingleMethodRoute(http.MethodGet, customerReportBase+"/customers", s.handleCustomerReportCustomers, jsonMethodNotAllowed(http.MethodGet))
	s.registerSingleMethodRoute(http.MethodPost, customerReportBase+"/snapshots", s.handleCustomerReportSnapshotCreate, jsonMethodNotAllowed(http.MethodPost))
	s.registerSingleMethodRoute(http.MethodGet, customerReportBase+"/jobs", s.handleCustomerReportJobs, jsonMethodNotAllowed(http.MethodGet))
	s.registerSingleMethodRoute(http.MethodGet, customerReportBase+"/jobs/{report_id}", s.handleCustomerReportGet, jsonMethodNotAllowed(http.MethodGet))
	s.registerSingleMethodRoute(http.MethodPost, customerReportBase+"/jobs/{report_id}/exports", s.handleCustomerReportExport, jsonMethodNotAllowed(http.MethodPost))
	s.registerSingleMethodRoute(http.MethodPost, customerReportBase+"/jobs/{report_id}/cancel", s.handleCustomerReportCancel, jsonMethodNotAllowed(http.MethodPost))
	s.registerSingleMethodRoute(http.MethodPost, customerReportBase+"/jobs/{report_id}/retry", s.handleCustomerReportRetry, jsonMethodNotAllowed(http.MethodPost))
	s.registerSingleMethodRoute(http.MethodGet, customerReportBase+"/jobs/{report_id}/download", s.handleCustomerReportDownload, jsonMethodNotAllowed(http.MethodGet))
}
func (s *Server) reportDB(w http.ResponseWriter, r *http.Request) (*GormStore, bool) {
	db, ok := s.store.(*GormStore)
	if !ok || s.customerReports == nil {
		writeError(w, r, NewHTTPError(503, "customer_reports_unavailable", "Customer report storage is unavailable"))
		return nil, false
	}
	w.Header().Set("Cache-Control", "no-store")
	return db, true
}
func (s *Server) handleCustomerReportCustomers(w http.ResponseWriter, r *http.Request) {
	user, ok := s.customerReportActor(w, r)
	if !ok {
		return
	}
	writeJSON(w, 200, map[string]any{"data": s.customerReportCustomers(user)})
}
func (s *Server) customerReportLoad(w http.ResponseWriter, r *http.Request) (AdminUser, *GormStore, customerReportJob, bool) {
	user, ok := s.customerReportActor(w, r)
	if !ok {
		return user, nil, customerReportJob{}, false
	}
	db, ok := s.reportDB(w, r)
	if !ok {
		return user, nil, customerReportJob{}, false
	}
	var job customerReportJob
	if err := db.db.WithContext(r.Context()).Omit("artifact").Where("id = ?", r.PathValue("report_id")).First(&job).Error; err != nil {
		writeError(w, r, NewHTTPError(404, "customer_report_not_found", "Report not found"))
		return user, db, job, false
	}
	customer, err := s.customerReportScope(user, job.TeamID)
	if err != nil || customer.ProjectID != job.ProjectID {
		writeError(w, r, NewHTTPError(404, "customer_report_not_found", "Report not found"))
		return user, db, job, false
	}
	if job.Status == "expired" || !job.ExpiresAt.After(time.Now().UTC()) {
		writeError(w, r, NewHTTPError(http.StatusGone, "customer_report_expired", "Report has expired; generate a new preview"))
		return user, db, customerReportJob{}, false
	}
	return user, db, job, true
}
func (s *Server) reportCreate(w http.ResponseWriter, r *http.Request, user AdminUser, db *GormStore, job customerReportJob) {
	now := time.Now().UTC()
	job.ID = NewID("crpt")
	job.OwnerID = user.ID
	job.Status = "queued"
	job.CreatedAt = now
	job.UpdatedAt = now
	job.ExpiresAt = now.Add(customerReportTTL)
	job.LeaseUntil = now
	job.Artifact = nil
	job.ErrorCode = ""
	job.LeaseOwner = ""
	job.SummaryJSON = ""
	job.RowCount = 0
	err := db.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		if err := db.lockScopeForUpdate(tx, "customer_report_queue", job.TeamID); err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&customerReportJob{}).Where("(team_id = ? OR owner_id = ?) AND status IN ? AND expires_at > ?", job.TeamID, user.ID, []string{"queued", "running"}, now).Count(&count).Error; err != nil {
			return err
		}
		if count >= 3 {
			return NewHTTPError(429, "customer_report_queue_full", "Wait for active report jobs to finish")
		}
		return tx.Create(&job).Error
	})
	if err != nil {
		writeError(w, r, err)
		return
	}
	s.recordAdminAudit(r, user, "create", "customer_report", job.ID, "", map[string]any{"kind": job.Kind, "team_id": job.TeamID, "snapshot_id": job.SnapshotID})
	s.customerReports.notify()
	writeJSON(w, http.StatusAccepted, job)
}
func (s *Server) handleCustomerReportSnapshotCreate(w http.ResponseWriter, r *http.Request) {
	user, ok := s.customerReportActor(w, r)
	if !ok {
		return
	}
	db, ok := s.reportDB(w, r)
	if !ok {
		return
	}
	var q customerReportQuery
	if err := s.decodeJSON(w, r, &q); err != nil {
		writeError(w, r, err)
		return
	}
	if err := q.validate(); err != nil {
		writeError(w, r, err)
		return
	}
	customer, err := s.customerReportScope(user, q.TeamID)
	if err != nil {
		writeError(w, r, err)
		return
	}
	s.reportCreate(w, r, user, db, customerReportJob{Kind: "snapshot", TeamID: customer.ID, ProjectID: customer.ProjectID, QueryJSON: reportJSON(q), CustomerJSON: reportJSON(customer)})
}
func (s *Server) handleCustomerReportJobs(w http.ResponseWriter, r *http.Request) {
	user, ok := s.customerReportActor(w, r)
	if !ok {
		return
	}
	db, ok := s.reportDB(w, r)
	if !ok {
		return
	}
	var jobs []customerReportJob
	query := db.db.WithContext(r.Context()).Omit("artifact")
	if normalizeAdminRole(user.Role) != "admin" {
		query = query.Where("team_id = ?", user.TeamID)
	}
	if err := query.Order("created_at DESC,id DESC").Limit(100).Find(&jobs).Error; err != nil {
		writeError(w, r, err)
		return
	}
	result := []customerReportJob{}
	for _, job := range jobs {
		customer, err := s.customerReportScope(user, job.TeamID)
		if err != nil || customer.ProjectID != job.ProjectID {
			continue
		}
		if !job.ExpiresAt.After(time.Now().UTC()) {
			job.Status = "expired"
		}
		result = append(result, job)
	}
	writeJSON(w, 200, map[string]any{"data": result})
}
func (s *Server) handleCustomerReportGet(w http.ResponseWriter, r *http.Request) {
	_, db, job, ok := s.customerReportLoad(w, r)
	if !ok {
		return
	}
	var summary customerReportSummary
	var customer customerReportCustomer
	var q customerReportQuery
	_ = json.Unmarshal([]byte(job.SummaryJSON), &summary)
	_ = json.Unmarshal([]byte(job.CustomerJSON), &customer)
	_ = json.Unmarshal([]byte(job.QueryJSON), &q)
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	if page > 1000 {
		writeError(w, r, NewHTTPError(400, "invalid_report_page", "Invalid report page"))
		return
	}
	rows := []customerReportDetail{}
	if job.Kind == "snapshot" && job.Status == "completed" {
		var stored []customerReportRow
		if err := db.db.WithContext(r.Context()).Where("snapshot_id = ?", job.ID).Order("position").Offset((page - 1) * 100).Limit(100).Find(&stored).Error; err != nil {
			writeError(w, r, err)
			return
		}
		for _, row := range stored {
			detail, err := reportDecodeDetail(row.Payload)
			if err != nil {
				writeError(w, r, err)
				return
			}
			rows = append(rows, detail)
		}
	}
	writeJSON(w, 200, map[string]any{"job": job, "summary": summary, "customer": customer, "query": q, "rows": rows, "page": page, "page_size": 100})
}
func (s *Server) handleCustomerReportExport(w http.ResponseWriter, r *http.Request) {
	user, db, snapshot, ok := s.customerReportLoad(w, r)
	if !ok {
		return
	}
	if snapshot.Kind != "snapshot" || snapshot.Status != "completed" {
		writeError(w, r, NewHTTPError(409, "customer_snapshot_not_ready", "Complete a current preview before exporting"))
		return
	}
	var input struct {
		Format string `json:"format"`
	}
	if err := s.decodeJSON(w, r, &input); err != nil {
		writeError(w, r, err)
		return
	}
	if input.Format != "xlsx" && input.Format != "zip" {
		writeError(w, r, NewHTTPError(400, "invalid_report_format", "Select XLSX or ZIP"))
		return
	}
	if snapshot.RowCount > 5000 {
		input.Format = "zip"
	}
	job := customerReportJob{Kind: "export", TeamID: snapshot.TeamID, ProjectID: snapshot.ProjectID, SnapshotID: snapshot.ID, QueryJSON: snapshot.QueryJSON, CustomerJSON: snapshot.CustomerJSON, Format: input.Format}
	s.reportCreate(w, r, user, db, job)
}
func (s *Server) handleCustomerReportCancel(w http.ResponseWriter, r *http.Request) {
	user, db, job, ok := s.customerReportLoad(w, r)
	if !ok {
		return
	}
	result := db.db.WithContext(r.Context()).Model(&customerReportJob{}).Where("id = ? AND status IN ?", job.ID, []string{"queued", "running"}).Updates(map[string]any{"status": "cancelled", "updated_at": time.Now().UTC()})
	if result.Error != nil {
		writeError(w, r, result.Error)
		return
	}
	s.recordAdminAudit(r, user, "cancel", "customer_report", job.ID, "", nil)
	writeJSON(w, 200, map[string]any{"cancelled": result.RowsAffected == 1})
}
func (s *Server) handleCustomerReportRetry(w http.ResponseWriter, r *http.Request) {
	user, db, job, ok := s.customerReportLoad(w, r)
	if !ok {
		return
	}
	if job.Status != "failed" && job.Status != "cancelled" {
		writeError(w, r, NewHTTPError(409, "customer_report_not_retryable", "Only failed or cancelled current reports can be retried"))
		return
	}
	if job.Kind == "export" {
		var snapshot customerReportJob
		if err := db.db.WithContext(r.Context()).Where("id = ? AND status = ? AND expires_at > ?", job.SnapshotID, "completed", time.Now().UTC()).First(&snapshot).Error; err != nil {
			writeError(w, r, NewHTTPError(409, "customer_snapshot_not_ready", "Generate a new preview"))
			return
		}
	}
	s.reportCreate(w, r, user, db, job)
}
func (s *Server) handleCustomerReportDownload(w http.ResponseWriter, r *http.Request) {
	user, db, job, ok := s.customerReportLoad(w, r)
	if !ok {
		return
	}
	if job.Kind != "export" || job.Status != "completed" {
		writeError(w, r, NewHTTPError(409, "customer_report_not_downloadable", "Report is not ready or has expired"))
		return
	}
	var artifact customerReportJob
	if err := db.db.WithContext(r.Context()).Select("artifact").Where("id = ? AND status = ? AND expires_at > ?", job.ID, "completed", time.Now().UTC()).First(&artifact).Error; err != nil {
		writeError(w, r, NewHTTPError(404, "customer_report_not_found", "Report not found"))
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	if job.Format == "zip" {
		w.Header().Set("Content-Type", "application/zip")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", `attachment; filename="tokenstation-`+job.ID+`.`+job.Format+`"`)
	s.recordAdminAudit(r, user, "download", "customer_report", job.ID, "", map[string]any{"row_count": job.RowCount})
	_, _ = w.Write(artifact.Artifact)
}

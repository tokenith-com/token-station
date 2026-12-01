package server

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"sync"
	"time"
)

type customerReportWorker struct {
	store  *GormStore
	cancel context.CancelFunc
	group  sync.WaitGroup
	wake   chan struct{}
	owner  string
}

func newCustomerReportWorker(store Store) *customerReportWorker {
	db, ok := store.(*GormStore)
	if !ok {
		return nil
	}
	worker := &customerReportWorker{store: db, wake: make(chan struct{}, 1), owner: NewID("report_worker")}
	ctx, cancel := context.WithCancel(context.Background())
	worker.cancel = cancel
	worker.group.Add(1)
	go func() {
		defer worker.group.Done()
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-worker.wake:
			case <-ticker.C:
			}
			worker.tick(ctx)
		}
	}()
	return worker
}
func (w *customerReportWorker) notify() {
	select {
	case w.wake <- struct{}{}:
	default:
	}
}
func (w *customerReportWorker) stop(ctx context.Context) error {
	w.cancel()
	done := make(chan struct{})
	go func() { w.group.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (w *customerReportWorker) tick(ctx context.Context) {
	now := time.Now().UTC()
	_ = w.store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var expired []customerReportJob
		if err := tx.Select("id").Where("expires_at <= ? AND status <> ?", now, "expired").Limit(100).Find(&expired).Error; err != nil {
			return err
		}
		for _, job := range expired {
			if err := tx.Where("snapshot_id = ?", job.ID).Delete(&customerReportRow{}).Error; err != nil {
				return err
			}
			if err := tx.Model(&customerReportJob{}).Where("id = ?", job.ID).Updates(map[string]any{"status": "expired", "artifact": nil, "summary_json": "", "query_json": "", "customer_json": "", "updated_at": now}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	var job customerReportJob
	if err := w.store.db.WithContext(ctx).Omit("artifact").Where("expires_at > ? AND (status = ? OR (status = ? AND lease_until < ?))", now, "queued", "running", now).Order("created_at,id").First(&job).Error; err != nil {
		return
	}
	// The long lease exceeds the bounded worker timeout. Atomic compare-and-swap
	// prevents a second instance from claiming an active generation.
	claimed := w.store.db.WithContext(ctx).Model(&customerReportJob{}).Where("id = ? AND (status = ? OR (status = ? AND lease_until < ?))", job.ID, "queued", "running", now).Updates(map[string]any{"status": "running", "lease_owner": w.owner, "lease_until": now.Add(10 * time.Minute), "updated_at": now})
	if claimed.Error != nil || claimed.RowsAffected != 1 {
		return
	}
	job.LeaseOwner = w.owner
	runCtx, cancel := context.WithTimeout(ctx, 8*time.Minute)
	defer cancel()
	var err error
	if job.Kind == "snapshot" {
		err = w.store.buildCustomerReport(runCtx, job)
	} else {
		err = w.store.buildCustomerReportExport(runCtx, job)
	}
	if err != nil {
		code := "customer_report_generation_failed"
		var httpError *HTTPError
		if errors.As(err, &httpError) {
			code = httpError.Code
		}
		if ctx.Err() != nil {
			code = "customer_report_interrupted"
		}
		_ = w.store.db.Model(&customerReportJob{}).Where("id = ? AND lease_owner = ? AND status = ?", job.ID, w.owner, "running").Updates(map[string]any{"status": "failed", "error_code": code, "updated_at": time.Now().UTC()}).Error
	}
}
func (s *GormStore) buildCustomerReportExport(ctx context.Context, job customerReportJob) error {
	var snapshot customerReportJob
	if err := s.db.WithContext(ctx).Where("id = ? AND status = ? AND expires_at > ?", job.SnapshotID, "completed", time.Now().UTC()).First(&snapshot).Error; err != nil {
		return err
	}
	var q customerReportQuery
	if err := json.Unmarshal([]byte(snapshot.QueryJSON), &q); err != nil {
		return err
	}
	artifact, format, err := s.customerReportArtifact(ctx, snapshot, q.Locale, job.Format)
	if err != nil {
		return err
	}
	result := s.db.WithContext(ctx).Model(&customerReportJob{}).Where("id = ? AND status = ? AND lease_owner = ?", job.ID, "running", job.LeaseOwner).Updates(map[string]any{"status": "completed", "artifact": artifact, "format": format, "row_count": snapshot.RowCount, "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return context.Canceled
	}
	return nil
}

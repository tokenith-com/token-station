package server

import (
	"log"
	"strings"
	"time"

	"gorm.io/gorm"
)

const (
	singleRouteFailureAlertCode      = "model_single_route_upstream_failure"
	singleRouteFailureWindow         = 5 * time.Minute
	singleRouteFailureAlertCooldown  = 10 * time.Minute
	singleRouteFailureAlertThreshold = 3
)

// RecordSingleRouteFailureAlert records an operator-facing warning when the last
// requests for a model all failed upstream and the model has only one configured
// active line. It is deliberately an alert only: it never changes routes, provider
// health, or request retry behavior.
func (s *GormStore) RecordSingleRouteFailureAlert(call CallContext, status int, code string, now time.Time) {
	model := strings.TrimSpace(call.Model.Name)
	if s == nil || s.db == nil || model == "" || status < 500 || !singleRouteFailureCode(code) {
		return
	}
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.lockScopeForUpdate(tx, "single_route_failure_alert", model); err != nil {
			return err
		}
		lines, err := s.activeModelLineCount(tx, model)
		if err != nil || lines != 1 {
			return err
		}
		if !hasRecentConsecutiveSingleRouteFailures(tx, model, now) {
			return nil
		}
		var existing int64
		if err := tx.Model(&AlertEvent{}).
			Where("scope_type = ? AND scope_id = ? AND code = ? AND created_at > ?", "model", model, singleRouteFailureAlertCode, now.Add(-singleRouteFailureAlertCooldown)).
			Count(&existing).Error; err != nil || existing != 0 {
			return err
		}
		return tx.Create(&AlertEvent{
			ID:        NewID("alert"),
			ScopeType: "model",
			ScopeID:   model,
			Severity:  "warning",
			Code:      singleRouteFailureAlertCode,
			Message:   "Model " + model + " has one active provider line and repeated upstream availability failures. Add a backup route or investigate the provider.",
			CreatedAt: now,
		}).Error
	}); err != nil {
		log.Printf("[tokenhub] could not record single-route failure alert model=%s: %v", model, err)
	}
}

func singleRouteFailureCode(code string) bool {
	switch strings.TrimSpace(code) {
	case "provider_upstream_unavailable", "provider_upstream_error", "codex_upstream_unavailable":
		return true
	default:
		return false
	}
}

func hasRecentConsecutiveSingleRouteFailures(tx *gorm.DB, model string, now time.Time) bool {
	var recent []RequestLog
	if err := tx.Model(&RequestLog{}).
		Select("status_code, error_code").
		Where("model_name = ? AND created_at > ?", model, now.Add(-singleRouteFailureWindow)).
		Order("created_at DESC, id DESC").
		Limit(singleRouteFailureAlertThreshold).
		Find(&recent).Error; err != nil || len(recent) < singleRouteFailureAlertThreshold {
		return false
	}
	for _, item := range recent {
		if item.StatusCode < 500 || !singleRouteFailureCode(item.ErrorCode) {
			return false
		}
	}
	return true
}

// activeModelLineCount counts configured, active provider/resource lines rather
// than only currently healthy candidates. That keeps the warning visible after a
// breaker or a provider health check temporarily removes the sole line.
func (s *GormStore) activeModelLineCount(tx *gorm.DB, model string) (int, error) {
	routes, err := activeModelRoutesForRequest(tx, model)
	if err != nil {
		return 0, err
	}
	providerIDs, explicitIDs, implicitIDs := routeCandidateLookupIDs(routes)
	providerDB := tx.Select("id", "status", "type", "options").Session(&gorm.Session{})
	providers, err := loadRouteCandidateProviders(providerDB, providerIDs)
	if err != nil {
		return 0, err
	}
	resourceDB := tx.Select("id", "provider_id", "status", "group", "resource_type").Session(&gorm.Session{})
	explicit, err := loadRouteCandidateResourcesByID(resourceDB, explicitIDs)
	if err != nil {
		return 0, err
	}
	implicit, err := loadRouteCandidateResourcesByProvider(resourceDB, implicitIDs)
	if err != nil {
		return 0, err
	}

	// Priority and route IDs do not create an independent upstream target.
	type target struct{ provider, resource, model string }
	seen := make(map[target]struct{})
	for _, route := range routes {
		provider, ok := providers[route.ProviderID]
		if !ok || provider.Status != StatusActive {
			continue
		}
		if route.ProviderResourceID != "" {
			resource, ok := explicit[route.ProviderResourceID]
			if ok && resource.ProviderID == provider.ID && resource.Status == StatusActive {
				seen[target{provider.ID, resource.ID, route.ProviderModel}] = struct{}{}
			}
			continue
		}
		group := strings.TrimSpace(route.ResourceGroup)
		resources := implicit[provider.ID]
		matched := false
		for _, resource := range resources {
			if resource.Status != StatusActive || (group != "" && resource.Group != group) {
				continue
			}
			matched = true
			seen[target{provider.ID, resource.ID, route.ProviderModel}] = struct{}{}
		}
		if !matched && !s.routeCandidateResourcesRequireSelection(provider, resources) {
			seen[target{provider.ID, "", route.ProviderModel}] = struct{}{}
		}
	}
	return len(seen), nil
}

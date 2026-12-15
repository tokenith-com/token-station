package server

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

const routeCandidateLookupBatchSize = 500

// canonicalRouteModelName resolves a requested model name to the catalog's
// spelling. Callers may send any case while routes are stored under the catalog
// name. It reports false when the name is unknown or ambiguous, or when the
// catalog could not be read; the caller then keeps the original name.
func canonicalRouteModelName(db *gorm.DB, modelName string) (string, bool) {
	if strings.TrimSpace(modelName) == "" {
		return modelName, false
	}
	model, err := resolveModelRecord(db, modelName, false)
	if err != nil || model.Name == modelName {
		return modelName, false
	}
	return model.Name, true
}

// activeModelRoutes reads the active routes stored under one exact model name.
func activeModelRoutes(db *gorm.DB, modelName string) ([]ModelRoute, error) {
	var routes []ModelRoute
	err := db.Where("model_name = ? AND status = ?", modelName, StatusActive).
		Order("priority asc, weight desc, created_at asc").
		Find(&routes).Error
	return routes, err
}

// activeModelRoutesForRequest is the hot-path lookup: the exact spelling is tried
// first, so a call in the catalog's own case costs no extra query. Only a name
// that has no routes falls back to a case-insensitive catalog lookup.
func activeModelRoutesForRequest(db *gorm.DB, modelName string) ([]ModelRoute, error) {
	routes, err := activeModelRoutes(db, modelName)
	if err != nil || len(routes) > 0 {
		return routes, err
	}
	if canonical, ok := canonicalRouteModelName(db, modelName); ok {
		return activeModelRoutes(db, canonical)
	}
	return routes, nil
}

func (s *GormStore) SelectRouteCandidates(modelName string) ([]RouteSelection, error) {
	var selections []RouteSelection
	now := time.Now().UTC()
	runRead := func(load func(*gorm.DB, string, time.Time) ([]RouteSelection, error)) error {
		return s.withReadSnapshot(func(db *gorm.DB) error {
			var err error
			selections, err = load(db, modelName, now)
			return err
		})
	}
	err := runRead(s.loadRouteCandidates)
	var batchErr *routeCandidateBatchLookupError
	if errors.As(err, &batchErr) {
		err = runRead(s.loadRouteCandidatesIndividually)
	}
	if err != nil {
		return nil, err
	}
	if len(selections) == 0 {
		return nil, ErrProviderMissing
	}
	return selections, nil
}

type routeCandidateBatchLookupError struct {
	target string
	err    error
}

func (e *routeCandidateBatchLookupError) Error() string {
	return fmt.Sprintf("batch load route candidate %s: %v", e.target, e.err)
}

func (e *routeCandidateBatchLookupError) Unwrap() error {
	return e.err
}

type providerResourceAvailability struct {
	required  bool
	missing   bool
	disabled  bool
	unhealthy bool
	cooling   bool
}

func (availability *providerResourceAvailability) observeMissing(required bool) {
	if !required {
		return
	}
	availability.required = true
	availability.missing = true
}

func (availability *providerResourceAvailability) observeUnavailable(required bool, resource ProviderResource, now time.Time) {
	if !required {
		return
	}
	availability.required = true
	switch {
	case resource.Status != StatusActive:
		availability.disabled = true
	case !resource.Healthy && resource.CooldownUntil != nil && now.Before(*resource.CooldownUntil):
		availability.cooling = true
	case !resource.Healthy:
		availability.unhealthy = true
	}
}

func (availability providerResourceAvailability) err() error {
	if !availability.required {
		return nil
	}
	switch {
	case availability.cooling:
		return NewHTTPError(http.StatusTooManyRequests, "provider_resource_cooling_down", "Provider resource is cooling down")
	case availability.unhealthy:
		return NewHTTPError(http.StatusServiceUnavailable, "provider_resource_unhealthy", "Provider resource is unhealthy")
	case availability.disabled:
		return NewHTTPError(http.StatusServiceUnavailable, "provider_resource_disabled", "Provider resource is disabled")
	case availability.missing:
		return NewHTTPError(http.StatusBadRequest, "provider_resource_missing", "Provider resource is missing")
	default:
		return nil
	}
}

func (s *GormStore) routeCandidateResourceRequired(provider Provider, resource ProviderResource) bool {
	return providerRouteRequiresResource(provider) || s.IsProviderAccountResourceType(provider.Type, resource.ResourceType)
}

func (s *GormStore) routeCandidateResourcesRequireSelection(provider Provider, resources []ProviderResource) bool {
	if routeCandidateProviderRequiresResource(provider) {
		return true
	}
	for _, resource := range resources {
		if s.IsProviderAccountResourceType(provider.Type, resource.ResourceType) {
			return true
		}
	}
	return false
}

func routeCandidateProviderRequiresResource(provider Provider) bool {
	return providerRouteRequiresResource(provider)
}

func (s *GormStore) loadRouteCandidates(db *gorm.DB, modelName string, now time.Time) ([]RouteSelection, error) {
	routes, err := activeModelRoutesForRequest(db, modelName)
	if err != nil {
		return nil, err
	}

	providerIDs, explicitResourceIDs, implicitProviderIDs := routeCandidateLookupIDs(routes)
	providers, err := loadRouteCandidateProviders(db, providerIDs)
	if err != nil {
		return nil, &routeCandidateBatchLookupError{target: "providers", err: err}
	}
	explicitResources, err := loadRouteCandidateResourcesByID(db, explicitResourceIDs)
	if err != nil {
		return nil, &routeCandidateBatchLookupError{target: "provider resources", err: err}
	}
	implicitResources, err := loadRouteCandidateResourcesByProvider(db, implicitProviderIDs)
	if err != nil {
		return nil, err
	}

	selections := make([]RouteSelection, 0, len(routes))
	var availability providerResourceAvailability
	for _, route := range routes {
		provider, ok := providers[route.ProviderID]
		if !ok || provider.Status != StatusActive || !provider.Healthy {
			continue
		}
		if route.ProviderResourceID != "" {
			resource, ok := explicitResources[route.ProviderResourceID]
			if !ok || resource.ProviderID != provider.ID {
				availability.observeMissing(true)
				continue
			}
			if resource.Status != StatusActive || !halfOpenEligible(resource, now) {
				availability.observeUnavailable(true, resource, now)
				continue
			}
			selections = append(selections, s.routeSelection(provider, &resource, route))
			continue
		}

		group := strings.TrimSpace(route.ResourceGroup)
		matched := false
		eligible := false
		for _, resource := range implicitResources[provider.ID] {
			if group != "" && resource.Group != group {
				continue
			}
			matched = true
			if resource.Status != StatusActive || !halfOpenEligible(resource, now) {
				availability.observeUnavailable(s.routeCandidateResourceRequired(provider, resource), resource, now)
				continue
			}
			resourceRoute := route
			resourceRoute.ProviderResourceID = resource.ID
			if resource.Weight > 0 {
				resourceRoute.Weight = resource.Weight
			}
			selections = append(selections, s.routeSelection(provider, &resource, resourceRoute))
			eligible = true
		}
		if !eligible {
			if s.routeCandidateResourcesRequireSelection(provider, implicitResources[provider.ID]) {
				if !matched {
					availability.observeMissing(true)
				}
			} else {
				selections = append(selections, s.routeSelection(provider, nil, route))
			}
		}
	}
	if len(selections) == 0 {
		if err := availability.err(); err != nil {
			return nil, err
		}
	}
	if err := s.attachRouteRuntimeStats(db, selections, now); err != nil {
		return nil, err
	}
	return selections, nil
}

func (s *GormStore) loadRouteCandidatesIndividually(db *gorm.DB, modelName string, now time.Time) ([]RouteSelection, error) {
	routes, err := activeModelRoutesForRequest(db, modelName)
	if err != nil {
		return nil, err
	}

	selections := make([]RouteSelection, 0, len(routes))
	var availability providerResourceAvailability
	for _, route := range routes {
		var provider Provider
		found, err := s.bestEffortRouteCandidateLookup(db, func() error {
			return db.First(&provider, "id = ?", route.ProviderID).Error
		})
		if err != nil {
			return nil, err
		}
		if !found || provider.Status != StatusActive || !provider.Healthy {
			continue
		}
		if route.ProviderResourceID != "" {
			var resource ProviderResource
			found, err := s.bestEffortRouteCandidateLookup(db, func() error {
				return db.First(&resource, "id = ? AND provider_id = ?", route.ProviderResourceID, provider.ID).Error
			})
			if err != nil {
				return nil, err
			}
			if !found {
				availability.observeMissing(true)
				continue
			}
			if resource.Status != StatusActive || !halfOpenEligible(resource, now) {
				availability.observeUnavailable(true, resource, now)
				continue
			}
			selections = append(selections, s.routeSelection(provider, &resource, route))
			continue
		}

		var resources []ProviderResource
		if err := db.Where("provider_id = ?", provider.ID).
			Order("priority asc, weight desc, created_at asc, id asc").
			Find(&resources).Error; err != nil {
			return nil, err
		}
		group := strings.TrimSpace(route.ResourceGroup)
		matched := false
		eligible := false
		for _, resource := range resources {
			if group != "" && resource.Group != group {
				continue
			}
			matched = true
			if resource.Status != StatusActive || !halfOpenEligible(resource, now) {
				availability.observeUnavailable(s.routeCandidateResourceRequired(provider, resource), resource, now)
				continue
			}
			resourceRoute := route
			resourceRoute.ProviderResourceID = resource.ID
			if resource.Weight > 0 {
				resourceRoute.Weight = resource.Weight
			}
			selections = append(selections, s.routeSelection(provider, &resource, resourceRoute))
			eligible = true
		}
		if !eligible {
			if s.routeCandidateResourcesRequireSelection(provider, resources) {
				if !matched {
					availability.observeMissing(true)
				}
			} else {
				selections = append(selections, s.routeSelection(provider, nil, route))
			}
		}
	}
	if len(selections) == 0 {
		if err := availability.err(); err != nil {
			return nil, err
		}
	}
	if err := s.attachRouteRuntimeStats(db, selections, now); err != nil {
		return nil, err
	}
	return selections, nil
}

func (s *GormStore) bestEffortRouteCandidateLookup(db *gorm.DB, lookup func() error) (bool, error) {
	if s.dbDriver != "postgres" {
		return lookup() == nil, nil
	}
	const (
		createSavepoint   = "SAVEPOINT route_candidate_item_lookup"
		rollbackSavepoint = "ROLLBACK TO SAVEPOINT route_candidate_item_lookup"
		releaseSavepoint  = "RELEASE SAVEPOINT route_candidate_item_lookup"
	)
	if err := db.Exec(createSavepoint).Error; err != nil {
		return false, fmt.Errorf("create route candidate item savepoint: %w", err)
	}
	if err := lookup(); err != nil {
		if rollbackErr := db.Exec(rollbackSavepoint).Error; rollbackErr != nil {
			return false, fmt.Errorf("load route candidate item: %v; rollback savepoint: %w", err, rollbackErr)
		}
		if releaseErr := db.Exec(releaseSavepoint).Error; releaseErr != nil {
			return false, fmt.Errorf("release failed route candidate item savepoint: %w", releaseErr)
		}
		return false, nil
	}
	if err := db.Exec(releaseSavepoint).Error; err != nil {
		return false, fmt.Errorf("release route candidate item savepoint: %w", err)
	}
	return true, nil
}

func routeCandidateLookupIDs(routes []ModelRoute) ([]string, []string, []string) {
	providerIDs := make([]string, 0, len(routes))
	explicitResourceIDs := make([]string, 0, len(routes))
	implicitProviderIDs := make([]string, 0, len(routes))
	providersSeen := make(map[string]bool, len(routes))
	explicitSeen := make(map[string]bool, len(routes))
	implicitSeen := make(map[string]bool, len(routes))
	for _, route := range routes {
		if route.ProviderID != "" && !providersSeen[route.ProviderID] {
			providersSeen[route.ProviderID] = true
			providerIDs = append(providerIDs, route.ProviderID)
		}
		if route.ProviderResourceID != "" {
			if !explicitSeen[route.ProviderResourceID] {
				explicitSeen[route.ProviderResourceID] = true
				explicitResourceIDs = append(explicitResourceIDs, route.ProviderResourceID)
			}
			continue
		}
		if route.ProviderID != "" && !implicitSeen[route.ProviderID] {
			implicitSeen[route.ProviderID] = true
			implicitProviderIDs = append(implicitProviderIDs, route.ProviderID)
		}
	}
	return providerIDs, explicitResourceIDs, implicitProviderIDs
}

func loadRouteCandidateProviders(db *gorm.DB, ids []string) (map[string]Provider, error) {
	providers := make(map[string]Provider, len(ids))
	err := eachRouteCandidateBatch(ids, func(batch []string) error {
		var items []Provider
		if err := db.Where("id IN ?", batch).Find(&items).Error; err != nil {
			return err
		}
		for _, item := range items {
			providers[item.ID] = item
		}
		return nil
	})
	return providers, err
}

func loadRouteCandidateResourcesByID(db *gorm.DB, ids []string) (map[string]ProviderResource, error) {
	resources := make(map[string]ProviderResource, len(ids))
	err := eachRouteCandidateBatch(ids, func(batch []string) error {
		var items []ProviderResource
		if err := db.Where("id IN ?", batch).Find(&items).Error; err != nil {
			return err
		}
		for _, item := range items {
			resources[item.ID] = item
		}
		return nil
	})
	return resources, err
}

func loadRouteCandidateResourcesByProvider(db *gorm.DB, providerIDs []string) (map[string][]ProviderResource, error) {
	resources := make(map[string][]ProviderResource, len(providerIDs))
	err := eachRouteCandidateBatch(providerIDs, func(batch []string) error {
		var items []ProviderResource
		if err := db.Where("provider_id IN ?", batch).
			Order("priority asc, weight desc, created_at asc, id asc").
			Find(&items).Error; err != nil {
			return err
		}
		for _, item := range items {
			resources[item.ProviderID] = append(resources[item.ProviderID], item)
		}
		return nil
	})
	return resources, err
}

func eachRouteCandidateBatch(ids []string, load func([]string) error) error {
	for start := 0; start < len(ids); start += routeCandidateLookupBatchSize {
		end := min(start+routeCandidateLookupBatchSize, len(ids))
		if err := load(ids[start:end]); err != nil {
			return err
		}
	}
	return nil
}

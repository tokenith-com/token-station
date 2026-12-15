package server

import (
	"errors"
	"net/http"
	"sort"
	"strings"

	"gorm.io/gorm"
)

// catalogReferenceModelSources are the metadata sources whose models describe
// upstream catalog entries rather than published models. A model from one of
// these sources is reachable upstream but has not been published to the
// external model directory, so it is not a grantable project or key model.
var catalogReferenceModelSources = map[string]bool{
	"tokenhub-standard-catalog": true,
	"public-provider-conf":      true,
}

// modelInExternalDirectory mirrors the admin console's modelIsInDirectory so a
// model the console cannot offer is also not grantable through the API.
func modelInExternalDirectory(tx *gorm.DB, model Model) bool {
	if model.Metadata[modelDirectoryRoleKey] == modelDirectoryRoleExternal {
		return true
	}
	var routes int64
	if err := tx.Model(&ModelRoute{}).Where("model_name = ?", model.Name).Count(&routes).Error; err == nil && routes > 0 {
		return true
	}
	return !catalogReferenceModelSources[strings.TrimSpace(model.Metadata["source"])]
}

// resolveModelRecord returns the model whose stored name matches the requested
// name. An exact match always wins, so two models that differ only by case stay
// distinct; a case-insensitive match is used only when it is unique.
func resolveModelRecord(tx *gorm.DB, name string, activeOnly bool) (Model, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Model{}, NewHTTPError(http.StatusNotFound, "model_not_found", "Model not found")
	}
	scoped := func() *gorm.DB {
		if activeOnly {
			return tx.Where("status = ?", StatusActive)
		}
		return tx
	}
	var model Model
	err := scoped().Where("name = ?", name).First(&model).Error
	if err == nil {
		return model, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return Model{}, err
	}
	var matches []Model
	if err := scoped().Where("LOWER(name) = LOWER(?)", name).Limit(2).Find(&matches).Error; err != nil {
		return Model{}, err
	}
	return pickResolvedModel(matches, name)
}

// pickResolvedModel applies the exact-first, unique-case-insensitive-fallback
// rule to a candidate set that has already been narrowed by the caller.
func pickResolvedModel(models []Model, name string) (Model, error) {
	for _, model := range models {
		if model.Name == name {
			return model, nil
		}
	}
	var matched *Model
	for index := range models {
		if !strings.EqualFold(models[index].Name, name) {
			continue
		}
		if matched != nil {
			return Model{}, NewHTTPError(http.StatusConflict, "model_name_ambiguous",
				"Model name matches more than one model, use the exact stored name")
		}
		matched = &models[index]
	}
	if matched == nil {
		return Model{}, NewHTTPError(http.StatusNotFound, "model_not_found", "Model not found")
	}
	return *matched, nil
}

// canonicalizeModelNames resolves each requested name to the spelling stored in
// the catalog. Directory-backed scopes and call routing then compare one
// canonical string, so a differently-cased request cannot be stored as an entry
// that never matches the model it was meant for.
func canonicalizeModelNames(tx *gorm.DB, modelNames []string, activeOnly, requireDirectory bool) ([]string, error) {
	resolved := make([]string, 0, len(modelNames))
	seen := map[string]bool{}
	for _, name := range modelNames {
		model, err := resolveModelRecord(tx, name, activeOnly)
		if err != nil {
			return nil, err
		}
		if requireDirectory && !modelInExternalDirectory(tx, model) {
			return nil, NewHTTPError(http.StatusBadRequest, "model_not_in_directory", "Model is not published to the external model directory")
		}
		if !seen[model.Name] {
			seen[model.Name] = true
			resolved = append(resolved, model.Name)
		}
	}
	sort.Strings(resolved)
	return resolved, nil
}

// canonicalizeModelNamesAgainst resolves names against an already loaded
// catalog. Admin validation paths hold no database handle, so they canonicalize
// from the same lists the console reads.
func canonicalizeModelNamesAgainst(models []Model, routes []ModelRoute, modelNames []string, requireDirectory bool) ([]string, error) {
	active := make([]Model, 0, len(models))
	for _, model := range models {
		if model.Status == StatusActive {
			active = append(active, model)
		}
	}
	routed := map[string]bool{}
	for _, route := range routes {
		routed[route.ModelName] = true
	}
	resolved := make([]string, 0, len(modelNames))
	seen := map[string]bool{}
	for _, name := range modelNames {
		model, err := pickResolvedModel(active, strings.TrimSpace(name))
		if err != nil {
			return nil, err
		}
		if requireDirectory && !(model.Metadata[modelDirectoryRoleKey] == modelDirectoryRoleExternal ||
			routed[model.Name] || !catalogReferenceModelSources[strings.TrimSpace(model.Metadata["source"])]) {
			return nil, NewHTTPError(http.StatusBadRequest, "model_not_in_directory", "Model is not published to the external model directory")
		}
		if !seen[model.Name] {
			seen[model.Name] = true
			resolved = append(resolved, model.Name)
		}
	}
	sort.Strings(resolved)
	return resolved, nil
}

// canonicalizeDirectoryModels validates the grant list and returns the stored
// model names. The directory is the platform-level publication decision, so an
// unpublished model cannot be granted to a project or key.
func canonicalizeDirectoryModels(tx *gorm.DB, modelNames []string) ([]string, error) {
	return canonicalizeModelNames(tx, modelNames, true, true)
}

// canonicalizeActiveModels validates a deny list and returns the stored model
// names. A deny list only removes access, so it may name any active model.
func canonicalizeActiveModels(tx *gorm.DB, modelNames []string) ([]string, error) {
	return canonicalizeModelNames(tx, modelNames, true, false)
}

// canonicalizeProjectModelAccess constrains a project's allow list to the
// external model directory and resolves both lists to stored model names.
func canonicalizeProjectModelAccess(tx *gorm.DB, allowed, excluded []string) ([]string, []string, error) {
	allowed, err := canonicalizeDirectoryModels(tx, allowed)
	if err != nil {
		return nil, nil, err
	}
	excluded, err = canonicalizeActiveModels(tx, excluded)
	if err != nil {
		return nil, nil, err
	}
	return allowed, excluded, nil
}

// modelSetContains reports whether a scope set contains the model. Matching is
// exact on purpose: scope writes canonicalize names to the catalog spelling and
// call admission resolves the requested model first, so the two sides always
// agree. A case-insensitive fallback here would grant a differently-cased model
// that coexists in the catalog as a deliberately separate entry.
func modelSetContains(set map[string]bool, modelName string) bool {
	return set[modelName]
}

// modelMembershipResolves reports whether the requested name resolves to one of
// the given models under the same exact-first, unique-case-insensitive rule.
func modelMembershipResolves(models []Model, name string) bool {
	_, err := pickResolvedModel(models, strings.TrimSpace(name))
	return err == nil
}

// rejectProjectModelScopeWrite keeps the project model scope inside platform
// administration. Team leaders narrow the effective scope through the per-user
// scope and per-key allow list instead; they cannot raise the ceiling.
func rejectProjectModelScopeWrite(user AdminUser, mode string, allowed, excluded []string) error {
	if isPlatformAdminRole(user.Role) {
		return nil
	}
	if strings.TrimSpace(mode) == "" && len(allowed) == 0 && len(excluded) == 0 {
		return nil
	}
	return NewHTTPError(http.StatusForbidden, "project_model_scope_forbidden",
		"Only platform administrators can change a project's model access scope")
}

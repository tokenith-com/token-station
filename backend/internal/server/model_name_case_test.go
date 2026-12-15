package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// A scope editor may send a different case from the catalog spelling. The write
// should resolve to the stored model instead of reporting model_not_found.
func TestProjectModelAccessAcceptsCaseVariantName(t *testing.T) {
	f := buildModelAccessChainFixture(t)

	update := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
		"model_access_mode": ModelAccessModeRestricted,
		"allowed_models":    []string{"MODEL-A", "Model-B"},
	}, f.adminToken)
	if update.Code != http.StatusOK {
		t.Fatalf("case-variant project scope = %d %s, want 200", update.Code, update.Body)
	}
	project, ok := f.server.store.GetProject(f.project.ID)
	if !ok || strings.Join(project.AllowedModels, ",") != "model-a,model-b" {
		t.Fatalf("stored allow list = %v, want catalog spelling", project.AllowedModels)
	}
	// Calls with either spelling reach the same model.
	f.assertAdmission(t, f.leaderKey, "model-a", true)
	f.assertAdmission(t, f.leaderKey, "MODEL-A", true)
	f.assertAdmission(t, f.leaderKey, "model-c", false)
}

// When two models deliberately differ only by case, each stays its own target:
// a scope grant resolves to the exact stored name, not to the sibling.
func TestCaseDistinctModelsStayDistinct(t *testing.T) {
	f := buildModelAccessChainFixture(t)
	store := f.server.store.(*GormStore)
	for _, name := range []string{"GPT-6.1-sol", "gpt-6.1-sol"} {
		store.AddModel(Model{ID: name, Name: name, Family: "sol", Status: StatusActive, Modality: "chat"})
		store.AddRoute(ModelRoute{ModelName: name, ProviderID: "prv_chain", ProviderModel: name, Status: StatusActive, Priority: 1})
	}
	// The exact spelling is stored as-is.
	update := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
		"model_access_mode": ModelAccessModeRestricted,
		"allowed_models":    []string{"GPT-6.1-sol"},
	}, f.adminToken)
	if update.Code != http.StatusOK {
		t.Fatalf("exact mixed-case grant = %d %s", update.Code, update.Body)
	}
	project, _ := f.server.store.GetProject(f.project.ID)
	if strings.Join(project.AllowedModels, ",") != "GPT-6.1-sol" {
		t.Fatalf("stored allow list = %v", project.AllowedModels)
	}

	// An ambiguous spelling that matches both entries is rejected, not guessed.
	ambiguous := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
		"model_access_mode": ModelAccessModeRestricted,
		"allowed_models":    []string{"gPt-6.1-SOL"},
	}, f.adminToken)
	if ambiguous.Code != http.StatusConflict || !strings.Contains(ambiguous.Body, "model_name_ambiguous") {
		t.Fatalf("ambiguous grant = %d %s, want 409 model_name_ambiguous", ambiguous.Code, ambiguous.Body)
	}

	// The granted model admits calls; the case-sibling does not.
	if _, err := f.server.store.StartCall(context.Background(), f.project, f.leaderKey, "GPT-6.1-sol", 0); err != nil {
		t.Fatalf("granted model admission: %v", err)
	}
	if _, err := f.server.store.StartCall(context.Background(), f.project, f.leaderKey, "gpt-6.1-sol", 0); err == nil {
		t.Fatal("case-sibling should not be admitted by the other model's grant")
	}
}

// A user scope editor may also send a different case. The scope should store
// the catalog spelling and allow calls in either case.
func TestUserModelAccessAcceptsCaseVariantName(t *testing.T) {
	f := buildModelAccessChainFixture(t)
	updated := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
		"model_access_mode": ModelAccessModeRestricted,
		"allowed_models":    []string{"model-a", "model-b"},
	}, f.adminToken)
	if updated.Code != http.StatusOK {
		t.Fatalf("project update failed: %d %s", updated.Code, updated.Body)
	}
	created := doJSON(t, f.app, http.MethodPost, "/api/admin/resources/"+userModelAccessResourceKind, map[string]any{
		"name":   "Case variant scope",
		"status": StatusActive,
		"fields": map[string]any{
			"user_id":           f.memberID,
			"model_access_mode": ModelAccessModeRestricted,
			"allowed_models":    []string{"MODEL-B"},
		},
	}, f.leaderToken)
	if created.Code != http.StatusCreated {
		t.Fatalf("case-variant user scope = %d %s, want 201", created.Code, created.Body)
	}
	var resource AdminResource
	if err := json.Unmarshal([]byte(created.Body), &resource); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(stringSliceFromPayload(resource.Fields["allowed_models"]), ","); got != "model-b" {
		t.Fatalf("stored user scope = %q, want model-b", got)
	}
	// The member's grant admits the catalog spelling and the requested case.
	f.assertAdmission(t, f.memberKey, "model-b", true)
	f.assertAdmission(t, f.memberKey, "MODEL-B", true)
	f.assertAdmission(t, f.memberKey, "model-a", false)
}

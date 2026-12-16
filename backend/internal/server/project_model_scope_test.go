package server

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestProjectScopeRetainsUnavailableNamesOnlyInTheSameList(t *testing.T) {
	f := buildModelAccessChainFixture(t)
	store := f.server.store.(*GormStore)
	patch := func(mode, field string, names ...string) (int, string) {
		t.Helper()
		res := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
			"team_id": f.project.TeamID, "model_access_mode": mode, field: names,
		}, f.adminToken)
		return res.Code, res.Body
	}
	for _, tc := range []struct{ mode, field, otherMode, otherField string }{
		{ModelAccessModeRestricted, "allowed_models", ModelAccessModeExcluded, "excluded_models"},
		{ModelAccessModeExcluded, "excluded_models", ModelAccessModeRestricted, "allowed_models"},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			store.AddModel(Model{Name: "old-model", Status: StatusActive})
			store.AddModel(Model{Name: "paused", Status: StatusActive})
			if code, body := patch(tc.mode, tc.field, "old-model", "paused", "model-a"); code != http.StatusOK {
				t.Fatalf("initial scope = %d %s", code, body)
			}
			if err := store.DeleteModel("old-model"); err != nil {
				t.Fatal(err)
			}
			if _, err := store.UpdateModel("paused", Model{Status: StatusDisabled}); err != nil {
				t.Fatal(err)
			}
			// A new case sibling must not silently inherit an obsolete grant.
			store.AddModel(Model{Name: "OLD-MODEL", Status: StatusActive})
			if code, body := patch(tc.mode, tc.field, "old-model", "paused", "model-a", "Model-B"); code != http.StatusOK {
				t.Fatalf("add alongside unavailable names = %d %s", code, body)
			}
			assertScope := func(want ...string) {
				t.Helper()
				p, ok := store.GetProject(f.project.ID)
				names := p.AllowedModels
				if tc.mode == ModelAccessModeExcluded {
					names = p.ExcludedModels
				}
				if !ok || p.ModelAccessMode != tc.mode || !slices.Equal(names, want) {
					t.Fatalf("stored scope = %s %q, want %s %q", p.ModelAccessMode, names, tc.mode, want)
				}
			}
			assertScope("model-a", "model-b", "old-model", "paused")
			if code, body := patch(tc.otherMode, tc.otherField, "paused"); code != http.StatusNotFound {
				t.Fatalf("carry stale name across modes = %d %s", code, body)
			}
			if code, body := patch(tc.mode, tc.field, "model-a", "model-b", "paused"); code != http.StatusOK {
				t.Fatalf("remove one stale name = %d %s", code, body)
			}
			assertScope("model-a", "model-b", "paused")
			if code, body := patch(tc.mode, tc.field, "model-a", "model-b"); code != http.StatusOK {
				t.Fatalf("remove disabled model = %d %s", code, body)
			}
			if code, body := patch(tc.mode, tc.field, "model-c", "paused"); code != http.StatusNotFound {
				t.Fatalf("re-add disabled model = %d %s", code, body)
			}
			assertScope("model-a", "model-b")
		})
	}
}

func TestProjectScopeErrorsIdentifyTheRejectedName(t *testing.T) {
	f := buildModelAccessChainFixture(t)
	store := f.server.store.(*GormStore)
	store.AddModel(Model{Name: "disabled", Status: StatusDisabled})
	store.AddModel(Model{Name: "DISABLED", Status: StatusActive})
	store.AddModel(Model{Name: "MODEL-A", Status: StatusActive})
	store.AddModel(Model{Name: "reference", Status: StatusActive, Metadata: map[string]string{"source": "tokenhub-standard-catalog"}})
	for _, tc := range []struct {
		name, code, reason string
		status             int
	}{
		{"missing", "model_not_found", "missing", http.StatusNotFound},
		{"disabled", "model_not_found", "disabled", http.StatusNotFound},
		{"Model-A", "model_name_ambiguous", "ambiguous", http.StatusConflict},
		{"reference", "model_not_in_directory", "unpublished", http.StatusBadRequest},
	} {
		t.Run(tc.reason, func(t *testing.T) {
			res := doJSON(t, f.app, http.MethodPatch, "/api/admin/projects/"+f.project.ID, map[string]any{
				"model_access_mode": ModelAccessModeRestricted, "allowed_models": []string{"model-b", tc.name},
			}, f.adminToken)
			var body struct {
				Error struct {
					Code, Message string
					Details       map[string]string
				}
			}
			if err := json.Unmarshal([]byte(res.Body), &body); err != nil {
				t.Fatal(err)
			}
			got := body.Error
			if res.Code != tc.status || got.Code != tc.code || got.Details["model_name"] != tc.name || got.Details["reason"] != tc.reason || !strings.Contains(got.Message, tc.name) {
				t.Fatalf("unexpected model scope error: %d %s", res.Code, res.Body)
			}
		})
	}
}

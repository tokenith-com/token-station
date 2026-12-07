package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func newVideoPublicationFixture(t *testing.T, providerType string) (*Server, *GormStore, ModelRoute, map[string]any, *int) {
	t.Helper()
	calls := 0
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if r.URL.Path != "/v1/videos/generations" || body["model"] != "vendor-video" || r.Header.Get("Authorization") != "Bearer fixture-upstream-key" {
			t.Error("unexpected video upstream request")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"task_id":"synthetic-video-task","status":"submitted"}],"usage":{"input_tokens":3,"output_tokens":7,"total_tokens":10}}`)
	}))
	t.Cleanup(remote.Close)
	store := newTestMemoryStore(t)
	provider := store.AddProvider(Provider{ID: "video-provider", Type: providerType, BaseURL: remote.URL + "/v1", APIKey: "fixture-upstream-key", Status: StatusActive, Healthy: true})
	store.AddProviderModel(ProviderModel{ProviderID: provider.ID, UpstreamModel: "vendor-video", Modality: "video", Status: StatusActive, Metadata: map[string]string{"endpoints": "videos/generations"}})
	server := NewWithConfig(store, Config{AdminToken: "media-admin", SecretKey: "media-secret", ImageStorageDir: t.TempDir()})
	t.Cleanup(func() { _ = server.Shutdown(context.Background()) })
	route := ModelRoute{ModelName: "public-video", ProviderID: provider.ID, ProviderModel: "vendor-video", Status: StatusActive, Weight: 100}
	model := map[string]any{"name": route.ModelName, "modality": "video", "status": StatusActive, "metadata": map[string]string{"endpoints": "videos/generations"}}
	return server, store, route, model, &calls
}

func assertVideoInventorySupport(t *testing.T, server *Server, want bool) {
	t.Helper()
	response := doJSON(t, server.Handler(), http.MethodGet, "/api/admin/provider-models?provider_id=video-provider", nil, "media-admin")
	var inventory struct {
		Data []ProviderModel `json:"data"`
	}
	if response.Code != http.StatusOK || json.Unmarshal([]byte(response.Body), &inventory) != nil || len(inventory.Data) != 1 {
		t.Fatalf("invalid video inventory: %d %s", response.Code, response.Body)
	}
	if got := inventory.Data[0].CallSupported; got == nil || *got != want {
		t.Fatalf("video inventory call_supported=%v, want %v", got, want)
	}
}

func TestVideoModelsCanBePublishedAndInvoked(t *testing.T) {
	for _, providerType := range []string{ProviderOpenAI, ProviderOpenAICompatible} {
		for _, publication := range []string{"initial route", "separate route"} {
			t.Run(providerType+"/"+publication, func(t *testing.T) {
				server, store, route, model, calls := newVideoPublicationFixture(t, providerType)
				assertVideoInventorySupport(t, server, true)
				response := publishAudioFixture(t, server, route, model, publication)
				if response.Code != http.StatusCreated {
					t.Fatalf("video publication failed: %d %s", response.Code, response.Body)
				}
				project := store.CreateProject(Project{Name: "Video publication", Status: StatusActive})
				_, key, err := store.CreateAPIKey(project.ID, APIKey{Name: "Video key", Allowed: []string{route.ModelName}, Status: StatusActive}, "thk_video_publication")
				if err != nil {
					t.Fatal(err)
				}
				result := doJSON(t, server.Handler(), http.MethodPost, "/v1/videos/generations", map[string]any{"model": route.ModelName, "prompt": "A synthetic landscape"}, key)
				if result.Code != http.StatusOK || *calls != 1 {
					t.Fatalf("published video invocation failed: %d calls=%d %s", result.Code, *calls, result.Body)
				}
			})
		}
	}
}

func TestVideoPublicationRejectsUnsupportedAdapters(t *testing.T) {
	for _, scenario := range []string{"no video protocol", "no media capability", "no media implementation", "public endpoint mismatch", "upstream endpoint mismatch", "upstream modality mismatch"} {
		for _, publication := range []string{"initial route", "separate route"} {
			t.Run(scenario+"/"+publication, func(t *testing.T) {
				providerType := ProviderOpenAICompatible
				if scenario == "no video protocol" {
					providerType = "local"
				}
				server, store, route, model, calls := newVideoPublicationFixture(t, providerType)
				inventorySupported := false
				code := "model_operation_unsupported"
				switch scenario {
				case "no media capability":
					server.adapterRegistry.Register(ProviderOpenAICompatible, OpenAICompatibleAdapter{}, AdapterCapabilityChat)
				case "no media implementation":
					server.adapterRegistry.Register(ProviderOpenAICompatible, MockAdapter{}, AdapterCapabilityMedia)
				case "public endpoint mismatch":
					model["metadata"] = map[string]string{"endpoints": "images/generations"}
					inventorySupported = true
				case "upstream endpoint mismatch":
					store.AddProviderModel(ProviderModel{ProviderID: route.ProviderID, UpstreamModel: route.ProviderModel, Modality: "video", Status: StatusActive, Metadata: map[string]string{"endpoints": "images/generations"}})
					code = "model_operation_mismatch"
				case "upstream modality mismatch":
					store.AddProviderModel(ProviderModel{ProviderID: route.ProviderID, UpstreamModel: route.ProviderModel, Modality: "chat", Status: StatusActive})
					inventorySupported = true
					code = "model_operation_mismatch"
				}
				assertVideoInventorySupport(t, server, inventorySupported)
				response := publishAudioFixture(t, server, route, model, publication)
				if response.Code != http.StatusBadRequest || !strings.Contains(response.Body, `"code":"`+code+`"`) || len(store.ListRoutes()) != 0 || *calls != 0 {
					t.Fatalf("invalid video route accepted: %d %s", response.Code, response.Body)
				}
				if publication == "initial route" && len(store.ListModels()) != 0 {
					t.Fatal("failed initial publication left a model behind")
				}
			})
		}
	}
}

func TestVideoPublicationPreservesCustomAndDisabledRoutes(t *testing.T) {
	server, store, route, model, _ := newVideoPublicationFixture(t, ProviderOpenAICompatible)
	store.AddProviderModel(ProviderModel{ProviderID: route.ProviderID, UpstreamModel: route.ProviderModel, Status: StatusActive})
	delete(model, "metadata")
	assertVideoInventorySupport(t, server, true)
	if result := publishAudioFixture(t, server, route, model, "initial route"); result.Code != http.StatusCreated {
		t.Fatalf("custom video publication failed: %d %s", result.Code, result.Body)
	}
	server.adapterRegistry.Register(ProviderOpenAICompatible, MockAdapter{}, AdapterCapabilityChat)
	route.ID = "disabled-video"
	route.ModelName = "disabled-video"
	route.Status = StatusDisabled
	if err := server.validateRetrievalRoute(route, &Model{Name: route.ModelName, Modality: "video"}, store.ListProviders()[0]); err != nil {
		t.Fatalf("disabled route was rejected: %v", err)
	}
	if server.providerRetrievalSupport(store.ListProviders()[0], "ocr") {
		t.Fatal("OCR support was accidentally enabled")
	}
}

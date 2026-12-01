package server

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestModelAccessViewsFollowConfiguredOperations(t *testing.T) {
	store := newTestMemoryStore(t)
	provider := store.AddProvider(Provider{ID: "access-provider", Name: "Access fixture", Type: ProviderOpenAICompatible, BaseURL: "http://127.0.0.1:1/v1", APIKey: "synthetic-private-secret", Status: StatusActive})
	cases := []struct {
		modality, endpoints string
		want                []string
	}{
		{"chat", "chat/completions", []string{"chat/completions"}},
		{"embedding", "embeddings", []string{"embeddings"}},
		{"rerank", "rerank", []string{"rerank"}},
		{"image", "images/generations,images/edits", []string{"images/edits", "images/generations"}},
		{"audio", "audio/transcriptions", []string{"audio/transcriptions"}},
		{"video", "videos/generations", []string{"videos/generations"}},
		{"ocr", "ocr", []string{}},
		{"decision", "systemone", []string{}},
	}
	models := []Model{}
	for _, tc := range cases {
		model := store.AddModel(Model{ID: "access-" + tc.modality, Name: "access-" + tc.modality, Modality: tc.modality, Status: StatusActive, Metadata: map[string]string{"endpoints": tc.endpoints}})
		if _, err := store.CreateRoute(ModelRoute{ModelName: model.Name, ProviderID: provider.ID, ProviderModel: model.Name, Status: StatusActive, Weight: 100}); err != nil {
			t.Fatal(err)
		}
		models = append(models, model)
	}
	server := newManagedTestServer(t, store)
	views := server.modelAccessViews(models)
	for i, tc := range cases {
		if !reflect.DeepEqual(views[i].Operations, tc.want) {
			t.Errorf("%s: got %v, want %v", tc.modality, views[i].Operations, tc.want)
		}
	}
	encoded, err := json.Marshal(views)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "synthetic-private-secret") || strings.Contains(string(encoded), "provider_id") {
		t.Fatalf("Operation projection exposed provider internals: %s", encoded)
	}
	disabled := models[0]
	disabled.Status = StatusDisabled
	unsupported := models[1]
	unsupported.Metadata = map[string]string{"call_support": "unsupported"}
	for _, view := range server.modelAccessViews([]Model{disabled, unsupported, {Name: "unrouted", Modality: "chat", Status: StatusActive}}) {
		if len(view.Operations) != 0 {
			t.Fatalf("Unavailable model exposed operations: %v", view.Operations)
		}
	}
}

func TestAccessEndpointDeclarationsIntersectAndNormalize(t *testing.T) {
	for _, tc := range []struct {
		protocol, public, upstream string
		want                       bool
	}{
		{"audio/speech", "audio/speech", "audio/transcriptions", false},
		{"audio/transcriptions", "audio/transcriptions", "", true},
		{"anthropic", "messages", "anthropic", true},
		{"gemini", "generateContent", "gemini", true},
		{"embeddings", " embeddings ", "embeddings", true},
	} {
		if got := accessEndpointDeclared(tc.protocol, tc.public, tc.upstream); got != tc.want {
			t.Errorf("%+v: got %v", tc, got)
		}
	}
}

func TestModelAccessSystemOneAndUnknownPricing(t *testing.T) {
	server, store := newSystemOneTestServer(t, nil)
	models := store.ListModels()
	var model Model
	for _, candidate := range models {
		if candidate.Name == "jev-test" {
			model = candidate
		}
	}
	model.pricingUnavailable = true
	views := server.modelAccessViews([]Model{model})
	if !reflect.DeepEqual(views[0].Operations, []string{"systemone"}) {
		t.Fatalf("Unexpected decision operations: %v", views[0].Operations)
	}
	encoded, err := json.Marshal(views[0])
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "input_price_usd_per_1m") || !strings.Contains(string(encoded), `"pricing_available":false`) {
		t.Fatalf("Unknown pricing was not preserved: %s", encoded)
	}
}

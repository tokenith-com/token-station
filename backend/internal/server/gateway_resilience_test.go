package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestGatewayBackoffAndRecovery(t *testing.T) {
	var calls, backup atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.Header().Set("Retry-After", "600")
			w.WriteHeader(503)
			return
		}
		_, _ = io.WriteString(w, `{"id":"primary","choices":[{"message":{"role":"assistant","content":"ok"}}]}`)
	}))
	defer primary.Close()
	secondary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		backup.Add(1)
		_, _ = io.WriteString(w, `{"id":"backup","choices":[{"message":{"role":"assistant","content":"ok"}}]}`)
	}))
	defer secondary.Close()
	server, store, key := classificationGateway(t, primary.URL, secondary.URL)
	store.failureThreshold = 1
	store.cooldownDuration = time.Second
	store.cooldownMax = time.Minute
	send := func() {
		t.Helper()
		resp := doReasoningJSON(t, server.Handler(), "/v1/chat/completions", map[string]any{"model": "classified-model", "messages": []map[string]string{{"role": "user", "content": "Hello"}}}, key)
		if resp.Code != 200 {
			t.Fatalf("gateway %d: %s", resp.Code, resp.Body)
		}
	}
	send()
	send()
	if calls.Load() != 1 || backup.Load() != 2 {
		t.Fatalf("failover: primary %d, backup %d", calls.Load(), backup.Load())
	}
	const resourceID = "rsrc_classified_0"
	var resource ProviderResource
	if err := store.db.First(&resource, "id = ?", resourceID).Error; err != nil {
		t.Fatal(err)
	}
	if resource.Healthy || resource.CooldownUntil == nil || resource.CooldownUntil.Sub(resource.UpdatedAt) != time.Minute {
		t.Fatalf("expected capped cooldown, got %v", resource.CooldownUntil)
	}
	expireCooldown(t, store, resourceID)
	send()
	if calls.Load() != 2 || backup.Load() != 2 || resourceFailureCount(t, store, resourceID) != 0 {
		t.Fatalf("recovery: primary %d, backup %d", calls.Load(), backup.Load())
	}
	if parseRetryAfter("9223372036854775807") != 0 {
		t.Fatal("overflowing hint must not wrap")
	}
	ctx := withProviderBackoff(context.Background(), newProviderHTTPError(429, http.Header{"Retry-After": {"45"}}, nil))
	if store.failureCooldown(ctx, 1) != time.Second {
		t.Fatal("429 should not inherit a 503 delay")
	}
}

func TestBridgeToolArgumentValidation(t *testing.T) {
	call := func(value any) map[string]any {
		return map[string]any{"id": "fixture", "function": map[string]any{"name": "inspect", "arguments": value}}
	}
	for _, bad := range []any{`null`, `[]`, `{"value":1} {}`, `{"private-fixture":`, "{} trailing", nil, 123} {
		_, err := openAIToolCallsToAnthropic([]any{call(bad)})
		if err == nil || AsHTTPError(err).Code != "provider_invalid_response" || shouldFailoverRoutedError(err, false) || strings.Contains(err.Error(), "private-fixture") {
			t.Fatalf("unsafe conversion: %v", err)
		}
	}
	result, err := openAIToolCallsToAnthropic([]any{call(`{"id":9007199254740993}`), call("")})
	if err != nil || result[0].(map[string]any)["input"].(map[string]any)["id"] != json.Number("9007199254740993") {
		t.Fatalf("valid arguments: %+v %v", result, err)
	}
	var out strings.Builder
	converter := newOpenAIAnthropicStreamConverter(&out, "model", 10, Provider{})
	for i, args := range []string{`{}`, `[]`} {
		item := &openAIStreamToolCall{ID: "fixture", Name: "inspect", Index: i}
		item.Arguments.WriteString(args)
		converter.tools[i] = item
	}
	if err := converter.Finalize(Usage{}); err == nil || strings.Contains(out.String(), "tool_use") || strings.Contains(out.String(), "partial_json") {
		t.Fatalf("invalid batch exposed a tool: %s, %v", out.String(), err)
	}
}

func TestBridgeWebSearchEligibility(t *testing.T) {
	server := newManagedTestServer(t, newTestMemoryStore(t))
	native := RouteSelection{Provider: Provider{ID: "native", Type: ProviderAnthropic}}
	disabled := RouteSelection{Provider: Provider{ID: "opted-out", Type: ProviderAnthropic, Options: map[string]string{"anthropic_web_search": "false"}}}
	req := anthropicMessagesRequest{Raw: map[string]any{"tools": []any{map[string]any{"type": "web_search_20260209", "name": "web_search"}}}}
	got, err := server.compatibleAnthropicRoutes(RoutedCall{Routes: []RouteSelection{disabled, native}}, req)
	if err != nil || len(got.Routes) != 1 || got.Routes[0].Provider.ID != "native" {
		t.Fatalf("unexpected search candidates %+v %v", got.Routes, err)
	}
	if err := server.validateAnthropicRouteCompatibility(CallContext{}, disabled, req); err == nil || AsHTTPError(err).Code != "unsupported_tool" || !strings.Contains(err.Error(), "web_search") {
		t.Fatalf("missing capability diagnosis: %v", err)
	}
	req.Raw["tools"] = []any{map[string]any{"type": "custom", "name": "web_search"}}
	if err := server.validateAnthropicRouteCompatibility(CallContext{}, disabled, req); err != nil {
		t.Fatalf("custom tool incorrectly blocked: %v", err)
	}
}

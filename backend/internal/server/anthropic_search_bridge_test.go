package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestToolReferenceIsResultDataOnly(t *testing.T) {
	ref := map[string]any{"type": "tool_reference", "tool_name": "mcp__files__read"}
	message := map[string]any{"role": "user", "content": []any{map[string]any{
		"type": "tool_result", "tool_use_id": "call_search", "content": []any{ref},
	}}}
	chat, err := anthropicMessageToOpenAI(message, Provider{})
	if err != nil || len(chat) != 1 || chat[0].Role != "tool" || chat[0].ToolCallID != "call_search" || chat[0].ToolCalls != nil || chat[0].Content != `{"tool_name":"mcp__files__read","type":"tool_reference"}` {
		t.Fatalf("unexpected Chat tool result: %+v %v", chat, err)
	}
	items, err := anthropicMessageToCodex(message, map[string]string{"mcp__files__read": "read_short"})
	if err != nil || len(items) != 1 {
		t.Fatalf("unexpected Codex result: %v %v", items, err)
	}
	item := items[0].(map[string]any)
	if item["type"] != "function_call_output" || item["call_id"] != "call_search" || item["output"] != `{"tool_name":"read_short","type":"tool_reference"}` || ref["type"] != "tool_reference" || ref["tool_name"] != "mcp__files__read" {
		t.Fatalf("incorrect mapping or native input mutation: %v %v", item, ref)
	}
	for _, bad := range []map[string]any{
		{"type": "tool_reference", "tool_name": "private-fixture\nread"},
		{"type": "tool_reference", "tool_name": "read", "extra": "private-fixture"},
		{"type": "tool_reference", "tool_name": 1},
	} {
		_, err := anthropicToolResultContent([]any{bad})
		if err == nil || AsHTTPError(err).Code != "unsupported_tool_result" || strings.Contains(err.Error(), "private-fixture") {
			t.Fatalf("unsafe tool reference: %v", err)
		}
	}
}

func TestSearchBridgeRequiresExplicitCapability(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var wire map[string]any
		decodeFixtureRequest(t, r.Body, &wire)
		opts, ok := wire["web_search_options"].(map[string]any)
		if !ok || len(opts) != 0 || wire["tools"] != nil || wire["tool_choice"] != nil || wire["model"] != "upstream-model" {
			t.Error("search was dropped or sent as a client tool")
		}
		if wire["stream"] == true {
			writeFixture(t, w, `data: {"choices":[{"delta":{"content":"found"},"finish_reason":"stop"}]}`+"\n\ndata: [DONE]\n\n")
			return
		}
		writeFixture(t, w, `{"choices":[{"message":{"content":"found"},"finish_reason":"stop"}]}`)
	}))
	defer upstream.Close()
	handler, _, key := newAnthropicGatewayWithOptions(t, upstream.URL, ProviderOpenAICompatible, map[string]string{"anthropic_web_search": "web_search_options"})
	tool := map[string]any{"type": "web_search_20250305", "name": "web_search"}
	payload := map[string]any{"model": "claude-tokenhub-test", "max_tokens": 64, "tools": []any{tool}, "tool_choice": map[string]any{"type": "auto"}, "messages": []any{map[string]any{"role": "user", "content": "Search"}}}
	for _, stream := range []bool{true, false} {
		payload["stream"] = stream
		resp := doAnthropicRequest(t, handler, "/v1/messages", payload, "Bearer "+key, "")
		if resp.Code != 200 || !strings.Contains(resp.Body.String(), "found") {
			t.Fatalf("search response: %d %s", resp.Code, resp.Body)
		}
	}
	for _, change := range []map[string]any{
		{"tools": []any{map[string]any{"type": "web_search_20250305", "name": "web_search", "allowed_domains": []any{"example.test"}}}},
		{"tools": []any{map[string]any{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}}},
		{"tools": []any{tool, map[string]any{"name": "read", "input_schema": map[string]any{}}}},
		{"tool_choice": map[string]any{"type": "none"}},
	} {
		req := cloneAnyMap(payload)
		for k, v := range change {
			req[k] = v
		}
		resp := doAnthropicRequest(t, handler, "/v1/messages", req, "Bearer "+key, "")
		if resp.Code != 400 || !strings.Contains(resp.Body.String(), "unsupported_tool") || calls.Load() != 2 {
			t.Fatalf("unsupported constraints reached provider: %d, calls=%d", resp.Code, calls.Load())
		}
	}
}

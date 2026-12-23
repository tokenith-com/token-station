package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestMessagesFunctionToolBridge(t *testing.T) {
	schema := map[string]any{"type": "object", "properties": map[string]any{"query": map[string]any{"type": "string"}}, "required": []any{"query"}}
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var req struct {
			Stream     bool  `json:"stream"`
			Tools      []any `json:"tools"`
			ToolChoice any   `json:"tool_choice"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			return
		}
		want := []any{map[string]any{"type": "function", "function": map[string]any{"name": "lookup", "description": "Find a record", "parameters": schema, "strict": true}}}
		choice := map[string]any{"type": "function", "function": map[string]any{"name": "lookup"}}
		if !reflect.DeepEqual(req.Tools, want) || !reflect.DeepEqual(req.ToolChoice, choice) {
			t.Errorf("unexpected tool or choice: %+v %+v", req.Tools, req.ToolChoice)
		}
		if req.Stream {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, `data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}`+"\n\ndata: [DONE]\n\n")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"chatcmpl_fixture","choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}`)
	}))
	defer upstream.Close()
	handler, store, key := newAnthropicGateway(t, upstream.URL, ProviderOpenAICompatible)
	for _, stream := range []bool{false, true} {
		resp := doAnthropicRequest(t, handler, "/v1/messages", map[string]any{
			"model": "claude-tokenhub-test", "stream": stream, "max_tokens": 64,
			"messages":    []any{map[string]any{"role": "user", "content": "Find the fixture"}},
			"tools":       []any{map[string]any{"type": "function", "name": "lookup", "input_schema": schema, "description": "Find a record", "strict": true}},
			"tool_choice": map[string]any{"type": "tool", "name": "lookup"},
		}, "Bearer "+key, "")
		if resp.Code != 200 || !strings.Contains(resp.Body.String(), `"ok"`) || stream && !strings.Contains(resp.Body.String(), "event: message_stop") {
			t.Fatalf("stream=%t: %d %s", stream, resp.Code, resp.Body)
		}
	}
	if records := store.ListUsageRecords(); calls.Load() != 2 || len(records) != 2 || records[0].TotalTokens != 5 || records[1].TotalTokens != 5 {
		t.Fatalf("expected two calls billed once each, calls=%d usage=%+v", calls.Load(), records)
	}
}

func TestBridgeToolDeclarationCompatibility(t *testing.T) {
	for _, tc := range []struct{ name, raw, code string }{
		{"implicit", `{"name":"lookup","input_schema":{}}`, ""},
		{"custom", `{"type":"custom","name":"lookup","input_schema":{}}`, ""},
		{"function alias", `{"type":"function","name":"lookup","input_schema":{}}`, ""},
		{"nested declaration", `{"type":"function","function":{"name":"lookup","parameters":{}}}`, "invalid_tool"},
		{"conflicting definitions", `{"type":"function","name":"lookup","input_schema":{},"function":{"name":"different"}}`, "invalid_tool"},
		{"conflicting schemas", `{"type":"function","name":"lookup","input_schema":{},"parameters":{}}`, "invalid_tool"},
		{"missing schema", `{"type":"function","name":"lookup"}`, "invalid_tool"},
		{"malformed type", `{"type":3,"name":"lookup","input_schema":{}}`, "invalid_tool"},
		{"native tool", `{"type":"web_search_20260209","name":"web_search"}`, "unsupported_tool"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var tool map[string]any
			if err := json.Unmarshal([]byte(tc.raw), &tool); err != nil {
				t.Fatal(err)
			}
			tools := []any{tool}
			_, chatErr := anthropicToolsToOpenAI(tools)
			_, _, codexErr := anthropicToolsToCodex(tools)
			for bridge, err := range map[string]error{"chat": chatErr, "codex": codexErr} {
				if tc.code == "" && err == nil {
					continue
				}
				if err == nil || AsHTTPError(err).Status != 400 || AsHTTPError(err).Code != tc.code || shouldFailoverRoutedError(err, false) {
					t.Errorf("%s: got %v, want %q", bridge, err, tc.code)
				}
			}
		})
	}
}

func TestBridgeDocumentTextOnly(t *testing.T) {
	for _, tc := range []struct {
		name, source string
		accept       bool
	}{
		{"content string", `{"type":"content","content":"  fixture\n"}`, true},
		{"one text block", `{"type":"content","content":[{"type":"text","text":"  fixture\n"}]}`, true},
		{"UTF-8 text", `{"type":"text","media_type":"text/plain; charset=UTF-8","data":"  fixture\n"}`, true},
		{"other encoding", `{"type":"text","media_type":"text/plain; charset=iso-8859-1","data":"fixture"}`, false},
		{"extra field", `{"type":"content","content":"fixture","extra":true}`, false},
		{"citation", `{"type":"content","content":[{"type":"text","text":"fixture","citations":[]}]}`, false},
		{"multiple blocks", `{"type":"content","content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}`, false},
		{"image", `{"type":"content","content":[{"type":"image","text":"fixture"}]}`, false},
		{"url", `{"type":"url","url":"https://example.test/document"}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var source map[string]any
			if err := json.Unmarshal([]byte(tc.source), &source); err != nil {
				t.Fatal(err)
			}
			input := []any{map[string]any{"type": "document", "source": source}}
			before, _ := json.Marshal(input)
			for _, convert := range []func(any) (any, error){anthropicToolResultContent, anthropicToolResultToCodex} {
				result, err := convert(input)
				if tc.accept {
					if err != nil || result != "  fixture\n" {
						t.Errorf("text not preserved: %v %v", result, err)
					}
				} else if err == nil || AsHTTPError(err).Code != "unsupported_tool_result" || strings.Contains(err.Error(), "fixture") {
					t.Errorf("unsafe conversion: %v %v", result, err)
				}
			}
			after, _ := json.Marshal(input)
			if string(before) != string(after) {
				t.Fatal("bridge changed the native request")
			}
		})
	}
}

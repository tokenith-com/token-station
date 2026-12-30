package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/iotest"
)

func requireInvalidGeneration(t *testing.T, err error) {
	t.Helper()
	if err == nil || AsHTTPError(err).Code != "provider_invalid_response" || AsHTTPError(err).Status != 502 || shouldFailoverRoutedError(err, false) || strings.Contains(err.Error(), "private-fixture") {
		t.Fatalf("expected a redacted non-replayable generation failure, got %v", err)
	}
}

func TestInvalidGenerationJSON(t *testing.T) {
	for _, fixture := range []string{"", "null", `[]`, `{"private-fixture":`, `{"id":"private-fixture"} {}`, `{} trailing`} {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeFixture(t, w, fixture)
		}))
		p := Provider{BaseURL: upstream.URL, APIKey: "private-fixture"}
		for _, a := range []ProviderAdapter{OpenAICompatibleAdapter{Client: upstream.Client()}, AnthropicAdapter{Client: upstream.Client()}, GeminiAdapter{Client: upstream.Client()}} {
			_, _, err := a.Chat(t.Context(), p, "model", simpleChatRequest())
			requireInvalidGeneration(t, err)
			_, _, err = a.Responses(t.Context(), p, "model", ResponsesRequest{Model: "model", Input: "hi"})
			requireInvalidGeneration(t, err)
		}
		upstream.Close()
	}
	var body map[string]any
	for _, prefix := range []string{"", `{}`} {
		reader := io.MultiReader(strings.NewReader(prefix), iotest.ErrReader(fmt.Errorf("private-fixture: %w", context.Canceled)))
		err := decodeProviderGeneration(reader, &body, true)
		if !errors.Is(err, context.Canceled) || shouldFailoverRoutedError(err, false) || strings.Contains(err.Error(), "private-fixture") {
			t.Fatalf("lost cancellation: %v", err)
		}
	}
}

func TestInvalidNativeMessageUsage(t *testing.T) {
	s := newManagedTestServer(t, newTestMemoryStore(t))
	const envelope = `"type":"message","id":"msg","role":"assistant","model":"test",`
	const valid = `{"input_tokens":7,"output_tokens":2,"cache_read_input_tokens":3,"cache_creation_input_tokens":1}`
	for _, tc := range []struct {
		name, body string
		wantUsage  bool
	}{
		{"missing envelope", `{"usage":` + valid + `}`, true},
		{"missing content", `{` + envelope + `"usage":` + valid + `}`, true},
		{"bad tool", `{` + envelope + `"content":[{"type":"tool_use","id":"t","name":"read","input":"private-fixture"}],"usage":` + valid + `}`, true},
		{"missing usage", `{` + envelope + `"content":[{"type":"text","text":"private-fixture"}]}`, false},
		{"null usage", `{` + envelope + `"content":[],"usage":null}`, false},
		{"negative", `{` + envelope + `"content":[],"usage":{"input_tokens":-2,"output_tokens":4}}`, false},
		{"fractional", `{` + envelope + `"content":[],"usage":{"input_tokens":1.2,"output_tokens":4}}`, false},
		{"overflow", `{` + envelope + `"content":[],"usage":{"input_tokens":9223372036854775807,"output_tokens":1}}`, false},
		{"inconsistent cache", `{` + envelope + `"content":[],"usage":{"input_tokens":4,"output_tokens":1,"cache_creation_input_tokens":2,"cache_creation":{"ephemeral_5m_input_tokens":3}}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { writeFixture(t, w, tc.body) }))
			defer upstream.Close()
			route := RouteSelection{Provider: Provider{Type: ProviderAnthropic, BaseURL: upstream.URL}, ProviderModel: "test"}
			result, usage, err := s.executeNativeAnthropicMessages(t.Context(), route, anthropicMessagesRequest{Raw: map[string]any{}}, nil)
			requireInvalidGeneration(t, err)
			if result != nil || usage.MeteringInvalid == tc.wantUsage || tc.wantUsage && (usage.PromptTokens != 11 || usage.CachedInputTokens != 3 || usage.CacheWriteInputTokens != 1 || usage.TotalTokens != 13) || !tc.wantUsage && meteredTokens(usage) != 0 {
				t.Fatalf("unexpected error evidence: %+v", usage)
			}
		})
	}
}

func TestInvalidBridgeFailureAccounting(t *testing.T) {
	const badFrame = "data: {private-fixture}\n\n"
	const usage = `"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}`
	const invalidArgs = `"tool_calls":[{"index":0,"id":"t","function":{"name":"read","arguments":"{private-fixture"}}]`
	const badTool = `"choices":[{"delta":{` + invalidArgs + `},"finish_reason":"tool_calls"}]`
	for _, tc := range []struct {
		name, body       string
		status           int
		tokens           int64
		backup, buffered bool
	}{
		{"before output", badFrame, 200, 0, true, false},
		{"after output", `data: {"choices":[{"delta":{"content":"partial"}}]}` + "\n\n" + badFrame, 200, 0, false, false},
		{"metered before output", `data: {"choices":[],` + usage + `}` + "\n\n" + badFrame, 502, 10, false, false},
		{"same frame", `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":[]}}]}}],` + usage + `}` + "\n\n", 502, 10, false, false},
		{"invalid final arguments", `data: {` + badTool + `,` + usage + `}` + "\n\ndata: [DONE]\n\n", 502, 10, false, false},
		{"no estimated charge", `data: {` + badTool + `}` + "\n\ndata: [DONE]\n\n", 502, 0, false, false},
		{"non-streaming", `{"choices":[{"message":{` + invalidArgs + `}}],` + usage + `}`, 502, 10, false, true},
		{"trailing data", `{"id":"private-fixture"} {}`, 502, 0, false, true},
		{"invalid first snapshot", `data: {"choices":[],"usage":{"prompt_tokens":-3,"completion_tokens":8}}` + "\n\n", 502, 0, false, false},
		{"overflow after valid snapshot", `data: {"choices":[],` + usage + `}` + "\n\n" + `data: {"choices":[],"usage":{"prompt_tokens":9223372036854775807,"completion_tokens":8}}` + "\n\n", 502, 10, false, false},
		{"fractional with malformed arguments", `{"choices":[{"message":{` + invalidArgs + `}}],"usage":{"prompt_tokens":7.1,"completion_tokens":2}}`, 502, 0, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls, backups atomic.Int32
			first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				writeFixture(t, w, tc.body)
			}))
			defer first.Close()
			second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				backups.Add(1)
				writeChatStreamChunk(w, "recovered")
			}))
			defer second.Close()
			s, key := newStreamFailoverGateway(t, first.URL, second.URL)
			resp := postStream(t, s.Handler(), "/v1/messages", map[string]any{
				"model": "stream-failover-model", "max_tokens": 64, "stream": !tc.buffered,
				"messages": []any{map[string]any{"role": "user", "content": "hi"}},
			}, key)
			body := resp.Body.String()
			if calls.Load() != 1 || backups.Load() != int32(0) && !tc.backup || tc.backup && backups.Load() != 1 || resp.Code != tc.status || strings.Contains(body, "private-fixture") || strings.Contains(body, "partial_json") || strings.Contains(body, "recovered") != tc.backup || strings.Contains(body, "provider_invalid_response") == tc.backup {
				t.Fatalf("unexpected response or replay: %d %s primary=%d backup=%d", resp.Code, body, calls.Load(), backups.Load())
			}
			var attempts []RouteAttemptLog
			if err := s.store.(*GormStore).db.Order("attempt_index").Find(&attempts).Error; err != nil {
				t.Fatal(err)
			}
			if len(attempts) != 1+int(backups.Load()) || attempts[0].ErrorCode != "provider_invalid_response" || attempts[0].TotalTokens != tc.tokens || strings.Contains(attempts[0].ErrorMessage, "private-fixture") {
				t.Fatalf("unexpected failed attempt count or evidence: %+v", attempts)
			}
		})
	}
}

func TestCodexRejectsUnsafeArgumentSnapshots(t *testing.T) {
	for _, value := range []any{nil, 42, []any{}, "null", "[]", "{} {}", "{private-fixture"} {
		item := map[string]any{"type": "function_call", "call_id": "call", "name": "read", "arguments": value}
		_, _, _, err := codexFunctionCall(item)
		requireInvalidGeneration(t, err)
		raw, err := json.Marshal(map[string]any{"type": "response.completed", "response": map[string]any{"output": []any{item}, "usage": map[string]int{"input_tokens": 4, "output_tokens": 2}}})
		if err != nil {
			t.Fatal(err)
		}
		var output strings.Builder
		usage, err := consumeCodexCompatibilityStream(strings.NewReader("data: "+string(raw)+"\n\n"), newCodexGeminiStreamSink(&output, "test", nil))
		requireInvalidGeneration(t, err)
		if usage.TotalTokens != 6 || output.Len() != 0 {
			t.Fatalf("lost usage or emitted invalid function: %+v %q", usage, output.String())
		}
	}
}

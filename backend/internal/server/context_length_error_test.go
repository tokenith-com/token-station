package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

const contextLimitResponse = `{"error":{"message":"Maximum context length is 1048576 tokens, input is 1200000 tokens.","type":"invalid_request_error","param":"messages","code":"context_length_exceeded","extra":"not-for-the-client"}}`

func assertContextLimitResponse(t *testing.T, resp *httptest.ResponseRecorder, param any) {
	t.Helper()
	var body struct {
		RequestID string         `json:"request_id"`
		Error     map[string]any `json:"error"`
	}
	if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if resp.Code != http.StatusBadRequest || body.Error["code"] != "context_length_exceeded" || body.Error["type"] != "invalid_request_error" {
		t.Fatalf("unexpected response: %d %s", resp.Code, resp.Body)
	}
	if got, ok := body.Error["param"]; !ok || got != param {
		t.Fatalf("unexpected error parameter: %v", body.Error)
	}
	if body.RequestID == "" || body.RequestID != resp.Header().Get("x-request-id") {
		t.Fatal("missing or inconsistent request ID")
	}
}

func TestContextLengthErrorGateway(t *testing.T) {
	for _, tc := range []struct {
		name   string
		path   string
		stream bool
	}{
		{"responses", "/v1/responses", false},
		{"stream rejected before first event", "/v1/responses", true},
		{"chat completions", "/v1/chat/completions", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, contextLimitResponse)
			}))
			defer upstream.Close()
			server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
			payload := map[string]any{"model": "classified-model", "stream": tc.stream}
			if tc.path == "/v1/chat/completions" {
				payload["messages"] = []map[string]string{{"role": "user", "content": "Hello"}}
			} else {
				payload["input"] = "Hello"
			}
			resp := doReasoningJSON(t, server.Handler(), tc.path, payload, key)
			assertContextLimitResponse(t, resp, "messages")
			if strings.Contains(resp.Body.String(), "not-for-the-client") || !strings.Contains(resp.Body.String(), "1200000") {
				t.Fatalf("expected only the upstream diagnostic message: %s", resp.Body)
			}
			if calls.Load() != 1 || resourceFailureCount(t, store, "rsrc_classified_0") != 0 {
				t.Fatal("context overflow must not retry, fail over or penalize the resource")
			}
			detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
			if err != nil {
				t.Fatal(err)
			}
			log := detail["log"].(RequestLog)
			attempts := detail["attempts"].([]RouteAttemptLog)
			if log.StatusCode != 400 || log.ErrorCode != "provider_invalid_request" || len(attempts) != 1 || attempts[0].ErrorCode != log.ErrorCode || attempts[0].UpstreamStatus != 400 {
				t.Fatal("public code must not replace the internal request and attempt classifications")
			}
			if len(detail["usage"].([]UsageRecord)) != 0 {
				t.Fatal("a rejected request without usage must not be billed")
			}
		})
	}
}

func TestContextLengthErrorOverridesRetryHints(t *testing.T) {
	data := []byte(`{"error":{"code":"context_length_exceeded","type":"invalid_request_error","message":"Input limit reached with reasoning.effort=high and zstd encoding."}}`)
	if isReasoningEffortRejection(newProviderHTTPError(http.StatusBadRequest, nil, data)) {
		t.Error("context overflow must not trigger a retry without reasoning effort")
	}
	if responsesCompressionRejected(http.StatusBadRequest, data) {
		t.Error("context overflow must not trigger an uncompressed retry")
	}
	err := classifyCodexHTTPError(http.StatusBadRequest, nil, data)
	if providerErrorDisposition(err) != ProviderErrorClient || AsHTTPError(err).Status != http.StatusBadRequest {
		t.Error("context overflow must not be treated as an exhausted subscription")
	}
}

func TestContextLengthErrorScope(t *testing.T) {
	for _, tc := range []struct {
		name     string
		path     string
		status   int
		data     string
		wantCode string
	}{
		{"ordinary invalid request", "/v1/responses", 400, `{"error":{"code":"unsupported_value","message":"context_length_exceeded"}}`, "provider_invalid_request"},
		{"message only", "/v1/responses", 400, `{"error":{"message":"Maximum context length exceeded"}}`, "provider_invalid_request"},
		{"malformed JSON", "/v1/responses", 400, `{"error":{"code":"context_length_exceeded"}`, "provider_invalid_request"},
		{"request body too large", "/v1/responses", 413, `{"error":{"code":"request_too_large"}}`, "provider_invalid_request"},
		{"wrong transport status", "/v1/responses", 413, contextLimitResponse, "provider_invalid_request"},
		{"unprocessable content", "/v1/responses", 422, contextLimitResponse, "provider_invalid_request"},
		{"rejected credential", "/v1/responses", 401, contextLimitResponse, "provider_auth_error"},
		{"unrelated endpoint", "/v1/embeddings", 400, contextLimitResponse, "provider_invalid_request"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := newProviderHTTPError(tc.status, nil, []byte(tc.data))
			resp := httptest.NewRecorder()
			writeError(resp, httptest.NewRequest(http.MethodPost, tc.path, nil), err)
			var body struct {
				Error map[string]any `json:"error"`
			}
			if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if resp.Code != AsHTTPError(err).Status || body.Error["code"] != tc.wantCode || body.Error["type"] != tc.wantCode || body.Error["message"] != AsHTTPError(err).Message {
				t.Fatalf("unexpected error remapping: %d %s", resp.Code, resp.Body)
			}
		})
	}
}

func TestContextLengthErrorRedaction(t *testing.T) {
	const raw = `{"error":{"code":"context_length_exceeded","message":"reduce input: test-credential","param":"private-parameter","secret":"unrelated-field"}}`
	upstream := &http.Response{StatusCode: 400, Body: io.NopCloser(strings.NewReader(raw))}
	err := checkProviderResponseForProvider(upstream, Provider{APIKey: "test-credential"})
	resp := httptest.NewRecorder()
	writeError(resp, httptest.NewRequest(http.MethodPost, "/v1/responses", nil), err)
	assertContextLimitResponse(t, resp, nil)
	for _, private := range []string{"credential", "private-parameter", "unrelated-field"} {
		if strings.Contains(resp.Body.String(), private) {
			t.Fatal("private provider fields or credentials escaped redaction")
		}
	}
}

func TestContextLengthErrorCodexSubscription(t *testing.T) {
	for _, path := range []string{"/v1/responses", "/v1/responses/compact"} {
		t.Run(path, func(t *testing.T) {
			server, store, key := newCodexCompatibilityRouteTestServer(t, roundTripperFunc(func(req *http.Request) (*http.Response, error) {
				const diagnostic = `{"error":{"code":"context_length_exceeded","param":"input","message":"Shorten the input. access_codex_bridge account_codex_bridge"}}`
				return &http.Response{
					StatusCode: http.StatusBadRequest, Header: make(http.Header), Request: req,
					Body: io.NopCloser(strings.NewReader(diagnostic)),
				}, nil
			}))
			resp := doReasoningJSON(t, server.Handler(), path, map[string]any{
				"model": codexCompatibilityRouteModel, "input": "Hello",
			}, key)
			assertContextLimitResponse(t, resp, "input")
			var attempt RouteAttemptLog
			if err := store.db.Where("request_id = ?", resp.Header().Get("x-request-id")).First(&attempt).Error; err != nil {
				t.Fatal(err)
			}
			for _, message := range []string{resp.Body.String(), attempt.ErrorMessage} {
				if strings.Contains(message, "codex_bridge") || !strings.Contains(message, "Shorten the input.") {
					t.Fatal("expected a sanitized Codex diagnostic in both response and attempt log")
				}
			}
		})
	}
}

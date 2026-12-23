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

func rejectionDetail(t *testing.T, s *Server, id, role string) map[string]any {
	t.Helper()
	w := httptest.NewRecorder()
	s.serveAdminRequestDetail(w, httptest.NewRequest("GET", "/", nil), AdminUser{Role: role}, id)
	var result struct {
		Detail  map[string]any  `json:"error_detail"`
		Payload json.RawMessage `json:"payload"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Detail == nil {
		t.Fatalf("missing %s diagnosis: status=%d", role, w.Code)
	}
	if role != "admin" && (len(result.Payload) > 0 || strings.Contains(w.Body.String(), "private-fixture")) {
		t.Fatal("restricted request detail exposed a snapshot or provider-controlled text")
	}
	return result.Detail
}

func TestGatewayRejectionSizeChecks(t *testing.T) {
	s, store, key := classificationGateway(t, "http://127.0.0.1:1", "http://127.0.0.1:2")
	s.config.MaxMultimodalRequestBytes = 512
	s.config.MaxJSONRequestBytes = 64
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"input":"`+strings.Repeat("x", 70)+`"}`))
	var req ResponsesRequest
	err := s.decodeJSON(httptest.NewRecorder(), r, &req)
	if !isPayloadTooLarge(err) {
		t.Fatal("missing JSON reader limit")
	}
	read := AsHTTPError(err).Details.(map[string]any)
	if read["size_check"] != "read" || read["upstream_attempted"] != false || read["observed_min_bytes"] != int64(65) || read["forward_bytes"] != nil {
		t.Errorf("unexpected read diagnosis: %v", read)
	}
	for _, tc := range []struct {
		cap, source string
		limit       float64
	}{{"256", "model", 256}, {"1024", "gateway", 512}} {
		if _, err := store.UpdateModel("classified-model", Model{Metadata: map[string]string{"responses_max_request_bytes": tc.cap}}); err != nil {
			t.Fatal(err)
		}
		resp := doReasoningJSON(t, s.Handler(), "/v1/responses", map[string]any{"model": "classified-model", "input": strings.Repeat("private-fixture", 60), "stream": true}, key)
		if resp.Code != 413 || !strings.Contains(resp.Body.String(), `"payload_too_large"`) || strings.Contains(resp.Body.String(), "private-fixture") {
			t.Fatalf("unexpected size rejection: status=%d", resp.Code)
		}
		id := resp.Header().Get("X-Request-Id")
		for _, role := range []string{"admin", "security_admin"} {
			d := rejectionDetail(t, s, id, role)
			size, _ := d["forward_bytes"].(float64)
			if d["size_check"] != "forward" || d["limit_source"] != tc.source || d["before_upstream"] != true || d["limit_bytes"] != tc.limit || size <= tc.limit || d["inline_images"] != false {
				t.Errorf("unexpected %s diagnosis: %v", role, d)
			}
		}
		detail, err := store.GetRequestDetail(id)
		if err != nil || len(detail["attempts"].([]RouteAttemptLog)) != 0 || len(detail["usage"].([]UsageRecord)) != 0 {
			t.Fatal("pre-forward rejection was dispatched or charged")
		}
	}
}

func TestGatewayRejectedEffortAttemptPrivacy(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"error":{"message":"reasoning_effort is unsupported: private-fixture"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"id":"resp_retry","output":[],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}`)
	}))
	defer upstream.Close()
	s, store, key := newReasoningEffortGateway(t, upstream.URL, ProviderOpenAICompatible)
	resp := doReasoningJSON(t, s.Handler(), "/v1/responses", map[string]any{
		"model": "reasoning-model", "input": "fixture", "reasoning": map[string]any{"effort": "high"},
	}, key)
	if resp.Code != http.StatusOK || calls.Load() != 2 {
		t.Fatalf("expected a successful retry, status=%d calls=%d", resp.Code, calls.Load())
	}
	id := resp.Header().Get("X-Request-Id")
	stored, err := store.GetRequestDetail(id)
	if err != nil {
		t.Fatal(err)
	}
	member := AdminUser{ID: "retry-owner", Role: "user", Status: StatusActive}
	if err := store.db.Model(&APIKey{}).Where("id = ?", stored["log"].(RequestLog).APIKeyID).Update("owner_user_id", member.ID).Error; err != nil {
		t.Fatal(err)
	}
	for _, user := range []AdminUser{member, {Role: "security_admin"}, {Role: "admin"}} {
		w := httptest.NewRecorder()
		s.serveAdminRequestDetail(w, httptest.NewRequest(http.MethodGet, "/", nil), user, id)
		var result struct {
			Attempts []RouteAttemptLog `json:"attempts"`
			Usage    []UsageRecord     `json:"usage"`
		}
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Attempts) != 2 || result.Attempts[0].ErrorCode != "reasoning_effort_rejected" || result.Attempts[1].StatusCode != 200 {
			t.Fatalf("%s: missing retry attempts, status=%d", user.Role, w.Code)
		}
		if len(result.Usage) != 1 || result.Usage[0].TotalTokens != 5 {
			t.Fatalf("%s: expected a single five-token usage record", user.Role)
		}
		if strings.Contains(w.Body.String(), "private-fixture") != (user.Role == "admin") {
			t.Errorf("%s: unexpected visibility of rejected parameter value", user.Role)
		}
	}
}

func TestGatewayUpstreamRejectionDetail(t *testing.T) {
	for _, tc := range []struct {
		name                string
		status              int
		body, reason, param string
		stream              bool
	}{
		{"unsupported parameter", 400, `{"error":{"code":"unsupported_parameter","param":"temperature","message":"private-fixture"}}`, "unsupported_parameter", "temperature", false},
		{"unsupported value", 422, `{"error":{"code":"unsupported_value","param":"reasoning.effort","message":"private-fixture"}}`, "unsupported_value", "reasoning.effort", true},
		{"context", 400, `{"error":{"code":"context_length_exceeded","param":"input","message":"private-fixture"}}`, "context_length_exceeded", "input", false},
		{"unknown fields", 400, `{"error":{"code":"private-fixture","param":"tools.private-fixture","message":"private-fixture"}}`, "invalid_request", "", true},
		{"prose only", 400, `private-fixture context_length_exceeded`, "invalid_request", "", false},
		{"provider size", 413, `{"error":{"code":"context_length_exceeded","param":"input","message":"private-fixture"}}`, "request_too_large", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer upstream.Close()
			s, store, key := classificationGateway(t, upstream.URL, upstream.URL)
			path := "/v1/responses"
			payload := map[string]any{"model": "classified-model", "input": "fixture"}
			if tc.stream {
				path = "/v1/chat/completions"
				payload = map[string]any{"model": "classified-model", "stream": true, "messages": []map[string]string{{"role": "user", "content": "fixture"}}}
			}
			resp := doReasoningJSON(t, s.Handler(), path, payload, key)
			if resp.Code != tc.status || calls.Load() != 1 || len(store.ListUsageRecords()) != 0 || resourceFailureCount(t, store, "rsrc_classified_0") != 0 {
				t.Fatalf("status=%d calls=%d or changed billing/health", resp.Code, calls.Load())
			}
			if strings.Contains(resp.Body.String(), `"upstream_param"`) || strings.Contains(resp.Body.String(), `"upstream_code"`) {
				t.Fatal("audit fields leaked into the client envelope")
			}
			for _, role := range []string{"admin", "security_admin"} {
				d := rejectionDetail(t, s, resp.Header().Get("X-Request-Id"), role)
				param, _ := d["upstream_param"].(string)
				if d["stage"] != "upstream_read" || d["upstream_code"] != tc.reason || param != tc.param || d["before_upstream"] != nil || strings.Contains(d["message"].(string), "private-fixture") {
					t.Fatalf("unexpected %s diagnosis: %v", role, d)
				}
				if tc.status == 413 && (d["size_check"] != "upstream" || d["limit_bytes"] != nil) {
					t.Fatal("provider limit confused with local limit")
				}
			}
		})
	}
}

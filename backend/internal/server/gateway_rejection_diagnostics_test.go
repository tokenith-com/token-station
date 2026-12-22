package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestGatewayDenialDiagnostics(t *testing.T) {
	s, store, key := classificationGateway(t, "http://127.0.0.1:1", "http://127.0.0.1:1")
	store.AddModel(Model{Name: "different", Status: StatusActive, Modality: "chat"})
	store.AddModel(Model{Name: "off", Status: StatusDisabled, Modality: "chat"})
	for model, reason := range map[string]string{"missing": "model_missing", "off": "model_disabled", "different": "api_key_model_not_allowed"} {
		resp := doReasoningJSON(t, s.Handler(), "/v1/responses", map[string]any{"model": model, "input": "fixture"}, key)
		if resp.Code != 403 || strings.Contains(resp.Body.String(), reason) || !strings.Contains(resp.Body.String(), `"model_not_allowed"`) {
			t.Fatalf("public response: %d %s", resp.Code, resp.Body)
		}
		for _, role := range []string{"admin", "security_admin"} {
			w := httptest.NewRecorder()
			s.serveAdminRequestDetail(w, httptest.NewRequest("GET", "/", nil), AdminUser{Role: role}, resp.Header().Get("x-request-id"))
			var result struct {
				Detail map[string]any `json:"error_detail"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 || strings.Contains(w.Body.String(), reason) != (role == "admin") || (result.Detail["access_denial_reasons"] != nil) != (role == "admin") {
				t.Fatalf("%s: %s %d %+v %v", model, role, w.Code, result.Detail, err)
			}
		}
	}
}

func TestGatewaySizeDiagnostics(t *testing.T) {
	s := &Server{config: Config{MaxMultimodalRequestBytes: 2048}}
	req := ResponsesRequest{Input: "private-fixture", Model: "sample"}
	size := responsesMarshaledBytes(req)
	for _, limit := range []int{size - 1, size, 0, -1, 10000} {
		routed := RoutedCall{Call: CallContext{Model: Model{Metadata: map[string]string{"responses_max_request_bytes": strconv.Itoa(limit)}}}}
		err := s.applyResponsesImageStore(context.Background(), &routed, &req, nil)
		if limit != size-1 {
			if err != nil {
				t.Fatal(err)
			}
			continue
		}
		if !isPayloadTooLarge(err) {
			t.Fatalf("model ceiling ignored: %v", err)
		}
		data, _ := json.Marshal(AsHTTPError(err).Details)
		if !strings.Contains(string(data), `"forward_bytes":`+strconv.Itoa(size)) || strings.Contains(string(data), "private") {
			t.Fatalf("size details %s", data)
		}
	}
	s.config.MaxMultimodalRequestBytes = 1
	routed := RoutedCall{Call: CallContext{Model: Model{Metadata: map[string]string{"responses_max_request_bytes": "4096"}}}}
	if err := s.applyResponsesImageStore(context.Background(), &routed, &req, nil); !isPayloadTooLarge(err) {
		t.Fatal("model must not raise the global limit")
	}
	r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"input":"private-fixture"}`))
	err := s.decodeJSONLimit(httptest.NewRecorder(), r, &req, 10)
	if !isPayloadTooLarge(err) || AsHTTPError(err).Details.(map[string]any)["observed_min_bytes"] != int64(11) {
		t.Fatalf("unknown actual length: %v", err)
	}
}

func TestBridgeToolResultBlocks(t *testing.T) {
	for _, convert := range []func(any) (any, error){anthropicToolResultContent, anthropicToolResultToCodex} {
		for _, block := range []map[string]any{{"type": "input_text", "text": "Hello"}, {"type": "output_text", "text": "Hello"}, {"type": "document", "source": map[string]any{"type": "text", "media_type": "text/plain", "data": "Hello"}}} {
			got, err := convert([]any{block})
			if err != nil || got != "Hello" || block["type"] == "text" {
				t.Fatalf("conversion mutated or lost data: %v %v", got, err)
			}
		}
		for _, bad := range []map[string]any{{"type": "document", "title": "private-fixture", "source": map[string]any{"type": "text", "media_type": "text/plain", "data": "text"}}, {"type": "tool_reference"}, {"type": "private-fixture"}, {"type": "input_text", "text": "Hello", "extra": 1}} {
			_, err := convert([]any{map[string]any{"type": "text", "text": "start"}, bad})
			if err == nil || AsHTTPError(err).Code != "unsupported_tool_result" || strings.Contains(err.Error(), "private-fixture") || !strings.Contains(err.Error(), "block 1") {
				t.Fatalf("unsafe tool rejection: %v", err)
			}
		}
	}
}

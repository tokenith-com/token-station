package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestContextDiagnosticsGateway(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		_, _ = io.WriteString(w, contextLimitResponse)
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	payload := map[string]any{"model": "classified-model", "max_output_tokens": 128000, "input": []map[string]string{{"type": "function_call_output", "call_id": "fixture", "output": "private-fixture"}}}
	for i := range 6 {
		resp := doReasoningJSON(t, server.Handler(), "/v1/responses", payload, key)
		if resp.Code != 400 || strings.Contains(resp.Body.String(), "context_budget") {
			t.Fatalf("unexpected public response %s", resp.Body)
		}
		detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
		if err != nil {
			t.Fatal(err)
		}
		var body struct {
			Budget map[string]any `json:"context_budget"`
		}
		text := detail["payload"].(RequestPayloadLog).ResponseBody
		if err := json.Unmarshal([]byte(text), &body); err != nil || body.Budget["tool_results"] != float64(1) || body.Budget["requested_output_tokens"] != float64(128000) || body.Budget["estimated_input_tokens"] == nil || strings.Contains(text, "private-fixture") {
			t.Fatalf("budget not recorded safely: %s %v", text, err)
		}
		if got := len(store.ListAlerts()); (i < 4 && got != 0) || (i >= 4 && got != 1) {
			t.Fatalf("after %d requests: %d alerts", i+1, got)
		}
	}
}

func TestContextDiagnosticsStreamingChat(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, contextLimitResponse)
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	payload := map[string]any{
		"model": "classified-model", "stream": true, "max_tokens": 80,
		"messages": []map[string]string{{"role": "user", "content": "private-fixture"}},
	}
	for i := range 6 {
		resp := doReasoningJSON(t, server.Handler(), "/v1/chat/completions", payload, key)
		if resp.Code != http.StatusBadRequest || !strings.Contains(resp.Body.String(), contextLengthExceeded) || strings.Contains(resp.Body.String(), "context_budget") {
			t.Fatalf("unexpected client response: %d %s", resp.Code, resp.Body)
		}
		detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
		if err != nil {
			t.Fatal(err)
		}
		var audit struct {
			Stream bool           `json:"stream"`
			Status int            `json:"status_code"`
			Budget map[string]any `json:"context_budget"`
		}
		text := detail["payload"].(RequestPayloadLog).ResponseBody
		if err := json.Unmarshal([]byte(text), &audit); err != nil || !audit.Stream || audit.Status != resp.Code || audit.Budget["requested_output_tokens"] != float64(80) || audit.Budget["input_items"] != float64(1) || audit.Budget["estimated_input_tokens"] == nil || strings.Contains(text, "private-fixture") {
			t.Fatalf("missing or unsafe stream diagnostics: %s (%v)", text, err)
		}
		alerts := store.ListAlerts()
		if i < 4 && len(alerts) != 0 || i >= 4 && (len(alerts) != 1 || alerts[0].Code != contextBurstCode) {
			t.Fatalf("unexpected alert count after %d requests: %d", i+1, len(alerts))
		}
	}
}

func TestContextDiagnosticsWindow(t *testing.T) {
	store := newTestMemoryStore(t)
	now := time.Now().UTC()
	record := func(id, key, model string, at time.Time) {
		t.Helper()
		if err := store.RecordContextOverflow(id, key, model, at); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 4 {
		record(fmt.Sprint(i), "k", "m", now)
	}
	record("0", "k", "m", now)
	record("other", "k2", "m", now)
	record("other-model", "k", "m2", now)
	if len(store.ListAlerts()) != 0 {
		t.Fatal("unexpected cross-scope or duplicate alert")
	}
	record("later", "k", "m", now.Add(time.Minute))
	if len(store.ListAlerts()) != 0 {
		t.Fatal("old failures must expire")
	}
	for j := range 2 {
		for i := range 6 {
			record(fmt.Sprintf("new-%d-%d", j, i), "k", "m", now.Add(time.Duration(1+j*6)*time.Minute))
		}
	}
	if len(store.ListAlerts()) != 2 {
		t.Fatalf("cooldown failed: %+v", store.ListAlerts())
	}
}

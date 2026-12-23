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

const retryRegressionTerminal = `data: {"type":"response.completed","response":{"id":"resp_retry_regression","status":"completed","output":[],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}}` + "\n\n"

func TestResponsesMCPFailureEventDoesNotAbortModelResponse(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w,
			`event: response.mcp_call.failed`+"\n"+
				`data: {"type":"response.mcp_call.failed","sequence_number":1,"item_id":"call_1","output_index":0}`+"\n\n"+
				`data: {"type":"response.output_text.delta","delta":"continued text"}`+"\n\n"+
				retryRegressionTerminal,
		)
	}))
	defer upstream.Close()

	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	response := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "fixture", "stream": true,
	}, key)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "continued text") || !strings.Contains(response.Body.String(), "response.completed") {
		t.Fatalf("MCP tool failure aborted Responses output: status=%d body=%q", response.Code, response.Body.String())
	}
	if records := store.ListUsageRecords(); len(records) != 1 || records[0].TotalTokens != 5 {
		t.Fatalf("MCP continuation usage was not retained exactly once: %+v", records)
	}
}

func TestResponsesMCPFailureEventStillDetectsNestedProviderError(t *testing.T) {
	payload := map[string]any{"type": "response.mcp_call.failed", "error": map[string]any{"message": "provider failure"}}
	if !responsesStreamEventIsError("response.mcp_call.failed", payload) {
		t.Fatal("MCP event with a provider error was incorrectly treated as recoverable")
	}
	if responsesStreamEventIsError("response.mcp_call.failed", map[string]any{"type": "response.mcp_call.failed"}) {
		t.Fatal("MCP tool failure incorrectly aborted the stream")
	}
}

func TestResponsesMalformedOrOversizedFirstEventIsNotReplayed(t *testing.T) {
	for _, test := range []struct {
		name  string
		first string
	}{
		{name: "malformed", first: "data: {not-json}\n\n"},
		{name: "oversized", first: "data: " + strings.Repeat("x", maxSSEEventBytes+1) + "\n\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			var primary, backup atomic.Int32
			first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				primary.Add(1)
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, test.first)
			}))
			defer first.Close()
			second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				backup.Add(1)
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, retryRegressionTerminal)
			}))
			defer second.Close()

			server, store, key := classificationGateway(t, first.URL, second.URL)
			response := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
				"model": "classified-model", "input": "fixture", "stream": true,
			}, key)
			if primary.Load() != 1 || backup.Load() != 0 || response.Code != http.StatusBadGateway {
				t.Fatalf("unsafe first-event replay: primary=%d backup=%d status=%d body=%s", primary.Load(), backup.Load(), response.Code, response.Body)
			}
			detail, err := store.GetRequestDetail(response.Header().Get("X-Request-Id"))
			if err != nil {
				t.Fatal(err)
			}
			attempts := detail["attempts"].([]RouteAttemptLog)
			if len(attempts) != 1 || len(store.ListUsageRecords()) != 0 {
				t.Fatalf("invalid first event was retried or billed unexpectedly: attempts=%+v usage=%+v", attempts, store.ListUsageRecords())
			}
		})
	}
}

func addCodexRetryRegressionBackup(t *testing.T, store *GormStore) {
	t.Helper()
	provider := store.AddProvider(Provider{
		ID: "prv_codex_retry_backup", Name: "Codex Retry Backup", Type: ProviderOpenAICodex,
		Status: StatusActive, Healthy: true,
	})
	resource, err := store.AddProviderResource(ProviderResource{
		ID: "rsrc_codex_retry_backup", ProviderID: provider.ID, Name: "Codex Retry Backup Resource",
		ResourceType: ProviderResourceOpenAISubscription, Status: StatusActive, Healthy: true,
		Options:     codexCapabilityOptionsForTest(codexCompatibilityRouteModel),
		Credentials: &ProviderResourceCredentials{AccessToken: "backup-token", AccountID: "backup-account"},
	})
	if err != nil {
		t.Fatal(err)
	}
	store.AddRoute(ModelRoute{
		ID: "route_codex_retry_backup", ModelName: codexCompatibilityRouteModel, ProviderID: provider.ID,
		ProviderResourceID: resource.ID, ProviderModel: codexCompatibilityRouteModel,
		Priority: 2, Weight: 100, Status: StatusActive, Strategy: RouteStrategyPriorityOnly,
	})
}

func TestCodexResponsesWithHeadersDoesNotReplayAfterUsage(t *testing.T) {
	var calls atomic.Int32
	server, store, key := newCodexCompatibilityRouteTestServer(t, roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		calls.Add(1)
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(`data: {"type":"response.in_progress","response":{"usage":{"input_tokens":7,"output_tokens":2,"total_tokens":9}}}` + "\n\n")),
			Request:    req,
		}, nil
	}))
	addCodexRetryRegressionBackup(t, store)

	response := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": codexCompatibilityRouteModel, "input": "fixture", "stream": false,
	}, key)
	if calls.Load() != 1 || response.Code != http.StatusBadGateway {
		t.Fatalf("nonstream Codex replayed after usage: calls=%d status=%d body=%s", calls.Load(), response.Code, response.Body)
	}
	if records := store.ListUsageRecords(); len(records) != 1 || records[0].TotalTokens != 9 {
		t.Fatalf("nonstream Codex usage was lost: %+v", records)
	}
}

func TestBackgroundCodexResponsesWithHeadersDoesNotReplayAfterUsage(t *testing.T) {
	var calls atomic.Int32
	server, store, key := newCodexCompatibilityRouteTestServer(t, roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		calls.Add(1)
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(`data: {"type":"response.in_progress","response":{"usage":{"input_tokens":7,"output_tokens":2,"total_tokens":9}}}` + "\n\n")),
			Request:    req,
		}, nil
	}))
	addCodexRetryRegressionBackup(t, store)

	response := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": codexCompatibilityRouteModel, "input": "fixture", "stream": false, "background": true,
	}, key)
	if response.Code != http.StatusOK {
		t.Fatalf("background submission failed: %d %s", response.Code, response.Body)
	}
	var submitted map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &submitted); err != nil {
		t.Fatal(err)
	}
	jobID, _ := submitted["id"].(string)
	if jobID == "" {
		t.Fatalf("background response returned no job id: %s", response.Body)
	}
	failed := waitForResponseJobStatus(t, server.Handler(), key, jobID, "failed")
	if calls.Load() != 1 {
		t.Fatalf("background Codex job replayed after usage: calls=%d job=%v", calls.Load(), failed)
	}
	if errorObject, _ := failed["error"].(map[string]any); errorObject["code"] != "codex_stream_incomplete" {
		t.Fatalf("unexpected background failure: %v", failed)
	}
}

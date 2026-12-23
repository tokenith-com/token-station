package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestResponsesStreamUsageGateway(t *testing.T) {
	const prefix = ": ready\r\n\r\nevent: response.output_text.delta\r\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\r\n\r\n"
	const terminal = "id: 123\r\nevent: response.completed\r\n: keepalive\r\ndata: {\"response\":{\"id\":\"resp_test\",\r\n" +
		`data: "usage":{"input_tokens":800000,"input_tokens_details":{"cached_tokens":780000},"output_tokens":2000,"output_tokens_details":{"reasoning_tokens":500}},"output":[]},"sequence_number":9007199254740993}` + "\r\n\r\n"
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, prefix+terminal)
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "Hello", "stream": true,
	}, key)
	if resp.Code != http.StatusOK || calls.Load() != 1 || !strings.HasPrefix(resp.Body.String(), prefix+"id: 123\r\nevent: response.completed\r\n: keepalive\r\n") || !strings.HasSuffix(resp.Body.String(), "\r\n\r\n") {
		t.Fatalf("unexpected response or framing: %d %q", resp.Code, resp.Body)
	}
	event, err := newSSEDecoder(strings.NewReader(strings.TrimPrefix(resp.Body.String(), prefix))).Next()
	if err != nil {
		t.Fatal(err)
	}
	var frame struct {
		Sequence int64 `json:"sequence_number"`
		Response struct {
			Usage struct {
				Input       int64 `json:"input_tokens"`
				Output      int64 `json:"output_tokens"`
				Total       int64 `json:"total_tokens"`
				InputDetail struct {
					Cached int64 `json:"cached_tokens"`
				} `json:"input_tokens_details"`
				OutputDetail struct {
					Reasoning int64 `json:"reasoning_tokens"`
				} `json:"output_tokens_details"`
			} `json:"usage"`
		} `json:"response"`
	}
	if err := json.Unmarshal([]byte(event.Data), &frame); err != nil {
		t.Fatal(err)
	}
	got := frame.Response.Usage
	if frame.Sequence != 9007199254740993 || got.Input != 800000 || got.Output != 2000 || got.Total != 802000 || got.InputDetail.Cached != 780000 || got.OutputDetail.Reasoning != 500 {
		t.Fatalf("client usage or event metadata changed: %s", event.Data)
	}
	detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
	if err != nil {
		t.Fatal(err)
	}
	records := detail["usage"].([]UsageRecord)
	if len(records) != 1 || records[0].InputTokens != got.Input || records[0].OutputTokens != got.Output || records[0].TotalTokens != got.Total || records[0].CachedInputTokens != got.InputDetail.Cached || records[0].ReasoningTokens != got.OutputDetail.Reasoning {
		t.Fatalf("usage record does not match the client: %+v", records)
	}
}

func TestResponsesStreamUsageTerminal(t *testing.T) {
	const item = "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"function_call\",\"name\":\"lookup\"}}\n\n"
	for _, name := range []string{"response.completed", "response.done", "response.incomplete"} {
		for _, provider := range []string{ProviderOpenAICompatible, ProviderOpenAICodex, ProviderChatGPTSubscription, ProviderGitHubCopilotSubscription} {
			t.Run(provider+"/"+name, func(t *testing.T) {
				stream := item + `data: {"type":"` + name + `","response":{"output":[],"usage":{"input_tokens":7,"output_tokens":0}}}` + "\n"
				var out bytes.Buffer
				response, _, usage, err := consumeRoutedResponsesStream(CallContext{}, Provider{Type: provider}, strings.NewReader(stream), &out)
				if err != nil || usage.TotalTokens != 7 || !strings.Contains(out.String(), `"total_tokens":7`) || !strings.HasSuffix(out.String(), "\n\n") {
					t.Fatalf("missing terminal total or delimiter: %q, %v", out.String(), err)
				}
				if len(response["output"].([]any)) != 1 || strings.Count(out.String(), `"lookup"`) != 1 || int64FromAny(response["usage"].(map[string]any)["total_tokens"]) != 7 {
					t.Fatal("buffered output or usage lost, or hydrated items replayed to client")
				}
			})
		}
	}
}

func TestResponsesStreamUsagePreserveRaw(t *testing.T) {
	for name, raw := range map[string]string{
		"reported total":      `{"input_tokens":5,"output_tokens":6,"total_tokens":12}`,
		"unknown":             `null`,
		"partial":             `{"input_tokens":8}`,
		"fraction":            `{"input_tokens":5.5,"output_tokens":1}`,
		"negative":            `{"input_tokens":-1,"output_tokens":2}`,
		"string":              `{"input_tokens":"9","output_tokens":2}`,
		"overflow":            `{"input_tokens":9223372036854775807,"output_tokens":1}`,
		"conflicting aliases": `{"input_tokens":7,"prompt_tokens":6,"output_tokens":3}`,
	} {
		t.Run(name, func(t *testing.T) {
			stream := `data: {"type":"response.completed", "response":{"usage":` + raw + `}}` + "\n\n"
			var out bytes.Buffer
			_, _, _, err := consumeCodexResponsesStream(strings.NewReader(stream), &out)
			if err != nil || out.String() != stream {
				t.Fatalf("unnecessary rewrite: %q, %v", out.String(), err)
			}
		})
	}
}

func TestResponsesStreamUsageRejectedFrames(t *testing.T) {
	const accepted = "data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"message\"}}\n\n"
	for name, raw := range map[string]string{
		"malformed":           `{bad}`,
		"trailing":            `{"type":"response.completed","response":{}} {}`,
		"premature done":      `[DONE]`,
		"oversized":           strings.Repeat("x", maxSSEEventBytes+1),
		"missing response":    `{"type":"response.completed"}`,
		"null response":       `{"type":"response.done","response":null}`,
		"non-object response": `{"type":"response.incomplete","response":[]}`,
	} {
		t.Run(name, func(t *testing.T) {
			var out bytes.Buffer
			_, _, _, err := consumeCodexResponsesStream(strings.NewReader(accepted+"data: "+raw+"\n\n"), &out)
			if err == nil || AsHTTPError(err).Status != 502 || out.String() != accepted {
				t.Fatalf("invalid frame reached client or wrong failure: bytes=%d, error=%v", out.Len(), err)
			}
		})
	}
}

func TestResponsesStreamUsageLongNativeStream(t *testing.T) {
	// A stream of small, independent events can exceed the subscription
	// collector budget without any individual frame exceeding the SSE limit.
	chunk := `data: {"type":"response.progress","metadata":"` + strings.Repeat("x", 1<<20) + `"}` + "\n\n"
	var readers []io.Reader
	for range 33 {
		readers = append(readers, strings.NewReader(chunk))
	}
	readers = append(readers, strings.NewReader(`data: {"type":"response.completed","response":{"usage":{"input_tokens":4,"output_tokens":2}}}`+"\n\n"))
	_, _, usage, err := consumeCodexResponsesStream(io.MultiReader(readers...), io.Discard)
	if err != nil || usage.TotalTokens != 6 {
		t.Fatalf("valid long Responses stream cut off before terminal usage: total=%d, err=%v", usage.TotalTokens, err)
	}
}

func TestResponsesStreamUsageLegacyFields(t *testing.T) {
	const stream = `data: {"type":"response.completed","response":{"usage":{"prompt_tokens":12,"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":10}}}}`
	var out bytes.Buffer
	_, _, usage, err := consumeCodexResponsesStream(strings.NewReader(stream), &out)
	if err != nil || usage.TotalTokens != 15 || usage.CachedInputTokens != 10 || !strings.HasSuffix(out.String(), "\n\n") {
		t.Fatalf("legacy usage or frame terminator lost: %q, %v", out.String(), err)
	}
	for _, field := range []string{`"input_tokens":12`, `"output_tokens":3`, `"total_tokens":15`, `"prompt_tokens":12`, `"completion_tokens":3`, `"cached_tokens":10`} {
		if !strings.Contains(out.String(), field) {
			t.Fatalf("missing %s in %s", field, out.String())
		}
	}
}

func TestResponsesStreamBeforeFirstEvent(t *testing.T) {
	const terminal = `data: {"type":"response.completed","response":{"id":"resp_backup","output":[],"usage":{"input_tokens":7,"output_tokens":2,"total_tokens":9}}}` + "\n\n"
	for _, tc := range []struct {
		name        string
		cut         bool
		backupFails bool
		firstCode   string
	}{
		{"empty response", false, false, "codex_stream_incomplete"},
		{"truncated first event", true, false, "codex_stream_failed"},
		{"all candidates failed", true, true, "codex_stream_failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var primaryCalls, backupCalls atomic.Int32
			primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				primaryCalls.Add(1)
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("X-Request-Id", "discarded-request")
				w.Header().Set("X-Codex-Primary-Used-Percent", "99")
				w.(http.Flusher).Flush()
				if tc.cut {
					_, _ = io.WriteString(w, `data: {"type":"partial`)
					w.(http.Flusher).Flush()
					panic(http.ErrAbortHandler)
				}
			}))
			defer primary.Close()
			backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				backupCalls.Add(1)
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("X-Request-Id", "backup-request")
				if !tc.backupFails {
					_, _ = io.WriteString(w, terminal)
				}
			}))
			defer backup.Close()
			server, store, key := classificationGateway(t, primary.URL, backup.URL)
			resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
				"model": "classified-model", "input": "fixture", "stream": true,
			}, key)
			if primaryCalls.Load() != 1 || backupCalls.Load() != 1 {
				t.Fatalf("unexpected attempts: primary=%d backup=%d status=%d", primaryCalls.Load(), backupCalls.Load(), resp.Code)
			}
			result := resp.Result()
			defer result.Body.Close()
			h := result.Header
			if h.Get("X-Tokenhub-Provider") != "prv_classified_1" || h.Get("X-Tokenhub-Route-Attempts") != "2" || h.Get("X-Codex-Primary-Used-Percent") != "" {
				t.Fatal("wrong route attribution or stale first-attempt headers")
			}
			detail, err := store.GetRequestDetail(h.Get("X-Request-Id"))
			if err != nil {
				t.Fatal(err)
			}
			log := detail["log"].(RequestLog)
			attempts := detail["attempts"].([]RouteAttemptLog)
			records := detail["usage"].([]UsageRecord)
			if len(attempts) != 2 || attempts[0].ErrorCode != tc.firstCode || attempts[1].StatusCode != resp.Code || log.StatusCode != resp.Code || log.ProviderID != "prv_classified_1" {
				t.Fatalf("incorrect audit: %d/%s attempts=%d", log.StatusCode, log.ErrorCode, len(attempts))
			}
			if tc.backupFails {
				if resp.Code != http.StatusBadGateway || !json.Valid(resp.Body.Bytes()) || log.ErrorCode != "codex_stream_incomplete" || !strings.Contains(resp.Body.String(), `"codex_stream_incomplete"`) || len(records) != 0 {
					t.Fatalf("expected one JSON error without billing, got %d: %s", resp.Code, resp.Body)
				}
				if h.Get("X-Tokenhub-Upstream-Request-Id") != "" || h.Get("X-Accel-Buffering") != "" || !strings.HasPrefix(h.Get("Content-Type"), "application/json") {
					t.Fatal("stream headers leaked into the JSON error")
				}
				return
			}
			if resp.Code != http.StatusOK || resp.Body.String() != terminal || h.Get("X-Tokenhub-Upstream-Request-Id") != "backup-request" || h.Get("Content-Type") != "text/event-stream" || h.Get("X-Accel-Buffering") != "no" {
				t.Fatalf("unexpected backup stream: %d %q", resp.Code, resp.Body.String())
			}
			if len(records) != 1 || records[0].TotalTokens != 9 {
				t.Fatal("backup usage was not recorded exactly once")
			}
		})
	}
}

func TestResponsesStreamBackupRejectionHasNoStaleInterruption(t *testing.T) {
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
	}))
	defer primary.Close()
	var calls int
	backup := failingUpstream(t, http.StatusBadRequest, nil, &calls)
	defer backup.Close()
	server, store, key := classificationGateway(t, primary.URL, backup.URL)
	resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "fixture", "stream": true,
	}, key)
	detail, err := store.GetRequestDetail(resp.Header().Get("X-Request-Id"))
	if err != nil {
		t.Fatal(err)
	}
	attempts := detail["attempts"].([]RouteAttemptLog)
	if resp.Code != http.StatusBadRequest || len(attempts) != 2 || attempts[0].ErrorCode != "codex_stream_incomplete" || attempts[1].StatusCode != resp.Code {
		t.Fatalf("wrong final rejection: status=%d attempts=%+v", resp.Code, attempts)
	}
	if strings.Contains(detail["payload"].(RequestPayloadLog).ResponseBody, "stream_interruption") {
		t.Fatal("first attempt's interruption was attributed to the backup rejection")
	}
}

func TestResponsesStreamEmptyMediaSubmissionIsNotReplayed(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	if _, err := store.UpdateModel("classified-model", Model{Modality: "audio"}); err != nil {
		t.Fatal(err)
	}
	resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "fixture", "stream": true,
	}, key)
	if calls.Load() != 1 || resp.Code != http.StatusBadGateway || !strings.Contains(resp.Body.String(), `"media_stream_incomplete"`) {
		t.Fatalf("ambiguous media outcome: calls=%d status=%d body=%s", calls.Load(), resp.Code, resp.Body)
	}
}

func TestResponsesStreamRejectedMeteredEventIsNotReplayed(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		// The terminal response is missing, but the provider reported usage.
		_, _ = io.WriteString(w, `data: {"type":"response.completed","usage":{"input_tokens":7,"output_tokens":2}}`+"\n\n")
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "fixture", "stream": true,
	}, key)
	if calls.Load() != 1 || resp.Code != http.StatusBadGateway || !strings.Contains(resp.Body.String(), `"provider_invalid_response"`) {
		t.Fatalf("invalid metered response was replayed or forwarded: calls=%d status=%d body=%q", calls.Load(), resp.Code, resp.Body)
	}
	if records := store.ListUsageRecords(); len(records) != 1 || records[0].TotalTokens != 9 {
		t.Fatalf("expected one metered attempt, got %+v", records)
	}
}

func TestResponsesStreamUsageInterruptedGateway(t *testing.T) {
	const progress = `data: {"type":"response.in_progress","response":{"usage":{"input_tokens":11,"output_tokens":4}}}` + "\n\n"
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, progress)
	}))
	defer upstream.Close()
	server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
	resp := doReasoningJSON(t, server.Handler(), "/v1/responses", map[string]any{
		"model": "classified-model", "input": "Hello", "stream": true,
	}, key)
	if resp.Code != http.StatusOK || resp.Body.String() != progress || calls.Load() != 1 {
		t.Fatalf("committed stream was retried or modified: calls=%d status=%d body=%q", calls.Load(), resp.Code, resp.Body)
	}
	detail, err := store.GetRequestDetail(resp.Header().Get("x-request-id"))
	if err != nil {
		t.Fatal(err)
	}
	log := detail["log"].(RequestLog)
	records := detail["usage"].([]UsageRecord)
	if log.StatusCode != http.StatusBadGateway || log.ErrorCode != "codex_stream_incomplete" || len(records) != 1 || records[0].TotalTokens != 15 {
		t.Fatalf("expected one usage record and an interrupted request: status=%d code=%q records=%v", log.StatusCode, log.ErrorCode, records)
	}
}

func TestResponsesStreamUsageOnFailure(t *testing.T) {
	const progress = "data: {\"type\":\"response.in_progress\",\"response\":{\"usage\":{\"input_tokens\":7,\"output_tokens\":2}}}\n\n"
	const failure = "event: response.failed\ndata: {\"response\":{\"error\":{\"message\":\"stopped\"},\"usage\":{\"input_tokens\":7,\"output_tokens\":3,\"total_tokens\":10}}}\n\n"
	for _, tc := range []struct {
		name   string
		reader io.Reader
		wire   string
		total  int64
	}{
		{"failure usage", strings.NewReader(progress + failure), progress + failure, 10},
		{"read interrupted", &failingReader{data: []byte(progress), err: errors.New("read interrupted")}, progress, 9},
		{"missing terminal", strings.NewReader(progress), progress, 9},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var out bytes.Buffer
			_, _, usage, err := consumeCodexResponsesStream(tc.reader, &out)
			if err == nil || usage.TotalTokens != tc.total || out.String() != tc.wire {
				t.Fatalf("lost failure usage or changed framing: total=%d, err=%v", usage.TotalTokens, err)
			}
		})
	}
}

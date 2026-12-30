package server

import (
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestResponsesBridgeUsageTiming(t *testing.T) {
	const progress = `data: {"type":"response.in_progress","response":{"usage":{"input_tokens":7,"output_tokens":2}}}` + "\n\n"
	const failed = `data: {"type":"response.failed","response":{"usage":{"input_tokens":7,"output_tokens":5},"error":{"code":"server_error"}}}` + "\n\n"
	for _, tc := range []struct {
		name   string
		timing bridgeUsageTiming
		frames string
		want   int64
	}{
		{"subscription interrupted", terminalUsageOnly, progress, 0},
		{"codex interrupted", usageDuringStream, progress, 9},
		{"subscription terminal", terminalUsageOnly, progress + failed, 12},
		{"codex terminal", usageDuringStream, progress + failed, 12},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sink := newCodexGeminiStreamSink(io.Discard, "fixture", nil)
			usage, err := consumeResponsesBridgeStream(strings.NewReader(tc.frames), sink, tc.timing)
			if err == nil || usage.TotalTokens != tc.want {
				t.Fatalf("expected failure with %d tokens, got %d, error=%v", tc.want, usage.TotalTokens, err)
			}
		})
	}
}

func TestCodexCompatibilityStreamFailureMetering(t *testing.T) {
	const counts = `{"input_tokens":7,"output_tokens":2,"total_tokens":9}`
	const failed = `data: {"type":"response.failed","response":{"status":"failed","error":{"code":"server_error"}}}` + "\n\n"
	const metered = `data: {"type":"response.failed","response":{"status":"failed","error":{"code":"server_error"},"usage":` + counts + `}}` + "\n\n"
	const progress = `data: {"type":"response.in_progress","response":{"usage":` + counts + `}}` + "\n\n"
	const topLevel = `data: {"type":"response.in_progress","usage":` + counts + `}` + "\n\n"
	const started = `data: {"type":"response.created","response":{"id":"resp_test","status":"in_progress"}}` + "\n\n"
	const empty = `data: {"type":"response.in_progress","response":{"usage":{"total_tokens":0}}}` + "\n\n"
	const invalid = `data: {"type":"response.in_progress","usage":{"input_tokens":1.5}}` + "\n\n"
	const chat = "/v1/chat/completions"
	const messages = "/v1/messages"
	const gemini = "/v1beta/models/" + codexCompatibilityRouteModel + ":streamGenerateContent?alt=sse"
	for _, tc := range []struct {
		name, endpoint, frames string
		wantBackup             int32
		wantTokens             int64
	}{
		{"chat failed with usage", chat, metered, 0, 9},
		{"chat progress then failure", chat, progress + failed, 0, 9},
		{"chat already started", chat, started + metered, 0, 9},
		{"chat empty snapshot", chat, topLevel + empty + failed, 0, 9},
		{"chat invalid snapshot", chat, invalid + failed, 0, 0},
		{"chat invalid after valid", chat, progress + invalid + failed, 0, 9},
		{"chat partial stream", chat, progress, 0, 9},
		{"chat no usage", chat, failed, 1, 0},
		{"messages failed with usage", messages, metered, 0, 9},
		{"messages no usage", messages, failed, 1, 0},
		{"gemini progress then failure", gemini, topLevel + failed, 0, 9},
		{"gemini no usage", gemini, failed, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var primary, backup atomic.Int32
			server, store, key := newCodexCompatibilityRouteTestServer(t, roundTripperFunc(func(req *http.Request) (*http.Response, error) {
				frames := tc.frames
				if req.Header.Get("Authorization") == "Bearer backup-token" {
					backup.Add(1)
					frames = retryRegressionTerminal
				} else {
					primary.Add(1)
				}
				return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(frames)), Request: req}, nil
			}))
			addCodexRetryRegressionBackup(t, store)
			payload := codexCompatibilityChatPayload(true)
			switch tc.endpoint {
			case messages:
				payload = codexCompatibilityAnthropicPayload(true)
			case gemini:
				payload = map[string]any{"contents": []any{map[string]any{"role": "user", "parts": []any{map[string]string{"text": "fixture"}}}}}
			}
			resp := doCodexCompatibilityRouteJSON(t, server.Handler(), tc.endpoint, payload, key, "metering-session")
			var attempts []RouteAttemptLog
			if err := store.db.Order("attempt_index").Find(&attempts).Error; err != nil {
				t.Fatal(err)
			}
			if primary.Load() != 1 || backup.Load() != tc.wantBackup || len(attempts) != 1+int(tc.wantBackup) {
				t.Fatalf("status=%d primary=%d backup=%d attempts=%d", resp.Code, primary.Load(), backup.Load(), len(attempts))
			}
			if attempts[0].TotalTokens != tc.wantTokens || attempts[0].ErrorCode == "" {
				t.Fatalf("first attempt: code=%q tokens=%d, want failure with %d tokens", attempts[0].ErrorCode, attempts[0].TotalTokens, tc.wantTokens)
			}
			records := store.ListUsageRecords()
			if tc.wantTokens > 0 && (len(records) != 1 || records[0].TotalTokens != tc.wantTokens) {
				t.Fatalf("expected one usage record with %d tokens, got %+v", tc.wantTokens, records)
			}
			if tc.wantBackup > 0 && (resp.Code != http.StatusOK || attempts[1].ErrorCode != "" || len(records) != 1 || records[0].TotalTokens != 5) {
				t.Fatalf("unmetered failure did not fall back cleanly: status=%d usage=%+v", resp.Code, records)
			}
		})
	}
}

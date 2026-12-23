package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestResponsesStoredResponseMissing(t *testing.T) {
	for _, tc := range []struct {
		name string
		body string
		want bool
	}{
		{"explicit miss", `{"error":{"code":"previous_response_not_found"}}`, true},
		{"explicit expiration", `{"error":{"code":"previous_response_id_expired","message":"request rejected"}}`, true},
		{"uncoded message", `{"error":{"code":null,"type":"invalid_request_error","message":"Previous response no longer available"}}`, true},
		{"plain text", `previous_response_id does not exist`, true},
		{"context", `{"error":{"code":"context_length_exceeded","message":"previous_response_id expired"}}`, false},
		{"other code", `{"error":{"code":"unsupported_parameter","message":"previous_response_not_found"}}`, false},
		{"other type", `{"error":{"type":"permission_denied","message":"previous response not found"}}`, false},
		{"other parameter", `{"error":{"param":"model","message":"previous response not found"}}`, false},
		{"top level code", `{"code":"invalid_input","message":"previous_response_id expired"}`, false},
		{"unrelated field", `{"error":{"message":"model not found","hint":"check previous_response_id"}}`, false},
		{"truncated error", `{"error":{"message":"previous response expired"`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := newProviderHTTPError(http.StatusBadRequest, nil, []byte(tc.body))
			if got := responsesStoredResponseMissing(err); got != tc.want {
				t.Fatalf("missing = %t, want %t", got, tc.want)
			}
		})
	}
	err := newProviderHTTPError(http.StatusBadRequest, nil, []byte(contextLimitResponse))
	AsHTTPError(err).Message = "previous_response_id expired"
	if responsesStoredResponseMissing(err) {
		t.Fatal("a normalized message overrode the classified context limit")
	}
	if responsesStoredResponseMissing(newProviderHTTPError(http.StatusUnprocessableEntity, nil, []byte("previous_response_id expired"))) {
		t.Fatal("non-400 error triggered a retry")
	}
}

func TestResponsesImageStoreKeepsBindingOnExplicitErrors(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, code := range []string{contextLengthExceeded, "unsupported_parameter"} {
			t.Run(fmt.Sprintf("%s/stream=%t", code, stream), func(t *testing.T) {
				var calls, bound atomic.Int32
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					var payload map[string]any
					if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
						t.Error(err)
					}
					w.Header().Set("Content-Type", "application/json")
					if payload["previous_response_id"] == "resp_keep" {
						bound.Add(1)
						w.WriteHeader(http.StatusBadRequest)
						_, _ = fmt.Fprintf(w, `{"error":{"code":%q,"message":"context too long: previous_response_id expired"}}`, code)
						return
					}
					_, _ = io.WriteString(w, `{"id":"resp_keep","status":"completed","output":`+responsesImageStoreEchoOutput+`}`)
				}))
				defer upstream.Close()
				const model = "vision-explicit"
				server, store, key := newImageContinuationServer(t, upstream.URL, model, 8000)
				image := imageDataURL("Q", 1500)
				first := postResponses(t, server.Handler(), imageTurn(model, image), key, "sess-error")
				if first.Code != http.StatusOK {
					t.Fatalf("first turn: %d", first.Code)
				}
				body := strings.TrimSuffix(continuedImageTurn(model, image, "next"), "}") + fmt.Sprintf(`,"stream":%t}`, stream)
				resp := postResponses(t, server.Handler(), body, key, "sess-error")
				if resp.Code != http.StatusBadRequest || bound.Load() != 1 || calls.Load() != 2 || imageStoreBindingCount(t, store) != 1 {
					t.Fatalf("expected one rejected continuation and no replay: status=%d calls=%d bound=%d", resp.Code, calls.Load(), bound.Load())
				}
				if code == contextLengthExceeded && !strings.Contains(resp.Body, `"code":"context_length_exceeded"`) {
					t.Fatal("structured context error did not reach the client")
				}
			})
		}
	}
}

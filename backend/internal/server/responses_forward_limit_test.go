package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	pluginmeta "tokenhub/backend/internal/plugin"
)

func setResponsesModelLimit(t *testing.T, store *GormStore, model string, limit int) {
	t.Helper()
	if _, err := store.UpdateModel(model, Model{Metadata: map[string]string{"responses_max_request_bytes": strconv.Itoa(limit)}}); err != nil {
		t.Fatal(err)
	}
}

func registerResponsesSizeTransform(t *testing.T, server *Server, transform func(map[string]any)) {
	t.Helper()
	hook := pluginmeta.GatewayHookDescriptor{
		PluginID: "tokenhub.test-transform", HookID: "expand-responses", Stage: pluginmeta.StageRequestTransform, Priority: 1000,
		Reads: []pluginmeta.GatewayDataClass{pluginmeta.DataProviderRequest}, Writes: []pluginmeta.GatewayDataClass{pluginmeta.DataProviderRequest},
		FailurePolicy: pluginmeta.FailurePolicyFailClosed,
	}
	if err := server.gatewayChain.RegisterHook(hook); err != nil {
		t.Fatal(err)
	}
	if err := server.gatewayHooks.RegisterHandler(hook, pluginmeta.GatewayHookHandlerFunc(func(_ context.Context, in pluginmeta.GatewayHookInput) (pluginmeta.GatewayHookResult, error) {
		var payload map[string]any
		if err := json.Unmarshal(in.Envelope.RequestBody, &payload); err != nil {
			return pluginmeta.GatewayHookResult{}, err
		}
		transform(payload)
		return rawProviderRequestPatch(t, payload), nil
	})); err != nil {
		t.Fatal(err)
	}
}

func assertResponsesForwardRejection(t *testing.T, server *Server, resp responseBody, limit, size int, check string, attempted, images bool) {
	t.Helper()
	var envelope struct {
		Error struct {
			Code    string         `json:"code"`
			Details map[string]any `json:"details"`
		} `json:"error"`
	}
	if resp.Code != http.StatusRequestEntityTooLarge || json.Unmarshal([]byte(resp.Body), &envelope) != nil || envelope.Error.Code != "payload_too_large" || strings.Contains(resp.Body, "private-fixture") {
		t.Fatalf("expected a local JSON size rejection, got status %d code %q", resp.Code, envelope.Error.Code)
	}
	d := envelope.Error.Details
	if d["stage"] != "validation" || d["size_check"] != check || d["limit_source"] != "model" || d["limit_bytes"] != float64(limit) || d["forward_bytes"] != float64(size) || d["upstream_attempted"] != attempted || d["inline_images"] != images {
		t.Fatalf("incorrect size details (want %d bytes): %v", size, d)
	}
	d = rejectionDetail(t, server, resp.Header.Get("X-Request-Id"), "security_admin")
	if d["size_check"] != check || d["forward_bytes"] != float64(size) || (d["before_upstream"] == true) == attempted {
		t.Fatalf("incorrect persisted size diagnosis: %v", d)
	}
}

func TestResponsesForwardLimitAfterHookAndModelReplacement(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, expand := range []string{"hook", "alias"} {
			t.Run(fmt.Sprintf("%s/stream=%t", expand, stream), func(t *testing.T) {
				var recorded recordedResponses
				upstream := httptest.NewServer(recorded.handler("resp_fit"))
				defer upstream.Close()
				server, store, key := classificationGateway(t, upstream.URL, upstream.URL)
				const model = "classified-model"
				body := fmt.Sprintf(`{"model":%q,"input":"fixture","stream":%t}`, model, stream)
				want := responsesRequestFromJSON(t, body)
				want.Model = "upstream-model"
				var patches atomic.Int32
				if expand == "hook" {
					want.Instructions = strings.Repeat("private-fixture", 80)
					registerResponsesSizeTransform(t, server, func(payload map[string]any) {
						patches.Add(1)
						payload["instructions"] = want.Instructions
					})
				} else {
					want.Model = "vendor-" + strings.Repeat("alias", 28)
					if _, err := store.UpdateRoute("route_classified_0", ModelRoute{ProviderModel: want.Model, ProviderResourceID: "rsrc_classified_0"}); err != nil {
						t.Fatal(err)
					}
				}
				size := responsesMarshaledBytes(want)
				setResponsesModelLimit(t, store, model, size-1)
				control := postResponses(t, server.Handler(), strings.Replace(body, "fixture", strings.Repeat("x", size), 1), key, "")
				if control.Code != http.StatusRequestEntityTooLarge || patches.Load() != 0 || recorded.calls() != 0 {
					t.Fatal("the early size check must run before hooks or dispatch")
				}
				resp := postResponses(t, server.Handler(), body, key, "")
				assertResponsesForwardRejection(t, server, resp, size-1, size, "forward", false, false)
				if recorded.calls() != 0 {
					t.Fatal("oversized request reached an upstream")
				}
				setResponsesModelLimit(t, store, model, size)
				fit := postResponses(t, server.Handler(), body, key, "")
				if fit.Code != http.StatusOK || recorded.calls() != 1 || len(recorded.last()) != size {
					t.Fatalf("exact boundary: status=%d calls=%d bytes=%d want=%d", fit.Code, recorded.calls(), len(recorded.last()), size)
				}
			})
		}
	}
}

func TestResponsesForwardLimitBeforeAdapterCompression(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, kind := range []string{ProviderChatGPTSubscription, ProviderOpenAICodex, ProviderGitHubCopilotSubscription} {
			t.Run(fmt.Sprintf("%s/stream=%t", kind, stream), func(t *testing.T) {
				var calls atomic.Int32
				unexpected := func(w http.ResponseWriter, _ *http.Request) {
					calls.Add(1)
					w.WriteHeader(http.StatusBadRequest)
				}
				var adapter interface {
					ResponsesInvoker
					ResponsesStreamOpener
				}
				var provider Provider
				req := codexCompressionRequest(t)
				req.Stream = stream
				model := req.Model
				var encoded []byte
				var err error
				switch kind {
				case ProviderChatGPTSubscription:
					adapter, provider = chatGPTSubscriptionFixture(t, unexpected)
					provider.Options[responsesRequestCompressionOption] = "on"
					encoded, err = chatGPTSubscriptionBody(req)
				case ProviderOpenAICodex:
					provider = codexCompressionProvider()
					provider.Options[codexFingerprintModeOption] = "off"
					adapter = codexCompressionAdapter(&http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
						calls.Add(1)
						return nil, fmt.Errorf("unexpected dispatch")
					})})
					encoded, err = json.Marshal(codexSubscriptionResponsesRequest(req))
				case ProviderGitHubCopilotSubscription:
					adapter, provider = copilotSubscriptionFixture(t, unexpected)
					model = "copilot-expanded-upstream-alias"
					final := req
					final.Model = model
					encoded, err = json.Marshal(final)
				}
				if err != nil || len(encoded) <= responsesMarshaledBytes(req) {
					t.Fatalf("expected adapter expansion: %v", err)
				}
				if kind != ProviderGitHubCopilotSubscription {
					if compressed, encoding := encodeResponsesUpstreamBody(provider.Options, "localhost", encoded); encoding == "" || len(compressed) >= len(encoded)-1 {
						t.Fatal("fixture must fit when compressed")
					}
				}
				routed := RoutedCall{Call: CallContext{Model: Model{Metadata: map[string]string{"responses_max_request_bytes": strconv.Itoa(len(encoded) - 1)}}}, Routes: []RouteSelection{{Provider: provider}}}
				if err := (&Server{}).applyResponsesImageStore(context.Background(), &routed, &req, nil); err != nil {
					t.Fatal(err)
				}
				if stream {
					_, err = adapter.OpenResponses(context.Background(), provider, model, req, nil)
				} else {
					_, _, err = adapter.Responses(context.Background(), provider, model, req)
				}
				if calls.Load() != 0 || !isPayloadTooLarge(err) || providerErrorDisposition(err) != ProviderErrorClient {
					t.Fatalf("unexpected adapter result: calls=%d err=%v", calls.Load(), err)
				}
				d := AsHTTPError(err).Details.(map[string]any)
				if d["forward_bytes"] != int64(len(encoded)) || d["upstream_attempted"] != false || d["limit_source"] != "model" {
					t.Fatalf("wrong encoded size details: %v", d)
				}
			})
		}
	}
}

func TestResponsesForwardLimitOnTransformedHistory(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(fmt.Sprintf("stream=%t", stream), func(t *testing.T) {
			var calls, continuations atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				w.Header().Set("Content-Type", "application/json")
				if body["previous_response_id"] == "resp_seed" {
					continuations.Add(1)
					w.WriteHeader(http.StatusBadRequest)
					_, _ = io.WriteString(w, `{"error":{"code":"previous_response_not_found"}}`)
					return
				}
				_, _ = fmt.Fprintf(w, `{"id":"resp_seed","status":"completed","output":%s}`, responsesImageStoreEchoOutput)
			}))
			defer upstream.Close()
			const model = "vision-history"
			server, store, key := newImageContinuationServer(t, upstream.URL, model, 8000)
			image := imageDataURL("M", 1500)
			first := postResponses(t, server.Handler(), imageTurn(model, image), key, "sess-history")
			if first.Code != http.StatusOK {
				t.Fatalf("first turn: %d", first.Code)
			}
			body := strings.TrimSuffix(continuedImageTurn(model, image, "next"), "}") + fmt.Sprintf(`,"stream":%t}`, stream)
			want := responsesRequestFromJSON(t, body)
			forceResponsesStore(&want)
			want.Model = "vendor-image"
			want.Instructions = strings.Repeat("private-fixture", 30)
			size := responsesMarshaledBytes(want)
			setResponsesModelLimit(t, store, model, size-1)
			// Patch both the continuation and the restored transcript. The first
			// patch must preserve the retry state; the second must keep the cap.
			var patches atomic.Int32
			registerResponsesSizeTransform(t, server, func(payload map[string]any) {
				patches.Add(1)
				payload["instructions"] = want.Instructions
			})
			resp := postResponses(t, server.Handler(), body, key, "sess-history")
			assertResponsesForwardRejection(t, server, resp, size-1, size, "history_replay", true, true)
			if patches.Load() != 2 || calls.Load() != 2 || continuations.Load() != 1 || imageStoreBindingCount(t, store) != 0 {
				t.Fatalf("unexpected history retry: patches=%d calls=%d continuations=%d", patches.Load(), calls.Load(), continuations.Load())
			}
		})
	}
}

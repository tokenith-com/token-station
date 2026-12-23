package server

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
)

const subscriptionResponsesResponseLimit = 32 << 20

// Subscription Responses are always streamed upstream. Decode bounded SSE
// frames for both buffered requests and public passthrough, retaining terminal
// failure usage and rejecting incomplete response objects before hydration.
func consumeSubscriptionResponsesStream(body io.Reader, destination io.Writer) (map[string]any, string, Usage, error) {
	return consumeSubscriptionResponsesStreamWithLimit(body, destination, subscriptionResponsesResponseLimit)
}

func consumeSubscriptionResponsesStreamWithLimit(body io.Reader, destination io.Writer, limit int) (map[string]any, string, Usage, error) {
	return consumeTextResponsesStream(body, destination, limit, subscriptionStreamReadError)
}

func subscriptionStreamReadError(err error) error {
	if err == io.EOF {
		return NewHTTPError(http.StatusBadGateway, "subscription_stream_incomplete", "Subscription stream ended before a terminal response event")
	}
	return err
}

func consumeCodexResponsesStream(body io.Reader, destination io.Writer) (map[string]any, string, Usage, error) {
	// Native Responses limit individual SSE events, not the sum of all events.
	return consumeTextResponsesStream(body, destination, -1, codexResponsesReadError)
}

func codexResponsesReadError(err error) error {
	if err == io.EOF {
		return NewHTTPError(http.StatusBadGateway, "codex_stream_incomplete", "Codex stream ended before response.completed")
	}
	// Preserve typed failures (in particular the idle timer) but not transport
	// wrappers, which can contain URLs or upstream-controlled HTTP/2 debug data.
	var failure *HTTPError
	if errors.As(err, &failure) {
		return failure
	}
	var networkErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkErr) && networkErr.Timeout()) {
		return NewHTTPError(http.StatusGatewayTimeout, "provider_upstream_timeout", "Responses stream read timed out")
	}
	// Only the router has both the original caller and the attempt context.
	// A reset on this reader is upstream, not evidence of a downstream write.
	if errors.Is(err, context.Canceled) && providerErrorDisposition(err) == "" {
		return context.Canceled
	}
	return NewHTTPError(http.StatusBadGateway, "codex_stream_failed", "Codex response stream was interrupted")
}

// A rejected frame can be a completed generation, and metering is evidence of
// work even if the provider subsequently reports a retryable error. Neither is
// equivalent to an empty stream or a transport reset before the first event.
func classifyResponsesAttemptError(err error, usage Usage, unsafeReplay bool) error {
	if err == nil || errors.Is(err, context.Canceled) || providerErrorDisposition(err) == ProviderErrorPolicy {
		return err
	}
	if unsafeReplay || meteredTokens(usage) > 0 || AsHTTPError(err).Code == "provider_invalid_response" {
		return &ProviderInvocationError{Err: err, Disposition: ProviderErrorOutcomeUnknown}
	}
	return err
}

// An MCP call can fail while the model continues. Exempt only the tool event
// name, not an independent provider error in either the SSE or JSON envelope.
// The broader .failed check still applies to credential redaction.
func responsesStreamEventIsError(name string, payload map[string]any) bool {
	failed := func(kind string) bool {
		return sseEventNameIsError(kind) && !strings.EqualFold(strings.TrimSpace(kind), "response.mcp_call.failed")
	}
	kind, _ := payload["type"].(string)
	response, _ := payload["response"].(map[string]any)
	return failed(name) || failed(kind) || payload["error"] != nil || response["error"] != nil
}

func consumeTextResponsesStream(body io.Reader, destination io.Writer, limit int, readError func(error) error) (map[string]any, string, Usage, error) {
	decoder := newSSEDecoder(body)
	var response map[string]any
	var text strings.Builder
	var usage Usage
	outputs := make(map[int]map[string]any)
	var outputOrder []int
	nextUnindexedOutput := -1
	total := 0
	for {
		event, err := decoder.Next()
		if err != nil {
			return response, text.String(), usage, readError(err)
		}
		if limit >= 0 {
			if len(event.Data) > limit-total {
				return response, text.String(), usage, invalidProviderResponseError("Responses completion exceeds the response limit")
			}
			total += len(event.Data)
		}
		if strings.TrimSpace(event.Data) == "[DONE]" {
			return response, text.String(), usage, readError(io.EOF)
		}
		payload, present, err := decodeSSEDataNumbers(event)
		if err != nil || present && payload == nil {
			return response, text.String(), usage, invalidProviderResponseError("Provider returned an invalid Responses stream event")
		}
		if reported, ok := payload["usage"].(map[string]any); ok && len(reported) > 0 {
			usage = usageFromMap(payload)
		}
		if nested, ok := payload["response"].(map[string]any); ok {
			response = nested
			if reported, ok := nested["usage"].(map[string]any); ok && len(reported) > 0 {
				usage = usageFromMap(nested)
			}
		}
		eventType, _ := payload["type"].(string)
		if eventType == "" {
			eventType = event.Event
		}
		completed := false
		switch eventType {
		case "response.output_text.delta":
			delta, _ := payload["delta"].(string)
			text.WriteString(delta)
		case "response.output_item.done":
			if item, ok := payload["item"].(map[string]any); ok {
				index := nextUnindexedOutput
				if rawIndex, exists := payload["output_index"]; exists {
					index = int(int64FromAny(rawIndex))
				} else {
					nextUnindexedOutput--
				}
				if _, exists := outputs[index]; !exists {
					outputOrder = append(outputOrder, index)
				}
				outputs[index] = item
			}
		case "response.completed", "response.done", "response.incomplete":
			terminal, _ := payload["response"].(map[string]any)
			if terminal == nil {
				return response, text.String(), usage, invalidProviderResponseError("Responses terminal event is missing response")
			}
			event.Raw, err = responsesTerminalFrame(event, payload, terminal)
			if err != nil {
				return response, text.String(), usage, err
			}
			response = terminal
			if output, _ := anySlice(response["output"]); len(output) == 0 && len(outputOrder) > 0 {
				// Completed items may arrive out of order. Sort only indexed slots;
				// legacy unindexed items retain their original arrival positions.
				indexed := make([]int, 0, len(outputOrder))
				for _, index := range outputOrder {
					if index >= 0 {
						indexed = append(indexed, index)
					}
				}
				sort.Ints(indexed)
				output = make([]any, 0, len(outputOrder))
				for _, index := range outputOrder {
					if index >= 0 {
						index, indexed = indexed[0], indexed[1:]
					}
					output = append(output, outputs[index])
				}
				response["output"] = output
			}
			completed = true
		}
		if destination != nil {
			if _, err := destination.Write(event.Raw); err != nil {
				return response, text.String(), usage, err
			}
			if flusher, ok := destination.(streamFlusher); ok {
				flusher.Flush()
			}
		}
		if responsesStreamEventIsError(event.Event, payload) {
			return response, text.String(), usage, codexStreamEventError(payload)
		}
		if completed {
			if text.Len() == 0 {
				text.WriteString(codexResponseOutputText(response))
			}
			return response, text.String(), usage, nil
		}
	}
}

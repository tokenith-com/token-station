package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"strings"
)

// A corrupt response does not prove that generation was free to repeat.
func invalidGeneration(detail string) error {
	return &ProviderInvocationError{Err: invalidProviderResponseError(detail), Disposition: ProviderErrorOutcomeUnknown}
}

// Readers can report a classified upstream failure (including subscription
// usage) through Decode. Only replace unclassified failures with a safe error.
func decodeProviderGeneration(reader io.Reader, body *map[string]any, useNumber bool) error {
	decoder := json.NewDecoder(reader)
	if useNumber {
		decoder.UseNumber()
	}
	err := decoder.Decode(body)
	if err == nil && *body != nil {
		if _, err = decoder.Token(); err == io.EOF {
			return nil
		}
	}
	var classified *HTTPError
	var invocation *ProviderInvocationError
	switch {
	case errors.As(err, &classified), errors.As(err, &invocation):
		return err
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		return &ProviderInvocationError{Err: NewHTTPError(504, "provider_upstream_timeout", "Provider response timed out"), Disposition: ProviderErrorOutcomeUnknown}
	default:
		return invalidGeneration("Provider returned invalid JSON")
	}
}

// Validate the original counters before int64FromAny can round or saturate
// them. A malformed snapshot is not a billable substitute for missing usage.
func bridgeUsageInvalid(body map[string]any) bool {
	if body["usage"] == nil {
		return false
	}
	raw, ok := body["usage"].(map[string]any)
	if !ok {
		return true
	}
	for _, key := range []string{"prompt_tokens", "input_tokens", "completion_tokens", "output_tokens", "total_tokens"} {
		if value := raw[key]; value != nil {
			if _, text := value.(string); text || !validNonNegativeInt64(value) {
				return true
			}
		}
	}
	usage := usageFromMap(body)
	if usage.PromptTokens > math.MaxInt64-usage.CompletionTokens {
		return true
	}
	if raw["total_tokens"] != nil && usage.PromptTokens+usage.CompletionTokens > int64FromAny(raw["total_tokens"]) {
		return true
	}
	_, err := meteringUnits(usage)
	return err != nil
}

// Native Messages uses UseNumber. Validate the disjoint counts before summing
// them, independently of whether the content is suitable for the caller.
func nativeMessageUsage(body map[string]any) Usage {
	invalid := Usage{MeteringInvalid: true}
	raw, _ := body["usage"].(map[string]any)
	var total int64
	for _, key := range []string{"input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"} {
		value, present := raw[key]
		if !present && key != "input_tokens" && key != "output_tokens" {
			continue
		}
		number, ok := value.(json.Number)
		count, err := number.Int64()
		if !ok || err != nil || count < 0 || count > math.MaxInt64-total {
			return invalid
		}
		total += count
	}
	if raw["cache_creation"] != nil {
		cache, ok := raw["cache_creation"].(map[string]any)
		if !ok {
			return invalid
		}
		remaining := int64FromAny(raw["cache_creation_input_tokens"])
		for _, key := range []string{"ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens"} {
			if value, present := cache[key]; present {
				number, ok := value.(json.Number)
				count, err := number.Int64()
				if !ok || err != nil || count < 0 || count > remaining {
					return invalid
				}
				remaining -= count
			}
		}
	}
	return anthropicUsageFromRawMap(raw)
}

func validateNativeMessage(body map[string]any) error {
	id, _ := body["id"].(string)
	model, _ := body["model"].(string)
	if body["type"] != "message" || body["role"] != "assistant" || strings.TrimSpace(id) == "" || strings.TrimSpace(model) == "" {
		return invalidGeneration("Anthropic provider returned an invalid message envelope")
	}
	stop, ok := body["stop_reason"].(string)
	if body["stop_reason"] != nil && !ok {
		return invalidGeneration("Anthropic provider returned an invalid stop reason")
	}
	blocks, ok := anySlice(body["content"])
	if !ok || len(blocks) == 0 && stop != "refusal" && stop != "max_tokens" && stop != "end_turn" {
		return invalidGeneration("Anthropic provider returned invalid message content")
	}
	for _, raw := range blocks {
		block, _ := raw.(map[string]any)
		kind, _ := block["type"].(string)
		if strings.TrimSpace(kind) == "" {
			return invalidGeneration("Anthropic provider returned an invalid content block")
		}
		switch kind {
		case "text", "thinking":
			if _, ok := block[kind].(string); !ok {
				return invalidGeneration("Anthropic provider returned invalid block text")
			}
		case "redacted_thinking":
			if _, ok := block["data"].(string); !ok {
				return invalidGeneration("Anthropic provider returned invalid redacted data")
			}
		case "tool_use":
			if err := validateAnthropicToolUse(block); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateAnthropicToolUse(block map[string]any) error {
	id, _ := block["id"].(string)
	name, _ := block["name"].(string)
	if strings.TrimSpace(id) == "" || strings.TrimSpace(name) == "" {
		return invalidGeneration("Anthropic provider returned a tool call without an id or name")
	}
	if _, ok := block["input"].(map[string]any); !ok {
		return invalidBridgeArguments()
	}
	return nil
}

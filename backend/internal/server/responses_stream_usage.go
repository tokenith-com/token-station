package server

import (
	"bytes"
	"encoding/json"
	"math"
)

// Only combine counters from one usage snapshot. Cached and reasoning tokens
// are details of the two totals, not additional tokens.
func completeResponsesUsage(usage map[string]any) bool {
	input, ok := responsesTokenCount(usage, "input_tokens", "prompt_tokens")
	if !ok {
		return false
	}
	output, ok := responsesTokenCount(usage, "output_tokens", "completion_tokens")
	if !ok || input > math.MaxInt64-output {
		return false
	}
	changed := false
	if usage["input_tokens"] == nil {
		usage["input_tokens"] = input
		changed = true
	}
	if usage["output_tokens"] == nil {
		usage["output_tokens"] = output
		changed = true
	}
	if usage["total_tokens"] == nil {
		usage["total_tokens"] = input + output
		changed = true
	}
	return changed
}

func responsesTokenCount(usage map[string]any, key, alias string) (int64, bool) {
	number, ok := firstNonNil(usage[key], usage[alias]).(json.Number)
	if !ok || usage[alias] != nil && usage[alias] != number {
		return 0, false
	}
	count, err := number.Int64()
	return count, err == nil && count >= 0
}

// Rewrite only the affected terminal event, and do so before hydrating output
// from earlier events. Clients have already received those output items.
func responsesTerminalFrame(event serverSentEvent, payload, response map[string]any) ([]byte, error) {
	raw := event.Raw
	usage, _ := response["usage"].(map[string]any)
	if completeResponsesUsage(usage) {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, invalidProviderResponseError("Invalid Responses terminal event")
		}
		raw = rewriteSSEEventData(raw, string(encoded))
	}
	// EOF may close the last event without the blank line an SSE client needs.
	if !bytes.HasSuffix(raw, []byte("\n\n")) && !bytes.HasSuffix(raw, []byte("\n\r\n")) {
		ending := sseLineTerminator(raw)
		if len(ending) == 0 {
			ending = []byte("\n\n")
		}
		raw = append(raw, ending...)
	}
	return raw, nil
}

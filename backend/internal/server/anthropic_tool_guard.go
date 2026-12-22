package server

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

func anthropicWebSearchRequested(req anthropicMessagesRequest) bool {
	tools, _ := anySlice(req.Raw["tools"])
	for _, raw := range tools {
		tool, _ := raw.(map[string]any)
		kind, _ := tool["type"].(string)
		if kind == "web_search" || strings.HasPrefix(kind, "web_search_") {
			return true
		}
	}
	return false
}

func webSearchUnavailable() error {
	return NewHTTPError(http.StatusBadRequest, "unsupported_tool", "Anthropic web_search requires a native route with web search enabled. Choose a compatible model or disable web_search.")
}

// A malformed tool response may still represent a billable operation. Do not
// replay it against another provider or include its arguments in diagnostics.
func invalidBridgeArguments() error {
	return &ProviderInvocationError{Err: NewHTTPError(http.StatusBadGateway, "provider_invalid_response", "Provider tool call arguments must contain one valid JSON object"), Disposition: ProviderErrorOutcomeUnknown}
}

func decodeBridgeArguments(arguments string) (map[string]any, error) {
	if strings.TrimSpace(arguments) == "" {
		return map[string]any{}, nil
	}
	var input map[string]any
	decoder := json.NewDecoder(strings.NewReader(arguments))
	decoder.UseNumber()
	if err := decoder.Decode(&input); err != nil || input == nil {
		return nil, invalidBridgeArguments()
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, invalidBridgeArguments()
	}
	return input, nil
}

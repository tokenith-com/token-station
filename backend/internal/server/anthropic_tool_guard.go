package server

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

// The function alias uses the flat Messages schema, not a nested OpenAI
// declaration. Never choose between competing names or input schemas.
func validateBridgeToolType(tool map[string]any) error {
	value, present := tool["type"]
	kind, ok := value.(string)
	if present && !ok {
		return NewHTTPError(http.StatusBadRequest, "invalid_tool", "tool type must be a string")
	}
	switch kind {
	case "", "custom":
		return nil
	case "function":
		_, nested := tool["function"]
		_, parameters := tool["parameters"]
		if nested || parameters {
			return NewHTTPError(http.StatusBadRequest, "invalid_tool", "Messages function tools require top-level name and input_schema, not function or parameters")
		}
		return nil
	default:
		return NewHTTPError(http.StatusBadRequest, "unsupported_tool", "This tool type requires a compatible native Anthropic route")
	}
}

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

// Chat web_search_options cannot enforce domain restrictions, search budgets,
// forced tool selection or mixed server/client tool semantics.
func canBridgeWebSearch(req anthropicMessagesRequest, provider Provider) bool {
	if provider.Type != ProviderOpenAICompatible || provider.Options["anthropic_web_search"] != "web_search_options" {
		return false
	}
	tools, _ := anySlice(req.Raw["tools"])
	if len(tools) != 1 {
		return false
	}
	tool, _ := tools[0].(map[string]any)
	if len(tool) != 2 || tool["name"] != "web_search" {
		return false
	}
	switch tool["type"] {
	case "web_search", "web_search_20250305", "web_search_20260209":
	default:
		return false
	}
	if raw := req.Raw["tool_choice"]; raw != nil {
		choice, _ := raw.(map[string]any)
		return len(choice) == 1 && choice["type"] == "auto"
	}
	return true
}

func webSearchUnavailable() error {
	return NewHTTPError(http.StatusBadRequest, "unsupported_tool", "This web_search request requires a search-capable route. Choose a compatible model or disable web_search.")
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

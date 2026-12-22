package server

import (
	"encoding/json"
	"net/http"
	"strings"
)

const contextLengthExceeded = "context_length_exceeded"

type contextLimitError struct {
	message string
	param   *string
}

// Never infer overflow from prose: clients may discard history and retry on
// this signal. Only accept an explicit provider error in a rejected request.
func parseContextLimitError(status int, data []byte) *contextLimitError {
	if status != http.StatusBadRequest {
		return nil
	}
	var body map[string]any
	if json.Unmarshal(data, &body) != nil {
		return nil
	}
	detail, _ := body["error"].(map[string]any)
	if detail["code"] != contextLengthExceeded {
		return nil
	}
	message, _ := detail["message"].(string)
	if strings.TrimSpace(message) == "" {
		message = "The input exceeds the model's context length. Reduce the input and try again."
	}
	limit := &contextLimitError{message: message}
	switch param, _ := detail["param"].(string); param {
	case "messages", "input", "instructions", "prompt", "max_tokens", "max_completion_tokens", "max_output_tokens":
		limit.param = &param
	}
	return limit
}

func (e *contextLimitError) payload() map[string]any {
	return map[string]any{
		"type": "invalid_request_error", "code": contextLengthExceeded,
		"message": e.message, "param": e.param,
	}
}

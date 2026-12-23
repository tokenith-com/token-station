package server

import (
	"encoding/json"
	"net/http"
)

// Snapshots can predate size diagnostics. Never infer a first attempt from
// forward_bytes: a restored transcript can also exceed the forwarding limit.
func copySizeDiagnosis(detail, fields map[string]any) {
	check, _ := fields["size_check"].(string)
	switch check {
	case "read", "forward":
		if fields["upstream_attempted"] == false {
			detail["before_upstream"] = true
		}
	case "history_replay":
	default:
		return
	}
	detail["size_check"] = check
	if source, _ := fields["limit_source"].(string); source == "gateway" || source == "model" {
		detail["limit_source"] = source
	}
	for _, key := range []string{"limit_bytes", "observed_min_bytes", "forward_bytes"} {
		if n, ok := fields[key].(float64); ok && n > 0 && n == float64(int64(n)) {
			detail[key] = int64(n)
		}
	}
	if images, ok := fields["inline_images"].(bool); ok {
		detail["inline_images"] = images
	}
}

// The compatible adapter stores a bounded JSON error as the message. Never
// pass arbitrary provider text or user-defined parameter paths to the summary.
func upstreamRejectionDetail(status int, message string) map[string]any {
	detail := map[string]any{"stage": "upstream_read", "upstream_code": "invalid_request", "message": "The upstream rejected the request"}
	if status == http.StatusRequestEntityTooLarge {
		detail["size_check"] = "upstream"
		detail["upstream_code"] = "request_too_large"
		detail["message"] = "The upstream rejected the request size"
		return detail
	}
	var body struct {
		Error struct {
			Code  string `json:"code"`
			Param string `json:"param"`
		} `json:"error"`
	}
	if (status != http.StatusBadRequest && status != http.StatusUnprocessableEntity) || len(message) > providerErrorBodyPrefix || json.Unmarshal([]byte(message), &body) != nil {
		return detail
	}
	switch code := body.Error.Code; code {
	case contextLengthExceeded:
		if status == http.StatusBadRequest {
			detail["upstream_code"] = code
		}
	case "unsupported_parameter", "unsupported_value", "invalid_parameter", "invalid_value", "invalid_type", "missing_required_parameter", "unknown_parameter":
		detail["upstream_code"] = code
	}
	summary := "The upstream rejected the request: " + detail["upstream_code"].(string)
	if param := body.Error.Param; param != "" && (param == "reasoning.effort" || param == "prompt" || jevKnownField(param) != "unknown") {
		detail["upstream_param"] = param
		summary += " (" + param + ")"
	}
	detail["message"] = summary
	return detail
}

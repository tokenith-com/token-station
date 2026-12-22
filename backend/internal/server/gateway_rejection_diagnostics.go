package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"gorm.io/gorm"
)

// Keep the admission sentinel and public response identical for absent and
// unauthorized models. Only the HTTP request that initiated admission owns this slot.
type admissionDiagnosticKey struct{}
type admissionDiagnostic struct{ reasons []string }

func admissionRequest(r *http.Request, tokens int64) *http.Request {
	ctx := r.Context()
	if budget, ok := ctx.Value(textBudgetKey{}).(textBudget); ok {
		budget.estimatedInput = max(tokens-outputTokenReservation(budget.requestedOutput), 0)
		ctx = context.WithValue(ctx, textBudgetKey{}, budget)
	}
	return r.WithContext(context.WithValue(ctx, admissionDiagnosticKey{}, &admissionDiagnostic{}))
}

func recordAccessDenial(ctx context.Context, reasons []string) error {
	if d, _ := ctx.Value(admissionDiagnosticKey{}).(*admissionDiagnostic); d != nil {
		d.reasons = reasons
	}
	return ErrModelNotAllowed
}

func unresolvedModelReason(tx *gorm.DB, name string, err error) string {
	switch AsHTTPError(err).Code {
	case "model_name_ambiguous":
		return "model_name_ambiguous"
	case "model_not_found":
		model, lookup := resolveModelRecord(tx, name, false)
		if lookup == nil && model.Status != StatusActive {
			return "model_disabled"
		}
		if lookup != nil && AsHTTPError(lookup).Code == "model_not_found" {
			return "model_missing"
		}
	}
	return "model_lookup_unavailable"
}

func rejectedCallPayload(r *http.Request, err error, requestID string) map[string]any {
	payload := auditErrorPayload(err, requestID)
	if errors.Is(err, ErrModelNotAllowed) {
		if d, _ := r.Context().Value(admissionDiagnosticKey{}).(*admissionDiagnostic); d != nil && len(d.reasons) > 0 {
			payload["access_denial_reasons"] = d.reasons
		}
	}
	return payload
}

// The member-safe error summary must never include internal authorization rules.
func adminAccessDenial(payload any, detail map[string]any) {
	record, ok := payload.(RequestPayloadLog)
	if !ok || detail == nil {
		return
	}
	var body struct {
		Reasons []string `json:"access_denial_reasons"`
	}
	if json.Unmarshal([]byte(record.ResponseBody), &body) != nil || len(body.Reasons) == 0 {
		return
	}
	detail["access_denial_reasons"] = body.Reasons
	detail["message"] = ErrModelNotAllowed.Message + ": " + strings.Join(body.Reasons, ", ")
}

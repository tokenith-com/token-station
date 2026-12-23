package server

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"time"

	"gorm.io/gorm"
)

type textBudgetKey struct{}
type textBudget struct {
	requestedOutput int64
	items           int
	toolResults     int
	estimatedInput  int64
}

func withTextBudget(ctx context.Context, output int64, items, tools int) context.Context {
	return context.WithValue(ctx, textBudgetKey{}, textBudget{requestedOutput: output, items: items, toolResults: tools})
}

func chatBudgetContext(ctx context.Context, req ChatCompletionRequest) context.Context {
	results := 0
	for _, m := range req.Messages {
		if m.Role == "tool" {
			results++
		}
	}
	return withTextBudget(ctx, req.requestedMaxTokens(), len(req.Messages), results)
}

func responsesBudgetContext(ctx context.Context, req ResponsesRequest) context.Context {
	items, _ := anySlice(req.Input)
	count, results := len(items), 0
	if _, ok := req.Input.(string); ok {
		count = 1
	}
	for _, raw := range items {
		item, _ := raw.(map[string]any)
		switch item["type"] {
		case "function_call_output", "custom_tool_call_output", "computer_call_output":
			results++
		}
	}
	return withTextBudget(ctx, int64(req.MaxTokens), count, results)
}

// These are admission estimates, not metering evidence. Never block a call
// or truncate history on the strength of a local tokenizer estimate.
func contextBudgetDetails(r *http.Request, model Model) map[string]any {
	details := map[string]any{"upstream_code": contextLengthExceeded}
	if model.ContextWindow > 0 {
		details["catalog_context_window"] = model.ContextWindow
	}
	if r.ContentLength >= 0 {
		details["content_length_bytes"] = r.ContentLength
	}
	if b, ok := r.Context().Value(textBudgetKey{}).(textBudget); ok {
		details["estimated_input_tokens"] = b.estimatedInput
		if b.requestedOutput > 0 {
			details["requested_output_tokens"] = b.requestedOutput
		}
		if b.items >= 0 {
			details["input_items"] = b.items
			details["tool_results"] = b.toolResults
		}
	}
	return details
}

const contextBurstCode = "context_length_exceeded_burst"

func (s *Server) failedCallPayload(r *http.Request, call CallContext, err error) map[string]any {
	return s.withContextDiagnostics(r, call, err, auditErrorPayload(err, call.RequestID))
}

func (s *Server) withContextDiagnostics(r *http.Request, call CallContext, err error, body map[string]any) map[string]any {
	if httpErr := AsHTTPError(err); httpErr == nil || httpErr.contextLimit == nil {
		return body
	}
	body["context_budget"] = contextBudgetDetails(r, call.Model)
	if call.RequestID != "" && call.Key.ID != "" && call.Model.Name != "" {
		if err := s.store.RecordContextOverflow(call.RequestID, call.Key.ID, call.Model.Name, time.Now().UTC()); err != nil {
			log.Printf("[tokenhub] could not record context overflow request=%s", call.RequestID)
		}
	}
	return body
}

// Use the shared database rather than a per-replica counter. Only structured
// rejections reach this path; general provider_invalid_request errors do not.
func (s *GormStore) RecordContextOverflow(requestID, keyID, model string, now time.Time) error {
	const action = "gateway.context_length_exceeded"
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.lockScopeForUpdate(tx, "context_overflow", keyID); err != nil {
			return err
		}
		var existing int64
		if err := tx.Model(&AuditEvent{}).Where("correlation_id = ? AND action = ?", requestID, action).Count(&existing).Error; err != nil || existing != 0 {
			return err
		}
		if err := tx.Create(&AuditEvent{ID: NewID("audit"), Action: action, Status: "failed", ResourceType: "api_key", ResourceID: keyID, CorrelationID: requestID, Message: model, CreatedAt: now}).Error; err != nil {
			return err
		}
		var recent []string
		if err := tx.Model(&AuditEvent{}).Where("resource_id = ? AND action = ? AND message = ? AND created_at > ?", keyID, action, model, now.Add(-time.Minute)).Limit(5).Pluck("id", &recent).Error; err != nil || len(recent) < 5 {
			return err
		}
		if err := tx.Model(&AlertEvent{}).Where("scope_type = ? AND scope_id = ? AND resource_id = ? AND code = ? AND created_at > ?", "api_key", keyID, model, contextBurstCode, now.Add(-5*time.Minute)).Count(&existing).Error; err != nil || existing != 0 {
			return err
		}
		return tx.Create(&AlertEvent{ID: NewID("alert"), ScopeType: "api_key", ScopeID: keyID, ResourceID: model, Severity: "warning", Code: contextBurstCode, Message: fmt.Sprintf("At least five context overflows in one minute for %s. Check history and output limits.", model), CreatedAt: now}).Error
	})
}

package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

// Only a single text value can cross the bridge without losing document
// metadata or introducing separators between distinct content blocks.
func bridgeDocumentText(block map[string]any) (string, bool) {
	source, _ := block["source"].(map[string]any)
	if len(block) != 2 {
		return "", false
	}
	switch source["type"] {
	case "text":
		media, _ := source["media_type"].(string)
		base, param, hasParam := strings.Cut(media, ";")
		if len(source) != 3 || !strings.EqualFold(strings.TrimSpace(base), "text/plain") ||
			(hasParam && !strings.EqualFold(strings.TrimSpace(param), "charset=utf-8")) {
			return "", false
		}
		text, ok := source["data"].(string)
		return text, ok
	case "content":
		if len(source) != 2 {
			return "", false
		}
		if text, ok := source["content"].(string); ok {
			return text, true
		}
		items, _ := source["content"].([]any)
		if len(items) == 1 {
			item, _ := items[0].(map[string]any)
			text, ok := item["text"].(string)
			return text, ok && len(item) == 2 && item["type"] == "text"
		}
	}
	return "", false
}

// Do not flatten documents with titles, citations or other semantics, or
// unrecognized structured content. Native routes can still carry them.
func bridgeToolResultBlocks(content any, codexNames map[string]string) ([]map[string]any, error) {
	blocks, err := anthropicContentBlocks(content)
	if err != nil {
		return nil, err
	}
	for i, block := range blocks {
		kind, _ := block["type"].(string)
		switch kind {
		case "text", "image":
			continue
		case "document":
			if text, ok := bridgeDocumentText(block); ok {
				blocks[i] = map[string]any{"type": "text", "text": text}
				continue
			}
		case "input_text", "output_text":
			if text, ok := block["text"].(string); ok && len(block) == 2 {
				blocks[i] = map[string]any{"type": "text", "text": text}
				continue
			}
		case "tool_reference":
			// A reference is a search result, never an instruction to invoke or register a tool.
			name, _ := block["tool_name"].(string)
			if mapped := codexNames[name]; mapped != "" {
				name = mapped
			}
			if len(block) == 2 && validateToolName(name) == nil {
				data, err := json.Marshal(map[string]string{"type": "tool_reference", "tool_name": name})
				if err != nil {
					return nil, err
				}
				blocks[i] = map[string]any{"type": "text", "text": string(data)}
				continue
			}
		case "search_result", "resource", "resource_link", "audio", "video", "file":
		default:
			kind = "unknown"
		}
		return nil, NewHTTPError(http.StatusBadRequest, "unsupported_tool_result", fmt.Sprintf("Tool result block %d (%s) cannot be converted. Use a native route or return text, a plain-text document or an image.", i, kind))
	}
	return blocks, nil
}

package server

import (
	"fmt"
	"net/http"
)

// Do not flatten documents with titles, citations or other semantics, or
// unrecognized structured content. Native routes can still carry them.
func bridgeToolResultBlocks(content any) ([]map[string]any, error) {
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
			source, ok := block["source"].(map[string]any)
			if ok && len(block) == 2 && len(source) == 3 && source["type"] == "text" && source["media_type"] == "text/plain" {
				if text, ok := source["data"].(string); ok {
					blocks[i] = map[string]any{"type": "text", "text": text}
					continue
				}
			}
		case "input_text", "output_text":
			if text, ok := block["text"].(string); ok && len(block) == 2 {
				blocks[i] = map[string]any{"type": "text", "text": text}
				continue
			}
		case "tool_reference", "search_result", "resource", "resource_link", "audio", "video", "file":
		default:
			kind = "unknown"
		}
		return nil, NewHTTPError(http.StatusBadRequest, "unsupported_tool_result", fmt.Sprintf("Tool result block %d (%s) cannot be converted. Use a native route or return text, a plain-text document or an image.", i, kind))
	}
	return blocks, nil
}

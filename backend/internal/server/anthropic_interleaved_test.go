package server

import (
	"strings"
	"testing"
)

func TestInterleavedThinkingStream(t *testing.T) {
	p := Provider{ID: "fixture", Options: map[string]string{reasoningContentOption: "true"}}
	var out strings.Builder
	c := newOpenAIAnthropicStreamConverter(&out, "public", 3, p)
	for i, payload := range []string{
		`{"choices":[{"delta":{"content":"start"}}]}`,
		`{"choices":[{"delta":{"reasoning_content":"first"}}]}`,
		`{"choices":[{"delta":{"reasoning_content":" part","content":"middle"}}]}`,
		`{"choices":[{"delta":{"reasoning_content":"second"}}]}`,
		`{"choices":[{"delta":{"content":"end"}}]}`,
		`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"read","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`,
		`{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":12,"total_tokens":22}}`,
		`[DONE]`,
	} {
		frame := "data: " + payload + "\n\n"
		for _, part := range []string{frame[:len(frame)/2], frame[len(frame)/2:]} {
			if _, err := c.Write([]byte(part)); err != nil {
				t.Fatal(err)
			}
		}
		if i == 0 && !strings.Contains(out.String(), `"text":"start"`) {
			t.Fatal("first text was buffered")
		}
	}
	if err := c.Finalize(c.usage); err != nil {
		t.Fatal(err)
	}
	var blocks []map[string]any
	var active map[string]any
	for _, event := range parsePlaygroundSSE(t, out.String()) {
		data := event.Data
		if strings.HasPrefix(event.Name, "content_block_") && data["index"] != float64(len(blocks)) {
			t.Fatalf("unexpected index at %s: %v", event.Name, data["index"])
		}
		switch event.Name {
		case "content_block_start":
			if active != nil {
				t.Fatal("overlapping content blocks")
			}
			active = data["content_block"].(map[string]any)
		case "content_block_delta":
			d := data["delta"].(map[string]any)
			for _, k := range []string{"thinking", "signature", "text"} {
				if v, ok := d[k].(string); ok {
					active[k] = active[k].(string) + v
				}
			}
		case "content_block_stop":
			blocks = append(blocks, active)
			active = nil
		}
	}
	if len(blocks) != 6 || active != nil || blocks[0]["text"] != "start" || blocks[2]["text"] != "middle" || blocks[4]["text"] != "end" || blocks[5]["id"] != "call-1" {
		t.Fatalf("unexpected block sequence: %+v", blocks)
	}
	replay, err := anthropicAssistantMessageToOpenAI(blocks, p)
	if err != nil || len(replay) != 1 || replay[0].ReasoningContent != "first partsecond" {
		t.Fatalf("thinking blocks did not replay independently: %+v %v", replay, err)
	}
	if c.usage.TotalTokens != 22 || strings.Count(out.String(), "event: message_stop") != 1 || strings.Count(out.String(), "event: message_start") != 1 {
		t.Fatal("unexpected message boundaries or token count")
	}
}

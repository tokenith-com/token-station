export type CodeLanguage = "curl" | "python" | "node";
export type APIStyle = "chat" | "responses" | "messages";
export type ToolStyle = "openai" | "claude";
const quote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;
const exportValue = (value: string) => /^[a-zA-Z0-9:/._-]+$/.test(value) ? `"${value}"` : quote(value);

export function apiExamples(baseURL: string, model: string, style: APIStyle): Record<CodeLanguage, string> {
  const endpoint = style === "chat" ? "chat/completions" : style === "responses" ? "responses" : "messages";
  const body = { model, ...(style === "responses" ? { input: "Hello, TokenStation" } : { ...(style === "messages" ? { max_tokens: 1024 } : {}), messages: [{ role: "user", content: "Hello, TokenStation" }] }) };
  const host = style === "messages" ? baseURL.replace(/\/v1\/?$/, "") : baseURL;
  const call = style === "chat" ? "chat.completions.create" : style === "messages" ? "messages.create" : "responses.create";
  const pythonArgs = Object.entries(body).map(([key, value]) => `    ${key}=json.loads(${JSON.stringify(JSON.stringify(value))}),`).join("\n");
  return {
    curl: `curl -X POST ${quote(`${baseURL}/${endpoint}`)} \\\n  -H "Authorization: Bearer $TOKENSTATION_API_KEY" \\\n${style === "messages" ? "  -H 'anthropic-version: 2023-06-01' \\\n" : ""}  -H 'Content-Type: application/json' \\\n  --data-binary ${quote(JSON.stringify(body, null, 2))}`,
    python: `import json\nimport os\n${style === "messages" ? "from anthropic import Anthropic" : "from openai import OpenAI"}\n\nclient = ${style === "messages" ? "Anthropic" : "OpenAI"}(\n    api_key=os.environ["TOKENSTATION_API_KEY"],\n    base_url=${JSON.stringify(host)},\n)\nresponse = client.${call}(\n${pythonArgs}\n)\nprint(response)`,
    node: `${style === "messages" ? 'import Anthropic from "@anthropic-ai/sdk";' : 'import OpenAI from "openai";'}\n\nconst client = new ${style === "messages" ? "Anthropic" : "OpenAI"}({\n  apiKey: process.env.TOKENSTATION_API_KEY,\n  baseURL: ${JSON.stringify(host)},\n});\nconst response = await client.${call}(${JSON.stringify(body, null, 2)});\nconsole.log(response);`,
  };
}

export function toolExamples(baseURL: string, model: string, style: ToolStyle): Record<CodeLanguage, string> {
  const env = style === "claude" ? {
    ANTHROPIC_BASE_URL: baseURL.replace(/\/v1\/?$/, ""), ANTHROPIC_AUTH_TOKEN: "${TOKENSTATION_API_KEY}", ANTHROPIC_MODEL: model,
  } : { OPENAI_API_KEY: "${TOKENSTATION_API_KEY}", OPENAI_BASE_URL: baseURL, OPENAI_MODEL: model };
  return {
    curl: Object.entries(env).map(([key, value]) => `export ${key}=${value === "${TOKENSTATION_API_KEY}" ? '"$TOKENSTATION_API_KEY"' : exportValue(value)}`).join("\n") + (style === "claude" ? "\n\nclaude" : "\n\n# Start an OpenAI-compatible AI tool in this shell."),
    node: JSON.stringify({ env }, null, 2), python: "",
  };
}

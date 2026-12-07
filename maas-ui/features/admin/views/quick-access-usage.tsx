import { Alert, FilterBar, Select } from "@/components/ui";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { type ApiContext, type Model } from "../core/types";
import { apiGatewayBaseURL } from "../domain/formatting";
import { accessEndpoint, accessModelType, accessOperationLabels, accessOperations } from "../domain/quick-access-models";
import { tx } from "../i18n/runtime";
import { GatewayCodeBlock } from "./gateway-docs-ui";
import { apiExamples, toolExamples, type APIStyle, type CodeLanguage, type ToolStyle } from "./quick-access-chat-examples";
import { operationExamples } from "./quick-access-examples";

export function UsageStep({ api, keyHint, model }: { api: ApiContext; keyHint: string; model: Model }) {
  const operations = accessOperations(model);
  const [operation, setOperation] = useState(operations[0] ?? "");
  const [mode, setMode] = useState<"api" | "tools">("api");
  const [toolStyle, setToolStyle] = useState<ToolStyle>(operations.includes("chat/completions") ? "openai" : "claude");
  const [language, setLanguage] = useState<CodeLanguage>("curl");
  const chat = accessModelType(model) === "chat";
  const tools = chat && (operations.includes("chat/completions") || operations.includes("messages"));
  const baseURL = apiGatewayBaseURL(api.baseURL);
  const style: APIStyle = operation === "chat/completions" ? "chat" : operation === "messages" ? "messages" : "responses";
  const examples = mode === "tools" ? toolExamples(baseURL, model.name, toolStyle)
    : chat ? apiExamples(baseURL, model.name, style) : operationExamples(baseURL, model, operation);
  return <div className="quick-access-usage-step">
    <FilterBar className="quick-access-usage-toolbar">
      <Select aria-label={tx("使用方式")} value={mode} onChange={event => {
        const nextMode = event.target.value === "tools" ? "tools" : "api";
        setMode(nextMode);
        if (nextMode === "tools") setLanguage("curl");
      }}>
        <option value="api">{tx("API 接入")}</option>
        {tools && <option value="tools">{tx("AI 工具接入")}</option>}
      </Select>
      {mode === "api" ? (
        <Select aria-label={tx("API 类型")} value={operation} onChange={event => setOperation(event.target.value)}>
          {operations.map(item => <option key={item} value={item}>{tx(accessOperationLabels[item])}</option>)}
        </Select>
      ) : (
        <Select aria-label={tx("AI 工具类型")} value={toolStyle} onChange={event => setToolStyle(event.target.value as ToolStyle)}>
          {operations.includes("chat/completions") && <option value="openai">{tx("OpenAI 兼容工具")}</option>}
          {operations.includes("messages") && <option value="claude">Claude Code</option>}
        </Select>
      )}
      <span>{tx("当前模型")} <code>{model.name}</code></span>
    </FilterBar>
    {mode === "api" ? <p><code>POST {accessEndpoint(operation, baseURL, model.name)}</code></p> : null}
    {!chat ? <p>{tx("此模型可通过 API 接入应用；第三方工具需支持对应接口。")}</p> : null}
    {operation === "audio/speech" ? <p>{tx("请按上游模型要求调整 voice 和音频格式；示例将音频保存为文件。")}</p> : null}
    {["images/generations", "images/edits", "images/variations"].includes(operation) ? <p>{tx("图片结果可能包含 URL、Base64 或任务 ID，请按实际响应获取图片。")}</p> : null}
    {operation === "videos/generations" ? <p>{tx("异步响应返回任务 ID 后，使用同一个 API Key 查询 GET /v1/tasks/{task_id}，直到任务完成或失败。")}</p> : null}
    {!chat && ["responses", "chat/completions", "gemini"].includes(operation) ? <p role="note">{tx("此接口的媒体参数由上游模型定义。以下为请求结构示例，请按供应商文档补充必需字段及任务查询参数。")}</p> : null}
    <Alert variant="info"><KeyRound size={15} /><span>{tx("示例使用环境变量保存完整 Key。当前凭证：")} <code>{keyHint}</code></span></Alert>
    <p>{tx("请使用已获所选模型权限的 API Key；可用接口不代表当前凭证已获授权或上游服务实时可用。")}</p>
    <div className="quick-access-code-shell">
      <FilterBar>
        <Select aria-label={tx("代码语言")} value={language} onChange={event => setLanguage(event.target.value as CodeLanguage)}>
          {(mode === "api" ? ["curl", "python", "node"] : ["curl", "node"]).map(item => (
            <option key={item} value={item}>{item === "curl" ? (mode === "api" ? "cURL" : tx("环境变量")) : item === "node" ? (mode === "api" ? "Node.js" : "JSON") : "Python"}</option>
          ))}
        </Select>
      </FilterBar>
      <GatewayCodeBlock code={examples[language]} />
    </div>
  </div>;
}

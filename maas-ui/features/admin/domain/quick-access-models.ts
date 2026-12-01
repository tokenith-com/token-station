import { type AppData, type Model } from "../core/types";
import { modelEndpointProtocols } from "./model-endpoints";

export const accessTypeLabels: Record<string, string> = {
  chat: "对话", embedding: "向量", rerank: "重排", image: "图像", audio: "音频", video: "视频", decision: "决策",
};
export const accessOperationLabels: Record<string, string> = {
  "chat/completions": "Chat Completions", responses: "Responses API", messages: "Anthropic Messages",
  embeddings: "文本向量", rerank: "文档重排", "images/generations": "图像生成", "images/edits": "图像编辑",
  "images/variations": "图像变体", "audio/speech": "语音合成", "audio/transcriptions": "音频转写",
  "audio/translations": "音频翻译", "videos/generations": "视频生成", systemone: "System One", gemini: "Gemini API",
};
const operationsByType: Record<string, string[]> = {
  chat: ["chat/completions", "responses", "messages"], embedding: ["embeddings"], rerank: ["rerank"],
  image: ["images/generations", "images/edits", "images/variations", "responses", "chat/completions", "gemini"],
  audio: ["audio/speech", "audio/transcriptions", "audio/translations", "responses", "chat/completions", "gemini"],
  video: ["videos/generations", "responses", "gemini"], decision: ["systemone"],
};
export function accessModelType(model: Model) { return model.modality || "chat"; }
export function accessOperations(model: Model): string[] {
  if (model.status !== "active" || model.metadata?.call_support === "unsupported") return [];
  const allowed = operationsByType[accessModelType(model)] ?? [];
  if (model.access_operations !== undefined) return allowed.filter(operation => model.access_operations?.includes(operation));
  // Older responses lack the projection. Explicit metadata wins; only legacy chat
  // and the unambiguous retrieval contracts have defaults.
  const declared = modelEndpointProtocols(model.metadata).map(value => value === "anthropic" ? "messages" : value);
  if (declared.length) return allowed.filter(operation => declared.includes(operation));
  if (accessModelType(model) === "chat") return allowed;
  if (["embedding", "rerank"].includes(model.modality)) return allowed;
  if (model.modality === "decision" && model.capabilities?.includes("systemone")) return ["systemone"];
  return [];
}
export function quickAccessModels(data: AppData) {
  return data.models.filter(model => accessOperations(model).length > 0).sort((a, b) => a.name.localeCompare(b.name));
}
export function accessEndpoint(operation: string, baseURL: string, model: string) {
  return operation === "gemini"
    ? `${baseURL.replace(/\/v1\/?$/, "")}/v1beta/models/${encodeURIComponent(model)}:generateContent`
    : `${baseURL}/${operation}`;
}

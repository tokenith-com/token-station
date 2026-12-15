import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyData } from "../domain/catalog";
import { type Model } from "../core/types";
import { accessModelType, accessOperations, quickAccessModels } from "../domain/quick-access-models";
import { QuickAccessView } from "./quick-access";
import { UsageStep } from "./quick-access-usage";
import { operationExamples } from "./quick-access-examples";
import { apiExamples, toolExamples } from "./quick-access-chat-examples";

const model = (modality: string, operations?: string[]): Model => ({ id: modality, name: `fixture-${modality}`, family: "test", status: "active", modality, access_operations: operations });
const operations = { chat: ["chat/completions", "messages"], embedding: ["embeddings"], rerank: ["rerank"], image: ["images/generations", "images/edits"], audio: ["audio/transcriptions"], video: ["videos/generations"], decision: ["systemone"] };
function setup() {
  const data = emptyData();
  data.models = Object.entries(operations).map(([type, ops]) => model(type, ops));
  data.keys = [{ id: "key", name: "Fixture key", project_id: "project", allowed_models: [], key_prefix: "sk-test", key_suffix: "1234", status: "active" }];
  const props = { api: { baseURL: "https://gateway.example.test", adminToken: "fixture" }, data, user: { id: "user", username: "fixture", name: "Fixture", email: "fixture@example.test", role: "user", status: "active" }, loading: false, onCreateKey: vi.fn(), onManageKeys: vi.fn() };
  return { data, props };
}

describe("quick access model capabilities", () => {
  it("switches API protocol tabs and updates request examples", () => {
    render(<UsageStep api={{ baseURL: "https://gateway.example.test", adminToken: "fixture" }} keyHint="masked" model={model("chat", ["chat/completions", "responses"])} />);
    const types = within(screen.getByRole("tablist", { name: "API 类型" }));
    expect(types.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByRole("combobox", { name: "API 类型" })).not.toBeInTheDocument();
    fireEvent.click(types.getByRole("tab", { name: "Responses API" }));
    expect(types.getByRole("tab", { name: "Responses API" })).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector("pre")?.textContent).toContain("/v1/responses");
    fireEvent.click(types.getByRole("tab", { name: "Chat Completions" }));
    expect(document.querySelector("pre")?.textContent).toContain("/v1/chat/completions");
  });
  it("uses modality rather than visual input and excludes unsupported operations", () => {
    const chat = { ...model("chat"), input_modalities: ["image"], metadata: { endpoints: "chat/completions" } };
    expect(accessModelType(chat)).toBe("chat");
    expect(accessOperations(chat)).toEqual(["chat/completions"]);
    expect(accessOperations(model("ocr", ["ocr"]))).toEqual([]);
    expect(accessOperations(model("audio", []))).toEqual([]);
    expect(accessOperations(model("audio"))).toEqual([]);
    expect(accessOperations({ ...model("chat"), metadata: { call_support: "unsupported" } })).toEqual([]);
    const data = emptyData(); data.models = [chat, model("ocr")];
    expect(quickAccessModels(data)).toEqual([chat]);
  });
  it("selects a visible type and resets tool mode when switching models", () => {
    const { props } = setup();
    render(<QuickAccessView {...props} />);
    const filters = within(screen.getByRole("tablist", { name: "模型能力筛选" }));
    fireEvent.click(filters.getByRole("tab", { name: "对话" }));
    expect(filters.getByRole("tab", { name: "对话" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("combobox", { name: "模型能力筛选" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "选择此模型并继续" }));
    fireEvent.click(screen.getByRole("tab", { name: "AI 工具接入" }));
    expect(screen.getByRole("tab", { name: "AI 工具接入" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("combobox", { name: "使用方式" })).not.toBeInTheDocument();
    expect(screen.getByText(/export OPENAI_API_KEY/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /选择模型/ }));
    fireEvent.click(screen.getByRole("tab", { name: "向量" }));
    fireEvent.click(screen.getByRole("button", { name: "选择此模型并继续" }));
    expect(within(screen.getByRole("tablist", { name: "使用方式" })).queryByRole("tab", { name: "AI 工具接入" })).not.toBeInTheDocument();
    expect(document.querySelector("pre")?.textContent).toContain("/v1/embeddings");
  });
  it("prevents confirmation of a hidden search result", () => {
    const { props } = setup(); render(<QuickAccessView {...props} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索模型" }), { target: { value: "no-match" } });
    expect(screen.getByRole("button", { name: "选择此模型并继续" })).toBeDisabled();
    expect(within(screen.getByRole("listbox", { name: "可用模型" })).queryAllByRole("option")).toHaveLength(0);
  });
  it("invalidates a confirmed model when operations disappear", () => {
    const { props, data } = setup(); const view = render(<QuickAccessView {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "选择此模型并继续" }));
    view.rerender(<QuickAccessView {...props} data={{ ...data, models: [] }} />);
    expect(document.querySelector("pre")).toBeNull();
  });
});
describe("quick access request examples", () => {
  it("covers all non-chat contracts and file handling", () => {
    for (const [type, ops] of Object.entries(operations).filter(([type]) => type !== "chat")) {
      for (const operation of ops) for (const code of Object.values(operationExamples("https://gateway.example.test/v1", model(type), operation))) {
        expect(code).toContain("fixture-"); expect(code).toContain("TOKENSTATION_API_KEY");
      }
    }
    const transcription = operationExamples("https://gateway.example.test/v1", model("audio"), "audio/transcriptions");
    expect(transcription.curl).toContain("file=@sample.wav");
    expect(transcription.python).toContain("files=");
    expect(transcription.node).toContain("FormData");
    expect(operationExamples("https://gateway.example.test/v1", model("audio"), "audio/speech").node).toContain("writeFile");
  });
  it("escapes arbitrary model IDs in executable examples", () => {
    const name = 'test"; $(touch /tmp/not-executed) `id`\n';
    const example = apiExamples("https://gateway.example.test/v1", name, "chat");
    expect(example.node).toContain(JSON.stringify(name));
    expect(example.python).toContain("json.loads(");
    const tools = toolExamples("https://gateway.example.test/v1", name, "openai");
    expect(JSON.parse(tools.node).env.OPENAI_MODEL).toBe(name);
    expect(tools.curl).toContain("export OPENAI_MODEL='");
  });
});

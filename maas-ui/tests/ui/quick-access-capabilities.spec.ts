import { capture, expect, test } from "./harness";
import { model, project, user } from "./fixtures/shell";

const operations = { chat: ["chat/completions", "responses", "messages"], embedding: ["embeddings"], rerank: ["rerank"], image: ["images/generations", "images/edits"], audio: ["audio/speech", "audio/transcriptions", "audio/translations"], video: ["videos/generations"], decision: ["systemone"] };
const labels = { chat: "对话", embedding: "向量", rerank: "重排", image: "图像", audio: "音频", video: "视频", decision: "决策" };
test.use({ sessionUser: { ...user, role: "team_leader", team_id: "team_quick_access" } });
for (const mobile of [false, true]) test(`quick-access-capabilities: ${mobile ? "mobile" : "desktop"} selects supported model APIs`, async ({ page, api }, info) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const models = [...Object.entries(operations).map(([type, ops]) => ({ ...model, id: type, name: `fixture-${type}`, modality: type, access_operations: ops })), { ...model, id: "ocr", name: "fixture-ocr", modality: "ocr", access_operations: [] }];
  api.replaceResponse("GET", "/api/admin/models", { data: models });
  api.replaceResponse("GET", "/api/admin/overview", { summary: {}, projects: [project], models, providers: [], provider_resources: [], alerts: [] });
  api.respond("GET", "/api/admin/resources/project-members", { data: [] });
  api.respond("GET", "/api/admin/teams/team_quick_access/wallet", { wallet: { team_id: "team_quick_access", balance_micros: 0 }, currency: "CNY", paid_calls_enabled: false });
  api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [{ id: "fixture-key", name: "Fixture key", project_id: project.id, owner_user_id: user.id, key_prefix: "sk-fixture", key_suffix: "1234", status: "active" }] } }), query => { expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "1000", limit: "1000" }); });
  api.define("GET", "/api/admin/audit/requests", () => ({ json: { data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 }, summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 } } }), query => { expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "20", status: "all", q: "" }); });
  await page.goto("/gateway/");
  await expect(page.locator(".quick-access").getByRole("heading", { level: 1 })).toHaveCount(0);
  await expect(page.getByText("完成以下配置后，即可使用项目 API Key 调用已授权的模型服务。", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("option", { name: /fixture-ocr/ })).toHaveCount(0);
  await page.getByRole("tablist", { name: "模型能力筛选" }).scrollIntoViewIfNeeded();
  await capture(page, info, page.locator(".quick-access-model-step"), `quick-access-types-${mobile ? "mobile" : "desktop"}`, "模型接入：按管理员配置的能力筛选", "viewport");
  for (const [type, label] of Object.entries(labels)) {
    const filter = page.getByRole("tablist", { name: "模型能力筛选" });
    await expect(page.getByRole("combobox", { name: "模型能力筛选" })).toHaveCount(0);
    await filter.getByRole("tab", { name: label, exact: true }).click();
    await expect(filter.getByRole("tab", { name: label, exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("listbox", { name: "可用模型" }).getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("listbox", { name: "可用模型" }).getByRole("option")).toContainText(`fixture-${type}`);
    await page.getByRole("button", { name: "选择此模型并继续" }).click();
    const modes = page.getByRole("tablist", { name: "使用方式" });
    await expect(modes.getByRole("tab", { name: "API 接入", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("combobox", { name: "使用方式" })).toHaveCount(0);
    if (type === "chat") {
      const toolTab = modes.getByRole("tab", { name: "AI 工具接入", exact: true });
      await toolTab.click();
      await expect(toolTab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("combobox", { name: "AI 工具类型" })).toBeVisible();
      await capture(page, info, page.locator(".quick-access-usage-step"), `quick-access-tools-tabs-${mobile ? "mobile" : "desktop"}`, "接口文档：使用方式标签切换", "viewport");
      await modes.getByRole("tab", { name: "API 接入", exact: true }).click();
    }
    const code = page.locator(".quick-access pre");
    const apiTypes = page.getByRole("tablist", { name: "API 类型" });
    await expect(apiTypes.getByRole("tab")).toHaveCount(operations[type as keyof typeof operations].length);
    await expect(page.getByRole("combobox", { name: "API 类型" })).toHaveCount(0);
    if (type === "chat") {
      await apiTypes.getByRole("tab", { name: "Responses API", exact: true }).click();
      await expect(code).toContainText("/v1/responses");
      await capture(page, info, page.locator(".quick-access-usage-step"), `quick-access-api-tabs-${mobile ? "mobile" : "desktop"}`, "接口文档：API 类型标签切换", "viewport");
      await apiTypes.getByRole("tab", { name: "Chat Completions", exact: true }).click();
    }
    await expect(code).toContainText(`/v1/${operations[type as keyof typeof operations][0]}`);
    await page.getByRole("combobox", { name: "代码语言" }).selectOption("python");
    await expect(code).toContainText("TOKENSTATION_API_KEY");
    if (type !== "chat") await expect(page.getByRole("tab", { name: "AI 工具接入", exact: true })).toHaveCount(0);
    if (type === "audio") {
      await page.getByRole("tablist", { name: "API 类型" }).getByRole("tab", { name: "音频转写", exact: true }).click();
      await expect(code).toContainText('"sample.wav"');
      await page.getByRole("combobox", { name: "代码语言" }).selectOption("node");
      await expect(code).toContainText("FormData");
      await page.locator(".quick-access-usage-step").scrollIntoViewIfNeeded();
      await capture(page, info, page.locator(".quick-access-usage-step"), `quick-access-audio-${mobile ? "mobile" : "desktop"}`, "音频模型：对应接口和文件上传示例", "viewport");
    }
    await page.getByRole("button", { name: /选择模型/ }).click();
  }
});

import { capture, expect, test } from "./harness";
import { model, project, user } from "./fixtures/shell";

const operations = { chat: ["chat/completions", "messages"], embedding: ["embeddings"], rerank: ["rerank"], image: ["images/generations", "images/edits"], audio: ["audio/speech", "audio/transcriptions", "audio/translations"], video: ["videos/generations"], decision: ["systemone"] };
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
  await expect(page.getByRole("option", { name: /fixture-ocr/ })).toHaveCount(0);
  await page.getByRole("group", { name: "模型能力筛选" }).scrollIntoViewIfNeeded();
  await capture(page, info, page.locator(".quick-access-model-step"), `quick-access-types-${mobile ? "mobile" : "desktop"}`, "模型接入：按管理员配置的能力筛选", "viewport");
  for (const [type, label] of Object.entries(labels)) {
    const filter = page.getByRole("group", { name: "模型能力筛选" });
    await filter.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).toContainText(`fixture-${type}`);
    await page.getByRole("button", { name: "选择此模型并继续" }).click();
    const code = page.locator(".quick-access pre");
    await expect(code).toContainText(`/v1/${operations[type as keyof typeof operations][0]}`);
    await page.getByRole("tab", { name: "Python", exact: true }).click();
    await expect(code).toContainText("TOKENSTATION_API_KEY");
    if (type !== "chat") await expect(page.getByRole("tab", { name: "AI 工具接入", exact: true })).toHaveCount(0);
    if (type === "audio") {
      await page.getByRole("button", { name: "音频转写", exact: true }).click();
      await expect(code).toContainText('"sample.wav"');
      await page.getByRole("tab", { name: "Node.js", exact: true }).click();
      await expect(code).toContainText("FormData");
      await page.locator(".quick-access-usage-step").scrollIntoViewIfNeeded();
      await capture(page, info, page.locator(".quick-access-usage-step"), `quick-access-audio-${mobile ? "mobile" : "desktop"}`, "音频模型：对应接口和文件上传示例", "viewport");
    }
    await page.getByRole("button", { name: /选择模型/ }).click();
  }
});

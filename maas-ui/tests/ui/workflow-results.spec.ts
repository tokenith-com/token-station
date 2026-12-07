import { expect, test } from "./harness";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { personalOperators, teamOperator } from "./fixtures/role-accounts";
import { fixedTime, model, project, user } from "./fixtures/shell";

test("the routing simulator returns selected and rejected candidates for the chosen key", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const key = { id: "simulate-key", name: "Simulation key", project_id: project.id, status: "active", key_prefix: "sk_test", key_suffix: "test" };
  api.replaceResponse("GET", "/api/admin/api-keys", { data: [key] });
  api.define("POST", "/api/admin/routing-policies/simulate", ({ body }) => {
    expect(body).toEqual({ project_id: project.id, api_key_id: key.id, model: model.name });
    return { json: {
      effective_policy: { id: "selected-policy", name: "Simulation fixture policy", scope: "project", priority: 1 },
      access_allowed: true, selected_route_id: "selected-browser-route",
      candidates: [
        { route_id: "selected-browser-route", provider_id: "eligible-provider", provider_model: "upstream-A", allowed: true, reasons: ["eligible"] },
        { route_id: "excluded-browser-route", provider_id: "blocked-provider", provider_model: "upstream-B", allowed: false, reasons: ["provider_not_allowed"] },
      ],
    } };
  });
  await page.goto("/routing-policies/");
  await page.getByRole("combobox", { name: "API Key", exact: true }).selectOption(key.id);
  await page.getByRole("button", { name: "运行模拟", exact: true }).click();
  await expect(page.getByText(/Simulation fixture policy/)).toBeVisible();
  await expect(page.getByText(/最终路由selected-browser-route/)).toBeVisible();
  await expect(page.getByText("Provider 不在允许列表", { exact: true })).toBeVisible();
});

for (const operator of [user, teamOperator, ...personalOperators]) {
  test.describe(`streamed chat as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("sends, regenerates and clears the conversation", async ({ api, page }) => {
      const key = { id: "stream-own-key", name: "Stream fixture key", project_id: project.id,
        owner_user_id: operator.id, status: "active", allowed_models: [model.name] };
      installMenuPatrolReads(api, operator, [key]);
      api.replaceResponse("GET", "/api/admin/routing-rules", { data: [{
        id: "stream-route", model_name: model.name, provider_id: "stream-provider", provider_model: "upstream-chat", status: "active",
      }] });
      api.replaceResponse("GET", "/api/admin/providers", { data: [{
        id: "stream-provider", name: "Stream provider", status: "active", type: "mock", healthy: true,
      }] });
      let generated = 0;
      api.define("POST", "/api/admin/playground/chat/stream", ({ body }) => {
        expect(body).toMatchObject({ api_key_id: key.id, model: model.name, messages: expect.arrayContaining([{ role: "user", content: "Browser stream prompt" }]) });
        const requestID = `request-stream-${++generated}`;
        const events = [
          { type: "started", request_id: requestID, started_at: fixedTime },
          { type: "delta", delta: "Stream result ", received_at: fixedTime },
          { type: "delta", delta: String(generated), received_at: fixedTime },
          { type: "completed", request_id: requestID },
        ];
        return { contentType: "text/event-stream", body: events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") };
      });
      await page.goto("/playground/");
      await page.getByRole("textbox", { name: "消息", exact: true }).fill("Browser stream prompt");
      await page.getByTitle("发送", { exact: true }).click();
      await expect(page.getByText("Stream result 1", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "重跑", exact: true }).click();
      await expect(page.getByText("Stream result 2", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "清空历史", exact: true }).click();
      await expect(page.getByText("Stream result 2", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Browser stream prompt", { exact: true })).toHaveCount(0);
    });
  });
}

test("billing reads the stored evidence for the supplied request ID", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  api.respond("GET", "/api/admin/billing/evidence/evidence-fixture-42", {
    request_id: "evidence-fixture-42", amount: "0.125", currency: "USD", rate_card_id: "rate-fixture-1",
  });
  await page.goto("/billing/");
  await page.getByRole("tab", { name: "计费管理", exact: true }).click();
  const lookup = page.getByRole("button", { name: "读取计费证据", exact: true });
  await expect(lookup).toBeDisabled();
  await page.getByRole("textbox", { name: "请求 ID", exact: true }).fill("evidence-fixture-42");
  await lookup.click();
  const evidence = page.locator(".rate-card-form pre");
  await expect(evidence).toContainText('"amount": "0.125"');
  await expect(evidence).toContainText('"rate_card_id": "rate-fixture-1"');
});

test("a recharge plan can be added and removed across independent reads", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  type Plan = { id: string; name: string; amount_fen: number; disabled: boolean };
  const initial: Plan = { id: "existing", name: "Existing plan", amount_fen: 1000, disabled: false };
  let plans = [initial];
  const path = "/api/admin/recharge/settings";
  api.define("GET", path, () => ({ json: { plans, custom_enabled: false, min_fen: 100, max_fen: 5000000 } }));
  api.define("PUT", path, ({ body }) => {
    const draft = body as { plans: Plan[] };
    const expected = plans.length === 1 ? [initial, { id: expect.any(String), name: "Temporary plan", amount_fen: 2550, disabled: false }] : [initial];
    expect(draft.plans).toEqual(expected);
    plans = draft.plans;
    return { json: body };
  });
  await page.goto("/billing/");
  const tab = page.getByRole("tab", { name: "充值设置", exact: true });
  await tab.click();
  const table = page.getByRole("table", { name: "充值档位" });
  const names = table.getByRole("textbox", { name: "档位名称", exact: true });
  const save = page.getByRole("button", { name: "保存充值设置", exact: true });
  await expect(names).toHaveCount(1);
  await page.getByRole("button", { name: "新增充值档位", exact: true }).click();
  await names.last().fill("Temporary plan");
  await table.getByRole("spinbutton", { name: "金额（元）", exact: true }).last().fill("25.5");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "充值设置已保存" })).toBeVisible();
  await page.reload();
  await tab.click();
  await expect(names.last()).toHaveValue("Temporary plan");
  await table.getByRole("row").last().getByRole("button", { name: "删除", exact: true }).click();
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "充值设置已保存" })).toBeVisible();
  await page.reload();
  await tab.click();
  await expect(names).toHaveCount(1);
  await expect(names.first()).toHaveValue(initial.name);
});

test("taking a model offline and publishing it again preserves its provider mapping", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const external = { ...model, name: "publication-patrol-model", status: "active", metadata: { directory_role: "external" } };
  const provider = { id: "publication-patrol-provider", name: "Publication Patrol Provider", status: "active", healthy: true, type: "mock" };
  const routing = { id: "publication-patrol-route", model_name: external.name, provider_id: provider.id, provider_model: "original-upstream", status: "active" };
  api.replaceResponse("GET", "/api/admin/models", { data: [external] });
  api.replaceResponse("GET", "/api/admin/providers", { data: [provider] });
  api.replaceResponse("GET", "/api/admin/routing-rules", { data: [routing] });
  let status = "active";
  api.define("PATCH", `/api/admin/models/${external.name}`, ({ body }) => {
    expect(body).toMatchObject({ name: external.name, status: status === "active" ? "disabled" : "active" });
    status = (body as { status: string }).status;
    const changed = { ...external, status };
    api.replaceResponse("GET", "/api/admin/models", { data: [changed] });
    return { json: changed };
  });
  await page.goto("/models/");
  await page.getByRole("combobox", { name: "展示方式" }).selectOption("table");
  const filter = page.getByRole("combobox", { name: "发布状态" });
  await filter.selectOption("all");
  const row = page.getByRole("row").filter({ hasText: external.name });
  await expect(row).toContainText("已发布");
  await row.getByRole("button", { name: "下线", exact: true }).click();
  await expect(row).toContainText("已下线");
  await filter.selectOption("published");
  await expect(row).toHaveCount(0);
  await filter.selectOption("disabled");
  await expect(row).toContainText("original-upstream");
  await row.getByRole("button", { name: "发布", exact: true }).click();
  await expect(row).toHaveCount(0);
  await filter.selectOption("published");
  await expect(row).toContainText("已发布");
  await expect(row).toContainText("original-upstream");
  expect(api.calls.filter(call => call.method !== "GET").map(call => call.path)).toEqual([
    `/api/admin/models/${external.name}`, `/api/admin/models/${external.name}`,
  ]);
});

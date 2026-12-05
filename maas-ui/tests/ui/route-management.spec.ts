import { expectCompactFilterGaps, expectFilterRow, expectRowAction } from "./shared-layout";
import type { Model, ModelRoute, ModelRoutePolicy, Provider, ProviderModel } from "../../features/admin/core/types";
import { test, expect, capture } from "./harness";
import { model, project, shellResponses, installModelDirectoryReads } from "./fixtures/shell";
import type { MockAPI } from "./network";

const unmapped: Model = { ...model, id: "mdl_ui_unmapped", name: "ui-unmapped-model" };
const provider: Provider = { id: "prv_ui_route", name: "UI Route Provider", type: "mock", priority: 1, healthy: true, status: "active" };
const route: ModelRoute = { id: "route_ui_edit", model_name: model.name, provider_id: provider.id, provider_model: "ui-upstream", priority: 1, weight: 100, quality_score: 50, cost_score: 50, strategy: "priority_weighted", status: "active", project_scope: "include", project_ids: [project.id], tags: ["retained"], sticky_session: true };
const providerModel: ProviderModel = { id: "pm_ui_route", provider_id: provider.id, upstream_model: route.provider_model, status: "active" };

function installRouteFixtures(api: MockAPI) {
  const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
  api.replaceResponse("GET", "/api/admin/overview", { ...overview, providers: [provider], models: [model, unmapped] });
  installModelDirectoryReads(api, [model, unmapped], [provider], ["providers", "provider-adapters", "plugins", "plugin-ui-manifest", "plugin-actions"]);
  api.replaceResponse("GET", "/api/admin/provider-models", { data: [providerModel] });
  api.respond("GET", "/api/admin/providers", { data: [provider] });
  api.respond("GET", "/api/admin/routing-rules", { data: [route] });
  for (const path of ["provider-resources", "plugins", "provider-adapters", "plugin-ui-manifest", "plugin-actions", "plugin-background-jobs", "provider-catalog"]) api.respond("GET", `/api/admin/${path}`, { data: [] });
}

test("route-management nested-editor-focus-and-save-failure", async ({ page, api }, testInfo) => {
  installRouteFixtures(api);
  api.define("PATCH", `/api/admin/routing-rules/${route.id}`, input => {
    expect(input.body).toMatchObject({ weight: 25, project_scope: "include", project_ids: [project.id], tags: ["retained"], sticky_session: true });
    return { status: 500, json: { error: { message: "Synthetic route save failed" } } };
  });
  await page.goto("/routes");
  const configure = page.getByRole("button", { name: `配置路由：${model.name}`, exact: true });
  await expectRowAction(configure);
  await configure.click();
  const parent = page.getByRole("dialog", { name: "配置模型路由", exact: true });
  const edit = parent.getByRole("button", { name: "编辑", exact: true });
  await edit.focus();
  await page.keyboard.press("Enter");
  const child = page.getByRole("dialog", { name: "路由策略", exact: true });
  await expect(child).toBeFocused();
  await child.getByRole("button", { name: "保存", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(child.getByTitle("关闭", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(child).toHaveCount(0);
  await expect(parent).toBeVisible();
  await expect(edit).toBeFocused();
  await page.keyboard.press("Enter");
  await child.getByRole("spinbutton", { name: /^流量权重/ }).fill("25");
  await child.getByRole("button", { name: "保存", exact: true }).click();
  await expect(child.getByRole("alert")).toHaveText("Synthetic route save failed");
  await expect(parent.getByRole("alert")).toHaveCount(0);
  await expect(child.getByRole("spinbutton", { name: /^流量权重/ })).toHaveValue("25");
  await capture(page, testInfo, child, "route-management-child-error", "线路编辑：保存失败保留参数并在当前弹窗显示错误", "viewport");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("dialog", { name: "放弃路由更改？", exact: true });
  await expect(discard).toBeFocused();
  await discard.getByRole("button", { name: "取消", exact: true }).click();
  await expect(child.getByRole("spinbutton", { name: /^流量权重/ })).toHaveValue("25");
  await child.getByTitle("关闭", { exact: true }).click();
  await discard.getByRole("button", { name: "放弃更改", exact: true }).click();
  await expect(child).toHaveCount(0);
  await expect(edit).toBeFocused();
  const add = parent.getByRole("button", { name: "添加线路", exact: true });
  await add.click();
  const create = page.getByRole("dialog", { name: `添加线路 · ${model.name}`, exact: true });
  await expect(create).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(create).toHaveCount(0);
  await expect(add).toBeFocused();
  await parent.getByRole("combobox", { name: "模型路由策略" }).selectOption("balanced");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = (await parent.boundingBox())!;
    for (const name of ["权重", "质量", "成本"]) {
      const input = parent.getByRole("spinbutton", { name, exact: true });
      const [field, label] = await Promise.all([input.boundingBox(), input.locator("xpath=preceding-sibling::span").boundingBox()]);
      expect(field!.x).toBeGreaterThan(label!.x + label!.width);
      expect(Math.abs(field!.y + field!.height / 2 - label!.y - label!.height / 2)).toBeLessThanOrEqual(1);
      expect(field!.x + field!.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    }
  }
});

test("route-management filters and pages, then reloads a successfully edited route", async ({ page, api }) => {
  installRouteFixtures(api);
  const models = Array.from({ length: 22 }, (_, index) => {
    const name = `patrol-route-${String(index + 1).padStart(2, "0")}`;
    return { ...unmapped, name, id: name };
  });
  const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
  api.replaceResponse("GET", "/api/admin/overview", { ...overview, providers: [provider], models });
  api.replaceResponse("GET", "/api/admin/models", { data: models });
  const editedModel = models[21];
  const original = { ...route, model_name: editedModel.name };
  api.replaceResponse("GET", "/api/admin/routing-rules", { data: [original] });
  api.define("PATCH", `/api/admin/routing-rules/${original.id}`, ({ body }) => {
    expect(body).toMatchObject({
      weight: 35, project_scope: "include", project_ids: [project.id], sticky_session: true,
    });
    const updated = { ...original, weight: 35 };
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: [updated] });
    return { json: updated };
  });

  await page.goto("/routes/");
  const scope = page.getByRole("combobox", { name: "路由显示范围" });
  await scope.selectOption("all");
  const configure = (item: Model) => page.getByRole("button", { name: `配置路由：${item.name}`, exact: true });
  const next = page.getByRole("button", { name: "下一页", exact: true });
  const lastUnconfigured = models[20];
  await expect(configure(models[0])).toBeVisible();
  await expect(configure(lastUnconfigured)).toHaveCount(0);
  await next.click();
  await expect(configure(lastUnconfigured)).toBeVisible();
  await expect(configure(editedModel)).toHaveCount(0);
  const search = page.getByPlaceholder("搜索模型或 Provider");
  await search.fill(models[0].name);
  await expect(configure(models[0])).toBeVisible();
  await expect(configure(editedModel)).toHaveCount(0);
  await expect(page.getByText("第 1-1 条，共 1 条", { exact: true })).toBeVisible();
  await expect(page.getByText(/条启用线路/)).toHaveCount(0);
  await expect(next).toBeDisabled();
  await search.fill("");
  await scope.selectOption("configured");
  await expect(configure(models[0])).toHaveCount(0);
  await configure(editedModel).click();
  const parent = page.getByRole("dialog", { name: "配置模型路由", exact: true });
  const editor = page.getByRole("dialog", { name: "路由策略", exact: true });
  const weight = editor.getByRole("spinbutton", { name: /^流量权重/ });
  await parent.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(weight).toHaveValue("100");
  await weight.fill("35");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await configure(editedModel).click();
  await parent.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(weight).toHaveValue("35");
});

test("route-management drags sequential failover routes and reloads the saved order", async ({ page, api }) => {
  installRouteFixtures(api);
  const first = { ...route, strategy: "priority_only", provider_model: "first-upstream" };
  const second = { ...first, id: "route_ui_second", priority: 2, provider_model: "second-upstream" };
  api.replaceResponse("GET", "/api/admin/routing-rules", { data: [first, second] });
  api.define("PATCH", `/api/admin/model-routing-policies/${model.name}`, ({ body }) => {
    expect(body).toEqual({ strategy: "priority_only", routes: [
      { route_id: second.id, weight: 100, quality_score: 50, cost_score: 50 },
      { route_id: first.id, weight: 100, quality_score: 50, cost_score: 50 },
    ] });
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: [{ ...second, priority: 1 }, { ...first, priority: 2 }] });
    return { json: body };
  });
  await page.goto("/routes/");
  const configure = page.getByRole("button", { name: `配置路由：${model.name}`, exact: true });
  const dialog = page.getByRole("dialog", { name: "配置模型路由", exact: true });
  const rows = dialog.locator(".route-policy-row");
  await configure.click();
  await expect(rows.first()).toContainText("first-upstream");
  const target = rows.filter({ hasText: "first-upstream" });
  const source = rows.filter({ hasText: "second-upstream" }).getByTitle("拖动调整调用顺序", { exact: true });
  await source.dragTo(target);
  await expect(rows.first()).toContainText("second-upstream");
  await page.reload();
  await configure.click();
  await expect(rows.first()).toContainText("second-upstream");
  await expect(rows.last()).toContainText("first-upstream");
  expect(api.calls.filter(call => call.method === "PATCH")).toHaveLength(1);
});

test("route-management opens-unmapped-model-from-directory", async ({ page, api }, testInfo) => {
  installRouteFixtures(api);
  api.define("POST", "/api/admin/routing-rules", input => {
    expect(input.body).toMatchObject({ model_name: unmapped.name, provider_id: provider.id, provider_model: route.provider_model, weight: 100, priority: 1, strategy: "priority_weighted", project_scope: "all", project_ids: [], sticky_session: false, status: "active" });
    const created = { ...route, id: "route_ui_created", model_name: unmapped.name, project_scope: "all", project_ids: [], tags: [], sticky_session: false };
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: [route, created] });
    return { json: created };
  });
  await page.goto("/models");
  const directory = page.getByRole("region", { name: "对外模型目录", exact: true });
  await expect(directory.getByRole("heading", { name: "对外模型目录", exact: true })).toHaveCount(0);
  await expect(directory.getByText("这里的模型和价格面向客户端统一生效，不随实际命中的 Provider 改变。", { exact: true })).toHaveCount(0);
  await expect(directory.locator('[data-ui="filter-bar"]').getByRole("button", { name: "新建对外模型" })).toBeVisible();
  await expectFilterRow(
    page.getByRole("combobox", { name: "发布状态" }),
    page.getByPlaceholder("搜索对外模型、Provider 或上游模型"),
  );
  await page.locator("select[data-layout-switch]").selectOption("table");
  await page.getByRole("combobox", { name: "发布状态" }).selectOption("draft");
  const row = page.getByRole("row").filter({ hasText: unmapped.name });
  await row.getByRole("button", { name: `路由策略：${unmapped.name}`, exact: true }).click();
  await expect(page).toHaveURL(/\/routes\/\?model=ui-unmapped-model$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "模型路由规则", exact: true })).toHaveCount(0);
  await expectFilterRow(
    page.getByRole("combobox", { name: "路由显示范围" }),
    page.getByPlaceholder("搜索模型或 Provider"),
  );
  await expectCompactFilterGaps(page.locator('.route-management [data-ui="filter-bar"]'), 3);
  await expect(page.getByRole("combobox", { name: "路由显示范围" })).toHaveValue("all");
  await expect(page.getByRole("row").filter({ hasText: unmapped.name })).toBeVisible();
  await page.getByRole("button", { name: `配置路由：${unmapped.name}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "配置模型路由", exact: true });
  await expect(dialog.getByRole("heading", { name: unmapped.name, exact: true })).toBeVisible();
  await expect(dialog.getByText("该统一模型还没有 Provider 线路")).toBeVisible();
  await capture(page, testInfo, dialog, "route-management-unmapped-model", "从待映射模型进入路由后可直接添加线路");
  await dialog.getByRole("button", { name: "添加线路", exact: true }).click();
  const child = page.getByRole("dialog", { name: `添加线路 · ${unmapped.name}`, exact: true });
  await expect(child).toBeFocused();
  await expect(child.getByRole("combobox", { name: /^模型目录模型/ })).toHaveCount(0);
  await child.getByRole("combobox", { name: /^Provider 模型/ }).selectOption(route.provider_model);
  await child.getByRole("button", { name: "添加路由", exact: true }).click();
  await expect(child).toHaveCount(0);
  await expect(dialog.getByText(route.provider_model, { exact: true })).toBeVisible();
});

test("route-management last-route-deletion", async ({ page, api }, testInfo) => {
  installRouteFixtures(api);
  const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
  api.replaceResponse("GET", "/api/admin/overview", { ...overview, providers: [provider], models: [unmapped, model] });
  api.replaceResponse("GET", "/api/admin/models", { data: [unmapped, model] });
  api.define("DELETE", `/api/admin/routing-rules/${route.id}`, () => {
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: [] });
    return { status: 204, json: null };
  });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  api.define("POST", "/api/admin/routing-rules", async input => {
    expect(input.body).toMatchObject({ model_name: unmapped.name, provider_id: provider.id, provider_model: route.provider_model, strategy: "priority_weighted", project_scope: "all", status: "active" });
    await pending;
    const created = { ...route, id: "route_ui_after_delete", model_name: unmapped.name, project_scope: "all", project_ids: [], tags: [], sticky_session: false };
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: [created] });
    return { json: created };
  });
  try {
    await page.goto("/routes");
    await page.getByRole("button", { name: `配置路由：${model.name}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "配置模型路由", exact: true });
    await dialog.getByTitle("删除", { exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "确认删除", exact: true });
    await confirmation.getByRole("button", { name: "删除", exact: true }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(dialog.getByText("该统一模型还没有 Provider 线路", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: model.name, exact: true })).toBeVisible();
    const add = dialog.getByRole("button", { name: "添加线路", exact: true });
    await expect(add).toBeEnabled();
    await capture(page, testInfo, dialog, "route-management-last-route-empty-editor", "删除最后一条线路后仍在当前模型中，可继续添加线路");
    await add.click();
    const sameModel = page.getByRole("dialog", { name: `添加线路 · ${model.name}`, exact: true });
    await expect(sameModel).toBeFocused();
    await sameModel.getByRole("button", { name: "取消", exact: true }).click();
    await expect(sameModel).toHaveCount(0);
    await expect(add).toBeFocused();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "还没有路由策略", exact: true })).toBeVisible();
    await expect(page.getByText("第 0-0 条，共 0 条", { exact: true })).toBeVisible();
    await expect(page.getByText(/条启用线路/)).toHaveCount(0);
    await capture(page, testInfo, page.locator(".model-governance-empty-state"), "route-management-last-route-closed", "主动关闭空模型编辑器后显示全局空状态");

    await page.getByRole("button", { name: "为模型添加路由", exact: true }).click();
    const otherModel = page.getByRole("dialog", { name: `添加线路 · ${unmapped.name}`, exact: true });
    await otherModel.getByRole("combobox", { name: /^Provider 模型/ }).selectOption(route.provider_model);
    await otherModel.getByRole("button", { name: "添加路由", exact: true }).click();
    await expect(otherModel.getByRole("button", { name: "添加路由", exact: true })).toBeDisabled();
    await expect(dialog).toHaveCount(0);
    release();
    await expect(otherModel).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: unmapped.name })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: model.name })).toHaveCount(0);
  } finally {
    release();
  }
});

for (const state of ["unknown-desktop", "unknown-mobile", "mixed-known-unknown"] as const) {
  test(`route-management ${state}`, async ({ page, api }, testInfo) => {
    if (state === "unknown-mobile") await page.setViewportSize({ width: 390, height: 844 });
    installRouteFixtures(api);
    const unknown: ModelRoute = { ...route, id: "route_ui_unknown", priority: 2, weight: 23, quality_score: 71, cost_score: 84, strategy: "future-strategy" };
    const routes: ModelRoute[] = state === "mixed-known-unknown"
      ? [{ ...route, weight: 75, quality_score: 62, cost_score: 39, strategy: "quality" }, unknown]
      : [unknown];
    api.replaceResponse("GET", "/api/admin/routing-rules", { data: routes });
    const saved: ModelRoutePolicy[] = [];
    api.define("PATCH", `/api/admin/model-routing-policies/${model.name}`, input => {
      const policy = input.body as ModelRoutePolicy;
      expect(policy.strategy).toBe("balanced");
      expect(policy.routes).toEqual(routes.map(item => ({ route_id: item.id, weight: item.weight, quality_score: item.quality_score, cost_score: item.cost_score })));
      saved.push(policy);
      const updated = routes.map(item => ({ ...item, strategy: policy.strategy, priority: 1 }));
      api.replaceResponse("GET", "/api/admin/routing-rules", { data: updated });
      return { json: { strategy: policy.strategy, data: updated, semantic_routing: policy.semantic_routing } };
    });
    await page.goto("/routes");
    await expect(page.getByRole("cell", { name: state === "mixed-known-unknown" ? "策略不一致" : "future-strategy" })).toBeVisible();
    await page.getByRole("button", { name: `配置路由：${model.name}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "配置模型路由", exact: true });
    const strategy = dialog.getByRole("combobox", { name: "模型路由策略", exact: true });
    await expect(strategy.getByRole("option")).toHaveCount(8);
    await expect(strategy).toHaveValue("");
    const warning = dialog.getByText("此模型包含未知路由策略：future-strategy。请选择受支持的策略后再保存。", { exact: true });
    await expect(warning).toBeVisible();
    await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "查看当前策略说明", exact: true })).toHaveCount(0);
    if (state === "mixed-known-unknown") await expect(dialog.getByText("当前 Provider 线路策略不一致，应用后将统一为所选模型策略。", { exact: true })).toBeVisible();
    const apply = dialog.getByRole("button", { name: "应用策略", exact: true });
    await expect(apply).toBeDisabled();
    await capture(page, testInfo, dialog, `route-management-${state}-warning`, "未知路由策略：明确选择前不显示默认策略参数", "viewport");

    await strategy.selectOption("balanced");
    await expect(strategy).toHaveValue("balanced");
    await expect(warning).toHaveCount(0);
    for (const [index, item] of routes.entries()) {
      await expect(dialog.getByRole("spinbutton", { name: "权重", exact: true }).nth(index)).toHaveValue(String(item.weight));
      await expect(dialog.getByRole("spinbutton", { name: "质量", exact: true }).nth(index)).toHaveValue(String(item.quality_score));
      await expect(dialog.getByRole("spinbutton", { name: "成本", exact: true }).nth(index)).toHaveValue(String(item.cost_score));
    }
    await expect(apply).toBeEnabled();
    if (state === "unknown-mobile") await dialog.getByRole("spinbutton", { name: "权重", exact: true }).scrollIntoViewIfNeeded();
    await capture(page, testInfo, dialog, `route-management-${state}-selected`, "明确选择综合评分后保留原有权重和评分", "viewport");
    await apply.click();
    await expect.poll(() => saved.length).toBe(1);
    await expect(apply).toBeDisabled();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("cell", { name: "综合评分" })).toBeVisible();
  });
}


test("scope policy shows only a bounded page of matching models", async ({ page, api }) => {
  installRouteFixtures(api);
  const modelCatalog = Array.from({ length: 312 }, (_, index) => ({ ...model, id: `scope-id-${index}`, name: `scope-model-${index}` }));
  const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
  api.replaceResponse("GET", "/api/admin/overview", { ...overview, models: modelCatalog });
  api.replaceResponse("GET", "/api/admin/models", { data: modelCatalog });
  api.respond("GET", "/api/admin/resources/routing-policies", { data: [] });
  api.respond("GET", "/api/admin/api-keys", { data: [] });
  await page.goto("/routing-policies/");
  await page.getByRole("button", { name: "新建作用域策略", exact: true }).click();
  const field = page.locator('[data-field-key="allowed_models"]');
  const toggle = field.getByRole("button", { name: /允许的模型/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(field.getByRole("checkbox", { includeHidden: true })).toHaveCount(0);
  await toggle.click();
  await expect(field.getByRole("checkbox")).toHaveCount(8);
  await field.getByRole("button", { name: "下一页" }).click();
  await expect(field.getByRole("checkbox")).toHaveCount(8);
  const search = field.getByRole("searchbox", { name: "搜索模型" });
  await search.fill("scope-model-311");
  await expect(field.getByRole("checkbox")).toHaveCount(1);
  const choice = field.getByRole("checkbox", { name: "scope-model-311" });
  await choice.check();
  await toggle.click();
  await toggle.click();
  await expect(choice).toBeChecked();
});

import type { Provider } from "../../features/admin/core/types";
import type { Locator } from "@playwright/test";
import { test, expect, capture } from "./harness";
import type { MockAPI } from "./network";
import { expectCompactFilterGaps } from "./shared-layout";

function installProviders(api: MockAPI) {
  const providers: Provider[] = [
    { id: "prv_ui_local", name: "UI Local Cluster", type: "mock", base_url: "", priority: 1, status: "active", healthy: true },
    { id: "prv_ui_internal", name: "UI Internal Cluster", type: "mock", base_url: "http://inference.example.test/v1", priority: 2, status: "active", healthy: true },
  ];
  api.respond("GET", "/api/admin/providers", { data: providers });
  api.respond("GET", "/api/admin/provider-catalog", { data: [{ id: "local", name: "Mock Catalog", display_name: "Mock Provider", type: "mock", models_count: 0, source: "plugin" }] });
  api.respond("GET", "/api/admin/provider-catalog/local", { data: { id: "local", name: "Local Cluster", type: "mock", models_count: 0, models: [], source: "plugin" } });
  api.respond("GET", "/api/admin/provider-adapters", { data: [{ type: "mock", capabilities: ["chat"], plugin_id: "tokenhub.provider.mock" }] });
  api.respond("GET", "/api/admin/plugins", { data: [{ id: "tokenhub.provider.mock", name: "Mock Plugin", version: "1.0.0", source: "local_file", kinds: ["provider"], placements: ["gateway_chain"], capabilities: [{ kind: "provider_type", name: "mock" }] }] });
  api.respond("GET", "/api/admin/plugin-marketplace", { data: { available: true, plugins: [] } });
  api.respond("GET", "/api/admin/plugin-background-jobs", { data: [], runs: [] });
  for (const path of ["provider-resources", "routing-rules", "audit/events", "providers/monitoring", "plugin-ui-manifest", "plugin-actions"]) {
    api.respond("GET", `/api/admin/${path}`, { data: [] });
  }
  api.define("GET", "/api/admin/audit/requests", () => ({ json: {
    data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 },
    summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 },
  } }), query => {
    expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "20", status: "all", q: "" });
  });

}

test("providers empty state has three static onboarding steps", async ({ page, api }, info) => {
  installProviders(api);
  api.replaceResponse("GET", "/api/admin/providers", { data: [] });
  await page.goto("/providers/");
  const card = page.locator(".resource-table-pane.list-card");
  await expect(card.getByPlaceholder("搜索名称、ID、状态")).toBeVisible();
  await expect(card.locator("thead")).toBeVisible();
  await expect(card.locator("tbody .ui-empty-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const empty = card.locator(".model-governance-empty-state");
  await expect(empty.getByRole("heading", { name: "还没有供应商" })).toBeVisible();
  await expect(page.locator(".page-context-header")).not.toContainText("已启用供应商");
  const guideCard = page.locator(".provider-onboarding-guide-card");
  await expect(guideCard).toBeVisible();
  const steps = guideCard.getByRole("listitem");
  await expect(steps).toHaveCount(3);
  await expect(steps.first()).toHaveAttribute("aria-current", "step");
  await expect(steps.locator("svg")).toHaveCount(0);
  await capture(page, info, card, "providers-empty-onboarding", "供应商空状态与静态接入步骤", "viewport");
});

test("providers local-provider-labels", async ({ page, api }, testInfo) => {
  installProviders(api);
  await page.goto("/providers");
  const local = page.getByRole("row").filter({ hasText: "UI Local Cluster" });
  const internal = page.getByRole("row").filter({ hasText: "UI Internal Cluster" });
  await expect(local.getByText("本地服务 · 本地服务", { exact: true })).toBeVisible();
  await expect(internal.getByText("本地服务 · http://inference.example.test/v1", { exact: true })).toBeVisible();
  await expect(page.locator(".provider-channel-list")).not.toContainText(/mock/i);
  await capture(page, testInfo, page.locator(".provider-channel-list"), "providers-local-labels", "本地服务类型与地址显示");

  const providerReads = () => api.calls.filter(call => call.path === "/api/admin/providers").length;
  const initialProviderReads = providerReads();
  for (const locale of [
    { language: "en", option: "English", label: "Local Provider", edit: "Edit", sections: "Provider editor sections", advanced: "Advanced", type: "Provider Type", close: "Close" },
    { language: "ja", option: "日本語", label: "ローカルサービス", edit: "編集", sections: "Provider 編集セクション", advanced: "詳細", type: "Provider タイプ", close: "閉じる" },
    { language: "zh-CN", option: "简体中文", label: "本地服务", edit: "编辑", sections: "Provider 编辑区", advanced: "高级", type: "渠道商类型", close: "关闭" },
  ]) {
    await page.getByRole("button", { name: /^(界面语言|Interface Language|表示言語)$/ }).click();
    await page.getByRole("option", { name: locale.option, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale.language);
    await expect(local.getByText(`${locale.label} · ${locale.label}`, { exact: true })).toBeVisible();
    await local.getByRole("button", { name: locale.edit, exact: true }).click();
    const editor = page.locator(".provider-modal");
    await editor.getByRole("combobox", { name: locale.sections, exact: true }).selectOption({ label: locale.advanced });
    const providerType = editor.getByRole("combobox", { name: locale.type, exact: true });
    await expect(providerType).toHaveValue("mock");
    await expect(providerType.locator("option:checked")).toHaveText(locale.label);
    await capture(page, testInfo, editor, `providers-local-labels-${locale.language}`, "切换语言后的本地服务类型");
    await editor.getByTitle(locale.close, { exact: true }).click();
    expect(providerReads(), "Language changes must not reload provider data").toBe(initialProviderReads);
  }
});

for (const mobile of [false, true]) {
  test(`providers compact-management ${mobile ? "mobile" : "desktop"}`, async ({ page, api }, testInfo) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    installProviders(api);
    await page.goto("/providers");
    const listing = page.locator(".provider-channel-list");
    await expect(listing).toHaveClass(/provider-channel-list-manage/);
    await expect(listing.locator(".ui-table-scroll")).toHaveCSS("overflow-x", "auto");
    const header = page.locator(".page-context-header");
    await expect(header.getByRole("navigation", { name: "当前位置" })).toContainText("供应商");
    await expect(header).not.toContainText("已启用供应商");
    await expect(listing.getByText("待观测", { exact: true })).toHaveCount(2);
    await expect(listing.getByRole("columnheader", { name: "账号配额" })).toHaveCount(0);
    await capture(page, testInfo, listing, `providers-management-${mobile ? "mobile" : "desktop"}`, "供应商简洁列表与独立健康状态");
    const actions = listing.getByRole("row").filter({ hasText: "UI Internal Cluster" }).locator(".provider-management-actions");
    await expect(actions.locator(":scope > button")).toHaveText(["测试", "编辑", "配置路由", "删除"]);
    const remove = actions.getByRole("button", { name: "删除", exact: true });
    await expect(remove).toHaveAttribute("data-variant", "ghost");
    await expect(remove.locator("svg")).toHaveCount(0);
    await expect(remove).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(actions.locator(".provider-management-more")).toHaveCount(0);
    await expectActionControlsWithinRow(actions);
    const search = page.getByPlaceholder("搜索名称、ID、状态");
    const mode = page.getByRole("combobox", { name: "供应商管理", exact: true });
    const toolbar = page.locator('.resource-table-pane > [data-ui="filter-bar"]');
    await expectCompactFilterGaps(toolbar, 4);
    if (!mobile) {
      const [select, input] = await Promise.all([mode.boundingBox(), search.boundingBox()]);
      expect(Math.abs(select!.y - input!.y)).toBeLessThanOrEqual(1);
    }
    await search.fill("Internal");
    await expect(listing.getByRole("row").filter({ hasText: "UI Local Cluster" })).toHaveCount(0);
    await mode.selectOption("monitoring");
    await expect(listing).not.toHaveClass(/provider-channel-list-manage/);
    await expect(listing.getByRole("columnheader", { name: "账号配额" })).toBeVisible();
    await expect(listing.getByText("待观测", { exact: true })).toHaveCount(1);
    await expect(search).toHaveValue("Internal");
    await expect(listing.getByRole("row").filter({ hasText: "UI Internal Cluster" })).toBeVisible();
    await capture(page, testInfo, listing, `providers-monitoring-${mobile ? "mobile" : "desktop"}`, "可用性监控：无观测数据时保持待观测状态", "viewport");
    await mode.selectOption("manage");
    await expect(search).toHaveValue("Internal");
    await expect(listing.getByRole("row").filter({ hasText: "UI Local Cluster" })).toHaveCount(0);
    await expect(listing.getByRole("row").filter({ hasText: "UI Internal Cluster" })).toBeVisible();
  });
}

async function expectActionControlsWithinRow(actions: Locator) {
  await expect.poll(() => actions.evaluate(element => {
    const container = element.getBoundingClientRect();
    const controls = Array.from(element.querySelectorAll<HTMLElement>(":scope > button, :scope > details > summary"));
    const bounds = controls.map(control => control.getBoundingClientRect());
    return {
      contained: bounds.every(rect => rect.width > 0 && rect.left >= container.left - 1 && rect.right <= container.right + 1),
      oneRow: bounds.every(rect => Math.abs((rect.top + rect.bottom) / 2 - (bounds[0].top + bounds[0].bottom) / 2) <= 1),
      separated: bounds.every((rect, index) => index === 0 || rect.left >= bounds[index - 1].right),
    };
  }), { message: "Visible provider actions must fit on one row without clipping or overlap" }).toEqual({ contained: true, oneRow: true, separated: true });
}

async function expectOverflowMenuUnclipped(menu: Locator) {
  await menu.scrollIntoViewIfNeeded();
  await expect.poll(() => menu.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const clippingAncestors: string[] = [];
    for (let ancestor = element.matches(":popover-open") ? null : element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const ancestorBounds = ancestor.getBoundingClientRect();
      const clipsX = style.overflowX !== "visible" && (bounds.left < ancestorBounds.left - 1 || bounds.right > ancestorBounds.right + 1);
      const clipsY = style.overflowY !== "visible" && (bounds.top < ancestorBounds.top - 1 || bounds.bottom > ancestorBounds.bottom + 1);
      if (clipsX || clipsY) clippingAncestors.push(`${ancestor.tagName}.${ancestor.className}`);
    }
    const lastAction = element.querySelector("button:last-child");
    const lastBounds = lastAction?.getBoundingClientRect();
    const hit = lastBounds ? document.elementFromPoint(lastBounds.left + lastBounds.width / 2, lastBounds.top + lastBounds.height / 2) : null;
    return {
      withinViewport: bounds.top >= 0 && bounds.left >= 0 && bounds.bottom <= window.innerHeight && bounds.right <= window.innerWidth,
      clippingAncestors,
      lastActionReachable: Boolean(lastAction && hit && (hit === lastAction || lastAction.contains(hit))),
    };
  }), { message: "The entire More menu and final action must remain visible and reachable outside the provider card" }).toEqual({ withinViewport: true, clippingAncestors: [], lastActionReachable: true });
}

for (const locale of [
  { language: "zh-CN", option: "简体中文", labels: ["测试", "编辑", "配置路由", "删除"] },
  { language: "en", option: "English", labels: ["Test", "Edit", "Configure Routes", "Delete"] },
  { language: "ja", option: "日本語", labels: ["テスト", "編集", "ルート設定", "削除"] },
]) {
  test(`providers responsive-management-actions ${locale.language}`, async ({ page, api }, testInfo) => {
    await page.setViewportSize({ width: 1800, height: 1000 });
    installProviders(api);
    await page.goto("/providers");
    const listing = page.locator(".provider-channel-list");
    const row = listing.getByRole("row").filter({ hasText: "UI Internal Cluster" });
    const actions = row.locator(".provider-management-actions");
    await expect(actions.locator(":scope > button")).toHaveCount(4);
    const providerReads = () => api.calls.filter(call => call.path === "/api/admin/providers").length;
    const initialProviderReads = providerReads();
    await page.getByRole("button", { name: /^(界面语言|Interface Language|表示言語)$/ }).click();
    await page.getByRole("option", { name: locale.option, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale.language);
    await expectCompactFilterGaps(page.locator('.resource-table-pane > [data-ui="filter-bar"]'), 4);
    await expect(actions.locator(":scope > button")).toHaveText(locale.labels);
    await expect(actions.locator(".provider-management-more")).toHaveCount(0);
    await expectActionControlsWithinRow(actions);
    const naturalActionWidth = await actions.locator(":scope > button").evaluateAll(buttons => buttons.reduce((total, button) => total + button.getBoundingClientRect().width, 0));
    await capture(page, testInfo, listing, `providers-actions-wide-${locale.language}`, "宽屏直接展示全部供应商操作");

    for (const viewport of [{ name: "narrow", width: 1024, height: 1000 }, { name: "mobile", width: 390, height: 844 }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      if (viewport.name === "mobile" && locale.language !== "zh-CN") {
        await page.getByRole("button", { name: /^(界面语言|Interface Language|表示言語)$/ }).click();
        await page.getByRole("option", { name: "简体中文", exact: true }).click();
        await expect(actions.locator(":scope > button")).toHaveText(["测试", "编辑", "配置路由", "删除"]);
        await expect(actions.locator(".provider-management-more")).toHaveCount(0);
        await page.getByRole("button", { name: /^(界面语言|Interface Language|表示言語)$/ }).click();
        await page.getByRole("option", { name: locale.option, exact: true }).click();
        await expect(page.locator("html")).toHaveAttribute("lang", locale.language);
      }
      const available = await actions.evaluate(element => ({ width: element.getBoundingClientRect().width, gap: Number.parseFloat(getComputedStyle(element).columnGap) || 0 }));
      const allActionsFit = naturalActionWidth + available.gap * (locale.labels.length - 1) <= available.width;
      if (viewport.name === "narrow") expect(allActionsFit, "The narrow desktop scenario must exercise actual action overflow").toBe(false);
      await expect(actions.locator("button[data-action-id]")).toHaveText(locale.labels);
      if (allActionsFit) {
        await expect(actions.locator(":scope > button")).toHaveText(locale.labels);
        await expect(actions.locator(".provider-management-more")).toHaveCount(0);
      } else {
        await expect.poll(() => actions.locator(":scope > button").count()).toBeLessThan(4);
        const more = actions.locator(".provider-management-more");
        await expect(more.locator("summary")).toBeVisible();
        const overflow = more.locator(":scope > div");
        await expect(overflow).toBeHidden();
        const before = await row.boundingBox();
        expect(before).not.toBeNull();
        await more.locator("summary").click();
        await expect(overflow).toBeVisible();
        await expect(overflow).toHaveCSS("position", "fixed");
        await expect(overflow).toHaveJSProperty("popover", "manual");
        const after = await row.boundingBox();
        expect(after).not.toBeNull();
        expect(Math.abs(after!.height - before!.height), "Opening More must not change the provider row height").toBeLessThanOrEqual(1);
        const inlineCount = await actions.locator(":scope > button").count();
        await expect(overflow.getByRole("button")).toHaveText(locale.labels.slice(inlineCount));
        await expectOverflowMenuUnclipped(overflow);
      }
      await expectActionControlsWithinRow(actions);
      await capture(page, testInfo, listing, `providers-actions-${viewport.name}-${locale.language}`, "根据实际可用宽度收纳供应商操作", "viewport");
      if (!allActionsFit) {
        await actions.locator(".provider-management-more > summary").click();
        await expect(actions.locator(".provider-management-more > div")).toBeHidden();
      }
    }

    await page.setViewportSize({ width: 1800, height: 1000 });
    await expect(actions.locator(":scope > button")).toHaveText(locale.labels);
    await expect(actions.locator(".provider-management-more")).toHaveCount(0);
    await expectActionControlsWithinRow(actions);
    expect(providerReads(), "Resizing and changing language must not reload provider data").toBe(initialProviderReads);
  });
}

import { recentViewsStorageKey } from "../../features/admin/core/types";
import { teamOperator } from "./fixtures/role-accounts";
import { switchTheme } from "./shared-layout";
import { capture, expect, test } from "./harness";
import { fixedTime, installModelDirectoryReads, model } from "./fixtures/shell";
import type { MockAPI } from "./network";

function modelDirectory(api: MockAPI) {
  installModelDirectoryReads(api, [model], []);
  api.respond("GET", "/api/admin/routing-rules", { data: [] });
  api.respond("GET", "/api/admin/provider-catalog", { data: [] });
}

test.describe("session recovery", () => {
  test.use({ sessionUser: { ...teamOperator, role: "user", team_id: undefined } });

  test("preserves the requested team page until the current role is known", async ({ page, api }, info) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    api.replaceHandler("GET", "/api/admin/auth/me", async () => {
      await pending;
      return { json: { user: teamOperator } };
    });
    api.respond("GET", "/api/admin/users", { data: [teamOperator] });
    api.respond("GET", "/api/admin/resources/teams", { data: [{ id: teamOperator.team_id, name: "Patrol team", status: "active" }] });
    api.respond("GET", "/api/admin/resources/role-configs", { data: [] });
    api.respond("GET", "/api/admin/resources/project-members", { data: [] });
    api.respond("GET", `/api/admin/teams/${teamOperator.team_id}/wallet`, { wallet: { team_id: teamOperator.team_id, balance_micros: 0 }, currency: "USD" });
    const recent = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "[]"), recentViewsStorageKey);
    try {
      await page.goto("/users/");
      await expect.poll(() => api.calls.map(call => call.path)).toEqual(["/api/admin/auth/me"]);
      await expect(page.getByRole("status")).toHaveText("正在加载");
      await expect(page).toHaveURL(/\/users\/$/);
      expect(await recent()).toEqual([]);
      await capture(page, info, page.locator("main"), "session-refresh-pending", "刷新账号信息时保留原页面地址", "viewport");
    } finally {
      release();
    }
    await expect(page.getByRole("button", { name: "新增团队成员" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: teamOperator.username })).toBeVisible();
    await expect(page).toHaveURL(/\/users\/$/);
    await expect.poll(recent).toEqual(["users"]);
    await capture(page, info, page.locator(".app-shell"), "session-refresh-leader", "刷新账号权限后进入团队成员页面", "viewport");
  });
});

test("wide console aligns the shell and constrains the content and search", async ({ page, api }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  modelDirectory(api);
  await page.goto("/models/");
  await page.getByRole("combobox", { name: "展示方式" }).selectOption("table");
  const search = page.locator(".model-directory .search-box");
  await expect(search).toBeVisible();
  await expect(page.locator(".model-directory .list-card thead")).toBeVisible();
  await expect(page.locator(".model-directory .list-card tbody .ui-empty-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");

  const layout = await search.evaluate(element => {
    const brand = document.querySelector(".sidebar .brand")!;
    const bar = document.querySelector(".console-topbar")!;
    const panel = document.querySelector(".content-panel")!;
    const background = (selector: string) => getComputedStyle(document.querySelector(selector)!).backgroundColor;
    const card = panel.querySelector(".list-card")!;
    const headerBox = panel.querySelector(".page-context-header")!.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    return {
      edgeDifference: Math.max(
        Math.abs(brand.getBoundingClientRect().top - bar.getBoundingClientRect().top),
        Math.abs(brand.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom),
      ),
      contentEdgeDifference: Math.max(Math.abs(headerBox.left - cardBox.left), Math.abs(headerBox.right - cardBox.right)),
      canvas: background(".app-shell"),
      card: getComputedStyle(card).backgroundColor,
      brandHeight: brand.getBoundingClientRect().height,
      barHeight: bar.getBoundingClientRect().height,
      sidebar: background(".sidebar"),
      workspace: background(".workspace"),
      topbar: background(".console-topbar"),
      menu: background(".console-topbar-menu"),
      content: background(".content-panel"),
      contentWidth: panel.getBoundingClientRect().width,
      searchWidth: element.getBoundingClientRect().width,
    };
  });
  expect.soft(layout.edgeDifference).toBeLessThanOrEqual(1);
  expect.soft([layout.brandHeight, layout.barHeight]).toEqual([56, 56]);
  expect.soft(layout.contentEdgeDifference).toBeLessThanOrEqual(1);
  expect.soft([layout.sidebar, layout.topbar, layout.card]).toEqual(Array(3).fill("rgb(255, 255, 255)"));
  expect.soft([layout.canvas, layout.workspace, layout.content]).toEqual(Array(3).fill("rgb(245, 246, 248)"));
  expect.soft(layout.menu).toBe("rgba(0, 0, 0, 0)");
  expect.soft(layout.contentWidth).toBe(1520);
  expect.soft(layout.searchWidth).toBeLessThanOrEqual(420);
  await capture(page, info, page.locator(".app-shell"), "console-wide", "1920px 宽屏布局与壳层边线", "viewport");

  await switchTheme(page, "深色");
  for (const selector of [".sidebar", ".console-topbar", ".model-directory .list-card"]) {
    await expect(page.locator(selector)).toHaveCSS("background-color", "rgb(20, 20, 25)");
  }
  for (const selector of [".app-shell", ".workspace", ".content-panel"]) {
    await expect(page.locator(selector)).toHaveCSS("background-color", "rgb(11, 11, 15)");
  }
});

test("report export shows a dismissible toast without moving the page", async ({ page, api }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  api.respond("GET", "/api/admin/resources/reports", { data: [] });
  api.respond("GET", "/api/admin/export/requests", "request_id\nreq_ui");
  await page.goto("/reports/");
  const rangeWrapper = page.getByRole("combobox", { name: "用量导出范围" }).locator("..");
  await expect(rangeWrapper).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(rangeWrapper).toHaveCSS("padding", "0px");
  await expect(rangeWrapper).toHaveCSS("border-top-width", "0px");
  const exportButton = page.getByTitle("导出 请求日志", { exact: true });
  await expect(exportButton).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  const top = () => exportButton.evaluate(element => element.getBoundingClientRect().top);
  const before = await top();
  await exportButton.click();
  const toast = page.getByRole("status").filter({ hasText: /请求日志\s*已导出/ });
  await expect(toast).toHaveCSS("position", "fixed");
  await expect(toast).toHaveCSS("top", "68px");
  const toastBox = (await toast.boundingBox())!;
  expect(Math.abs(toastBox.x + toastBox.width / 2 - page.viewportSize()!.width / 2)).toBeLessThanOrEqual(16);
  expect(toastBox.width).toBeLessThanOrEqual(440);
  expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  await capture(page, info, page.locator(".app-shell"), "console-toast", "请求日志导出悬浮提示", "viewport");

  await toast.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(toast).toHaveCount(0);
  await page.clock.install();
  await exportButton.click();
  await expect(toast).toBeVisible();
  await page.clock.fastForward(4000);
  await expect(toast).toHaveCount(0);
});

test("menu history keeps the shell mounted and revalidates stale data without disabling actions", async ({ page, api }) => {
  modelDirectory(api);
  let releaseRefresh!: () => void;
  const refresh = new Promise<void>(resolve => { releaseRefresh = resolve; });
  let reads = 0;
  api.define("GET", "/api/admin/resources/reports", async () => {
    const revision = ++reads;
    if (revision > 1) await refresh;
    return { json: { data: [{ id: "report_ui", name: revision === 1 ? "Cached report" : "Refreshed report", fields: {} }] } };
  });

  await page.goto("/reports/");
  await expect(page.getByText("Cached report", { exact: true })).toBeVisible();
  const shell = page.locator(".console-topbar");
  await shell.evaluate(element => element.setAttribute("data-test-persisted", "true"));
  const routeRequests: string[] = [];
  page.on("request", request => {
    if (request.isNavigationRequest() || request.headers().rsc === "1") routeRequests.push(request.url());
  });
  await page.locator(".sidebar").getByRole("button", { name: "模型目录", exact: true }).click();
  await expect(page).toHaveURL(/\/models\/$/);
  await expect(page.locator(".model-directory .search-box")).toBeVisible();

  await page.clock.setFixedTime(new Date(Date.parse(fixedTime) + 16_000));
  try {
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(/\/reports\/$/);
    await expect.poll(() => reads).toBe(2);
    await expect(page.getByText("Cached report", { exact: true })).toBeVisible();
    await expect(page.getByTitle("导出 请求日志", { exact: true })).toBeEnabled();
  } finally {
    releaseRefresh();
  }
  await expect(page.getByText("Refreshed report", { exact: true })).toBeVisible();
  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(/\/models\/$/);
  await expect(page.locator(".model-directory .search-box")).toBeVisible();
  await expect(shell).toHaveAttribute("data-test-persisted", "true");
  expect(routeRequests).toEqual([]);
});

test("resource empty state keeps a single primary action and a search-specific message", async ({ page, api }, info) => {
  api.respond("GET", "/api/admin/resources/cost-centers", { data: [] });
  await page.goto("/cost-centers/");
  const empty = page.locator(".ui-empty-state");
  await expect(empty).toBeVisible();
  const card = page.locator(".resource-table-pane.list-card");
  await expect(card.getByPlaceholder("搜索名称、ID、状态")).toBeVisible();
  await expect(card.getByRole("button", { name: "刷新", exact: true })).toBeVisible();
  await expect(card.locator("thead")).toBeVisible();
  await expect(card.locator("tbody .ui-empty-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(card.locator('[data-ui="data-table"]')).toHaveCSS("border-top-width", "0px");
  await expect(card.locator('[data-ui="data-table"]')).toHaveCSS("border-radius", "0px");
  await expect(card.locator('[data-ui="pagination"]')).toBeVisible();
  await expect(empty.locator(".lucide-inbox")).toHaveCount(1);
  await expect(empty.getByRole("button")).toHaveCount(0);
  await expect(card.locator('[data-ui="filter-bar"] button[data-variant="primary"]')).toHaveCount(1);
  await capture(page, info, page.locator(".app-shell"), "console-empty", "资源空状态与工具栏新增操作", "viewport");
  await page.getByPlaceholder("搜索名称、ID、状态").fill("unmatched");
  await expect(empty).toContainText("没有匹配结果");
  await expect(empty.locator(".lucide-search")).toHaveCount(1);
  await expect(card.locator("thead")).toBeVisible();
});

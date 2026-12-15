import { expectFilterRow, expectTableEmpty, expectTokenCss } from "./shared-layout";
import { inspectSelectGeometry } from "./ui-inspection";
import { readFile } from "node:fs/promises";
import { capture, expect, test } from "./harness";
import { model as fixtureModel, user } from "./fixtures/shell";

test("audit uses one full-width list and a single empty state", async ({ api, page }, info) => {
  api.define("GET", "/api/admin/audit/requests", () => ({ json: {
    data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 },
    summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 },
  } }), query => {
    expect(query.get("page")).toBe("1");
    expect(query.get("page_size")).toBe("20");
    expect(["all", "error"]).toContain(query.get("status"));
    expect(["", "synthetic"]).toContain(query.get("q"));
    if (query.has("model")) expect(query.get("model")).toBe(fixtureModel.name);
    expect([...query.keys()].every(key => ["page", "page_size", "status", "q", "since", "until", "model", "account_user_id"].includes(key))).toBe(true);
  });
  api.respond("GET", "/api/admin/audit/events", { data: [] });
  api.respond("GET", "/api/admin/api-keys", { data: [] });
  api.respond("GET", "/api/admin/users", { data: [user] });
  await page.goto("/audit/");
  const history = page.locator(".request-history");
  await expect(history.locator(".metric").filter({ hasText: "总请求" }).locator(".metric-value")).toHaveText("0");
  for (const metric of ["成功率", "平均延迟"]) {
    await expect(history.locator(".metric").filter({ hasText: metric }).locator(".metric-value")).toHaveText("—");
  }
  const mode = page.getByRole("combobox", { name: "日志类型" });
  const search = history.getByRole("textbox", { name: "搜索请求历史" });
  await expect(mode).toHaveValue("requests");
  await expectFilterRow(mode, search);
  const card = history.locator(".request-history-card");
  const toolbar = card.locator('[data-ui="filter-bar"]');
  const tableScroll = card.getByRole("region", { name: "请求列表" });
  const table = tableScroll.getByRole("table");
  await expectTableEmpty(table, "没有匹配的请求记录");
  await expect(card.locator('[data-ui="pagination"]')).toBeVisible();
  await expect(page.getByRole("dialog", { name: "请求详情" })).toHaveCount(0);
  const [tableBounds, listBounds] = await Promise.all([tableScroll.boundingBox(), card.boundingBox()]);
  expect(Math.abs(tableBounds!.width - listBounds!.width)).toBeLessThanOrEqual(2);

  const model = toolbar.getByRole("combobox", { name: "模型筛选" });
  await expect(model).toHaveValue("");
  await expectTokenCss(model, "border-radius", "--radius-md");
  await expectTokenCss(model, "background-color", "--surface");
  expect(await inspectSelectGeometry(toolbar)).toEqual([]);
  await capture(page, info, history, "audit-no-samples", "全宽请求列表与统一空态", "viewport");

  const requests = () => api.calls.filter(call => call.path === "/api/admin/audit/requests");
  await toolbar.getByRole("combobox", { name: "请求状态筛选" }).selectOption("error");
  await toolbar.getByRole("combobox", { name: "时间范围" }).selectOption("1h");
  await model.selectOption(fixtureModel.name);
  await search.fill("synthetic");
  await expect.poll(() => {
    const query = requests().at(-1)?.query;
    return [query?.get("status"), query?.get("q"), query?.has("since"), query?.has("until"), query?.get("model")];
  }).toEqual(["error", "synthetic", true, true, fixtureModel.name]);
  await toolbar.getByRole("button", { name: "重置", exact: true }).click();
  await expect.poll(() => Object.fromEntries(requests().at(-1)?.query ?? [])).toEqual({ page: "1", page_size: "20", status: "all", q: "" });
  const reads = requests().length;
  await toolbar.getByRole("button", { name: "刷新", exact: true }).click();
  await expect.poll(() => requests().length).toBe(reads + 1);
  await expect(table.getByRole("columnheader", { name: "状态码 / 延迟" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(search).toBeVisible();
  await expectFilterRow(mode, search, false);
  await expectTableEmpty(table, "没有匹配的请求记录");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await capture(page, info, history, "audit-no-samples-mobile", "移动端请求日志空态与保留表头", "viewport");
});

test("report range applies to usage and recent downloads preserve the original file", async ({ api, page }, info) => {
  api.respond("GET", "/api/admin/resources/reports", { data: [] });
  api.define("GET", "/api/admin/export/usage", () => ({ json: "synthetic usage CSV" }), query => {
    expect(Object.fromEntries(query)).toEqual({ period: "2026-09" });
  });
  await page.goto("/reports/");
  await page.getByLabel("用量导出范围").selectOption("current");
  const center = page.locator(".reports-center");
  await expect(center.locator(".reports-export-head").getByText("CSV", { exact: true })).toBeVisible();
  await expect(center.locator(".reports-export-grid").getByText("CSV", { exact: true })).toHaveCount(0);
  const [original] = await Promise.all([
    page.waitForEvent("download"), center.getByRole("button", { name: /^用量归因/ }).click(),
  ]);
  await expect(center.getByRole("columnheader", { name: "文件大小" })).toBeVisible();
  await expect(center.getByRole("columnheader", { name: "账期" })).toHaveCount(0);
  const [repeated] = await Promise.all([
    page.waitForEvent("download"), center.getByRole("button", { name: "重新下载", exact: true }).click(),
  ]);
  expect(repeated.suggestedFilename()).toBe(original.suggestedFilename());
  expect(await readFile((await repeated.path())!)).toEqual(await readFile((await original.path())!));
  expect(api.calls.filter(call => call.path === "/api/admin/export/usage")).toHaveLength(1);
  await capture(page, info, center, "report-download-history", "按需导出范围与文件记录", "viewport");
});

test("quota policies keep one create action and a compact search", async ({ api, page }, info) => {
  for (const path of ["api-keys", "users", "resources/teams", "resources/quota-policies"]) {
    api.respond("GET", `/api/admin/${path}`, { data: [] });
  }
  await page.goto("/quota-policies/");
  const empty = page.locator("main .ui-empty-state");
  await expect(empty).toContainText("还没有额度策略");
  await expect(empty.locator("svg.lucide-gauge")).toHaveCount(1);
  await expect(page.locator('main button[data-variant="primary"]')).toHaveCount(1);
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  expect((await search.locator("..").boundingBox())!.width).toBeLessThanOrEqual(380);
  await capture(page, info, page.locator("main"), "quota-policies-empty", "额度策略空状态与唯一新增入口", "viewport");
  await search.fill("missing");
  await expect(empty).toContainText("没有匹配结果");
});

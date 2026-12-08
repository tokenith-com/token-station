import { expectCompactFilterGaps, expectMetricCard, expectRefreshButton, expectTokenCss } from "./shared-layout";
import { languageStorageKey, maasSessionStorageKey, sessionStorageKey } from "../../features/admin/core/types";
import { capture, expect, test } from "./harness";
import { fixedTime, user } from "./fixtures/shell";
import { installUsageFixtures, usageCalls, usageCounts, usageReport } from "./fixtures/global-usage";
import { inspectSummaryLayout } from "./ui-inspection";
import type { Locator, Page } from "@playwright/test";
import type { MockResponse } from "./network";

test("usage detail cards align with mixed row counts and stack at full width on mobile", async ({ page, api }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  installUsageFixtures(api, range => {
    const report = usageReport(range);
    const row = (id: string) => ({ ...report.summary, id });
    report.breakdown.models = [row("layout-model-1"), row("layout-model-2"), row("layout-model-3")];
    report.breakdown.members = [row(user.id)];
    report.breakdown.providers = [row("layout-provider-1"), row("layout-provider-2"), row("layout-provider-3")];
    report.breakdown.provider_resources = [row("unknown")];
    return { json: report };
  });
  await page.goto("/usage/");
  const groups = [
    ["模型用量", "客户项目归因"],
    ["API Key 用量", "供应商用量"],
    ["资源账号用量", "成本中心用量"],
    ["客户团队 Token 消耗对比", "客户团队排行"],
  ];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const titles of groups) {
      const panels = titles.map(name => page.getByRole("heading", { name, exact: true }).locator("xpath=ancestor::*[self::section or self::article][1]"));
      await expect(panels[0]).toBeVisible();
      const boxes = await Promise.all(panels.map(panel => panel.boundingBox()));
      const bounds = await panels[0].locator("..").boundingBox();
      const first = boxes[0]!;
      expect.soft(Math.abs(first.x - bounds!.x), `${titles[0]} starts at the grid edge`).toBeLessThanOrEqual(1);
      for (const [index, box] of boxes.entries()) {
        const current = box!;
        expect.soft(Math.abs(current.width - first.width), `${titles[index]} width at ${width}px`).toBeLessThanOrEqual(1);
        if (width === 1440) {
          expect.soft(Math.abs(current.y - first.y), `${titles[index]} top at ${width}px`).toBeLessThanOrEqual(1);
          expect.soft(Math.abs(current.height - first.height), `${titles[index]} height at ${width}px`).toBeLessThanOrEqual(1);
        } else {
          expect.soft(Math.abs(current.width - bounds!.width), `${titles[index]} fills the mobile grid`).toBeLessThanOrEqual(1);
          if (index) expect.soft(current.y, `${titles[index]} stacks below the previous card`).toBeGreaterThanOrEqual(boxes[index - 1]!.y + boxes[index - 1]!.height);
        }
      }
      if (width === 1440) {
        const last = boxes.at(-1)!;
        expect.soft(Math.abs(last.x + last.width - bounds!.x - bounds!.width), `${titles.at(-1)} ends at the grid edge`).toBeLessThanOrEqual(1);
        if (titles[0] === "模型用量") {
          for (const panel of panels) {
            const overflow = await panel.getByRole("region", { name: "查看数据表" }).evaluate(node => node.scrollWidth - node.clientWidth);
            expect(overflow, "A wide card should show all table columns without scrolling").toBeLessThanOrEqual(1);
          }
        }
        if (titles[0] === "API Key 用量") {
          const table = panels[1].getByRole("region", { name: "查看数据表" });
          await expect(table).toHaveCSS("overflow-x", "auto");
          await expect(table.getByRole("columnheader", { name: "用量记录" })).toHaveCSS("white-space", "nowrap");
          await expect(table.getByRole("cell", { name: "layout-provider-1" })).toHaveCSS("white-space", "nowrap");
          await expect(table.getByRole("cell", { name: "152.40K" }).first()).toHaveCSS("white-space", "nowrap");
          const cost = table.getByRole("columnheader", { name: "成本" });
          await cost.scrollIntoViewIfNeeded();
          const tableBox = (await table.boundingBox())!;
          const costBox = (await cost.boundingBox())!;
          expect(costBox.x + costBox.width).toBeLessThanOrEqual(tableBox.x + tableBox.width + 1);
          await table.evaluate(node => { node.scrollLeft = 0; });
        }
        await capture(page, info, panels[0].locator(".."), `usage-aligned-${groups.indexOf(titles)}`, titles.join(" / "));
      }
    }
  }
});

test("overview and global usage fill the available width and keep their own reporting scope", async ({ page, api }, info) => {
  installUsageFixtures(api);
  for (const path of ["plugins", "plugin-marketplace", "plugin-chain", "resources/announcements", "usage/timeseries"]) {
    api.respond("GET", `/api/admin/${path}`, { data: [] });
  }
  api.define("GET", "/api/admin/audit/requests", () => ({ json: { data: [] } }), query => {
    expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "20", q: "", status: "all" });
  });
  await page.context().addInitScript(key => {
    const session = sessionStorage.getItem(key);
    if (session) sessionStorage.setItem(`${key}.b`, session);
  }, sessionStorageKey);
  await page.goto("/overview");
  await expect(page.getByRole("navigation", { name: "当前位置" })).toContainText("平台总览");
  const overview = page.getByRole("region", { name: "用量概览", exact: true });
  await expect(page.locator('[data-ui="summary-panel"]').getByRole("heading", { name: "成本与用量趋势" })).toBeVisible();
  await expect(overview).toContainText("全部历史（不受趋势时间范围影响）");
  await expectUsageTotals(overview, "3", "1,010,000");
  const filters = page.locator('.overview-report [data-ui="filter-bar"]');
  const period = filters.getByRole("combobox", { name: "趋势时间范围", exact: true });
  const metric = filters.getByRole("combobox", { name: "趋势指标", exact: true });
  await expect(period).toBeVisible();
  await expect(metric).toBeVisible();
  await expectCompactFilterGaps(filters, 2);
  await period.selectOption("30d");
  await metric.selectOption("cost");
  await expect(metric).toHaveValue("cost");
  await expectUsageTotals(overview, "3", "1,010,000");
  await capture(page, info, overview, "gateway-overview-cumulative", "平台总览：累计请求与 Token", "viewport");
  const overviewSizes = await expectUsageCardLayout(overview, page);

  await page.goto("/usage/");
  const usage = page.getByRole("region", { name: "用量概览", exact: true });
  await expect(page.getByRole("region", { name: "Token 用量趋势", exact: true })).toHaveAttribute("data-ui", "summary-panel");
  await expectUsageTotals(usage, "127", "152,400");
  const usageSizes = await expectUsageCardLayout(usage, page);
  for (const [index, { viewport, cards }] of overviewSizes.entries()) {
    for (const { label, height } of cards) {
      const usageCard = usageSizes[index].cards.find(card => card.label === label);
      expect.soft(usageCard, `${label} at ${viewport}px should keep the same height across usage pages`).toEqual({
        label,
        height: expect.closeTo(height, 0),
      });
    }
  }
  await usageRange(page).selectOption("7d");
  await expectUsageTotals(usage, "17", "20,400");
  expect(usageCalls(api).at(-1)?.query.get("range")).toBe("7d");
});

async function expectUsageCardLayout(grid: Locator, page: Page) {
  const sizes = [];
  for (const viewport of [1920, 1440, 1093, 768, 560, 540, 390, 384, 320]) {
    await page.setViewportSize({ width: viewport, height: 844 });
    expect.soft(await inspectSummaryLayout(page.locator(".content-panel")), `Shared summary layout at ${viewport}px`).toEqual([]);
    const { cards, rowInsets } = await grid.evaluate(element => {
      const panel = element.parentElement!;
      const bounds = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      const contentLeft = bounds.left + panel.clientLeft + Number.parseFloat(style.paddingLeft);
      const contentRight = bounds.left + panel.clientLeft + panel.clientWidth - Number.parseFloat(style.paddingRight);
      const rows = new Map<number, DOMRect[]>();
      const cards = Array.from(element.querySelectorAll(':scope > [data-ui="metric-card"]'), card => {
        const rect = card.getBoundingClientRect();
        const row = rows.get(rect.top) ?? [];
        row.push(rect);
        rows.set(rect.top, row);
        return { label: card.getAttribute("aria-label"), height: rect.height };
      });
      return {
        cards: cards.filter(card => /^(请求数|总 Token|估算成本)$/.test(card.label ?? "")),
        rowInsets: [...rows.values()].map(row => {
          const widths = row.map(card => card.width);
          return {
            left: Math.min(...row.map(card => card.left)) - contentLeft,
            right: contentRight - Math.max(...row.map(card => card.right)),
            spread: Math.max(...widths) - Math.min(...widths),
          };
        }),
      };
    });
    expect(cards).toHaveLength(3);
    if (viewport >= 1440) expect(rowInsets).toHaveLength(1);
    if (viewport === 390) expect(rowInsets.length).toBeGreaterThan(1);
    for (const [index, { left, right, spread }] of rowInsets.entries()) {
      const row = `At ${viewport}px row ${index + 1}`;
      expect.soft(Math.max(Math.abs(left), Math.abs(right)), `${row} should fill the content width (left ${left}px, right ${right}px)`).toBeLessThanOrEqual(1);
      expect.soft(spread, `${row} should divide the width evenly`).toBeLessThanOrEqual(1);
    }
    sizes.push({ viewport, cards });
  }
  return sizes;
}

async function expectUsageTotals(grid: Locator, requests: string, tokens: string) {
  await expect(grid).toHaveAttribute("data-ui", "metric-grid");
  await expectTokenCss(grid, "gap", "--space-3");
  for (const [label, amount] of [["请求数", requests], ["总 Token", tokens]]) {
    const metric = grid.getByRole("group", { name: label, exact: true });
    await expect(metric.locator(".ui-metric-value")).toHaveAttribute("title", amount);
    if (label === "请求数") await expect(metric.locator(".ui-metric-value")).toHaveText(amount);
    await expectMetricCard(metric);
    await expectTokenCss(metric, "border-radius", "--radius-lg");
  }
}

function usageRange(scope: Page | Locator) {
  return scope.getByRole("combobox", { name: "用量时间范围", exact: true });
}

const ranges = [
  { value: "all", label: "全部" }, { value: "today", label: "今日" },
  { value: "7d", label: "7 天" }, { value: "30d", label: "30 天" },
] as const;

for (const viewport of ["desktop", "mobile"] as const) {
  test.describe(`global-usage range filtering ${viewport}`, () => {
  test.use({ sessionUser: { ...user, role: "admin" } });
  test(`global-usage range filtering ${viewport}`, async ({ page, api }, info) => {
    if (viewport === "mobile") await page.setViewportSize({ width: 390, height: 844 });
    installUsageFixtures(api);
    await page.goto("/usage");
    const usage = page.locator(".global-usage");
    const selector = usageRange(usage);
    await expect(selector.getByRole("option")).toHaveText(ranges.map(range => range.label));
    await expect(usage.locator("details:not([open])")).toHaveCount(0);
    await expect(selector).toHaveValue("all");
    for (const range of ranges) {
      await selector.selectOption(range.value);
      await expect(selector).toHaveValue(range.value);
      await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText(String(usageCounts[range.value]));
      await expect(usage.getByText(`ui-${range.value}-model-with-a-long-enterprise-deployment-name`, { exact: true })).toBeVisible();
      await expect(usage.getByRole("group", { name: "估算成本", exact: true })).toContainText(`$${(usageCounts[range.value] * 0.5).toFixed(2)}`);
      expect(usageCalls(api).at(-1)?.query.get("range")).toBe(range.value);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await usage.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture(page, info, usage, `global-usage-${range.value}-${viewport}`, `全局用量：${range.label}统计与趋势`, "viewport");
    }
    const firstDate = usage.locator(".global-usage-chart-table tbody th[scope=row]").first();
    await expectTokenCss(firstDate, "color", "--ink");
    await expect(firstDate).toHaveCSS("color", await firstDate.locator("xpath=following-sibling::td[1]")
      .evaluate(cell => getComputedStyle(cell).color));
    const metric = usage.getByRole("group", { name: "请求数", exact: true });
    await expectMetricCard(metric);
    if (viewport === "mobile") {
      await usage.locator(".global-usage-chart").scrollIntoViewIfNeeded();
      await capture(page, info, usage.locator(".global-usage-chart"), "global-usage-mobile-chart", "全局用量：移动端输入输出趋势", "viewport");
    }
    for (const column of await usage.locator(".global-usage-bar-column").all()) {
      const label = column.locator(".global-usage-bar-label");
      if (!(await label.textContent())?.trim()) continue;
      const barBox = await column.locator(".global-usage-bar").boundingBox();
      const labelBox = await label.boundingBox();
      expect(Math.abs((barBox!.x + barBox!.width / 2) - (labelBox!.x + labelBox!.width / 2))).toBeLessThan(1.5);
    }
    await selector.selectOption("all");
    await expect(metric).toContainText(String(usageCounts.all));
    const count = usageCalls(api).length;
    const refresh = usage.getByRole("button", { name: "刷新", exact: true });
    await expectRefreshButton(refresh);
    await refresh.click();
    await expect.poll(() => usageCalls(api).length).toBe(count + 1);
    expect(usageCalls(api).at(-1)?.query.get("range")).toBe("all");
    expect(api.calls.filter(call => /\/usage\/(daily|breakdown|timeseries)$/.test(call.path))).toEqual([]);
  });
  });
}

test.describe("global-usage member defaults", () => {
  test.use({ sessionUser: { ...user, role: "user" } });

  test("global-usage loading and late response preserve the selected range", async ({ page, api }, info) => {
    let release!: (response: MockResponse) => void;
    const delayed = new Promise<MockResponse>(resolve => { release = resolve; });
    // A member's default range is today; hold that first report so the loading
    // state stays visible while another range is selected.
    installUsageFixtures(api, range => range === "today" ? delayed : { json: usageReport(range) });
    try {
      await page.goto("/usage");
      const usage = page.locator(".global-usage");
      await expect(usage.getByRole("status")).toContainText("正在加载用量");
      await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toHaveCount(0);
      await capture(page, info, usage, "global-usage-loading", "全局用量：请求完成前显示加载状态", "viewport");
      await usageRange(usage).selectOption("7d");
      await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText("17");
      release({ json: usageReport("today") });
      await expect(usageRange(usage)).toHaveValue("7d");
      await expect(usage.getByText("ui-today-model-with-a-long-enterprise-deployment-name", { exact: true })).toHaveCount(0);
      await expect(usage.getByRole("group", { name: "本人估算金额", exact: true })).toContainText("$8.50");
    } finally {
      release({ json: usageReport("today") });
    }
  });

  test("global-usage refreshes the selected period every thirty seconds", async ({ page, api }) => {
    installUsageFixtures(api);
    await page.clock.install({ time: new Date(fixedTime) });
    await page.clock.pauseAt(new Date(new Date(fixedTime).getTime() + 1000));
    await page.goto("/usage");
    const usage = page.locator(".global-usage");
    await expect(usageRange(usage)).toHaveValue("today");
    await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toBeVisible();
    await usageRange(usage).selectOption("7d");
    await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText("17");
    const count = usageCalls(api).length;
    await page.clock.fastForward(30000);
    await expect.poll(() => usageCalls(api).length).toBe(count + 1);
    expect(usageCalls(api).at(-1)?.query.get("range")).toBe("7d");
  });
});

test("global-usage failed range hides stale totals and can retry", async ({ page, api }, info) => {
  let failed = true;
  installUsageFixtures(api, range => range === "30d" && failed
    ? { status: 503, json: { error: { message: "Synthetic usage service unavailable" } } }
    : { json: usageReport(range) });
  await page.goto("/usage");
  const usage = page.locator(".global-usage");
  await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toBeVisible();
  await usageRange(usage).selectOption("30d");
  await expect(usage.getByRole("alert")).toContainText("用量统计加载失败");
  await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toHaveCount(0);
  await expect(usage.getByText("ui-today-model-with-a-long-enterprise-deployment-name", { exact: true })).toHaveCount(0);
  await capture(page, info, usage, "global-usage-error", "全局用量：切换失败时保留筛选，不显示旧范围总量", "viewport");
  failed = false;
  await usage.getByRole("button", { name: "重试", exact: true }).click();
  await expect(usage.getByRole("alert")).toHaveCount(0);
  await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText("43");
  expect(usageCalls(api).at(-1)?.query.get("range")).toBe("30d");
});

test("global-usage empty period retains its controls", async ({ page, api }, info) => {
  installUsageFixtures(api, range => ({ json: usageReport(range, true) }));
  await page.goto("/usage");
  const usage = page.locator(".global-usage");
  await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText("0");
  await expect(usage.getByText("此时间范围内暂无用量", { exact: true })).toBeVisible();
  await expect(usageRange(usage)).toBeEnabled();
  await capture(page, info, usage, "global-usage-empty", "全局用量：无记录时仍可选择时间范围", "viewport");
});

test("global-usage refreshes the selected period every thirty seconds", async ({ page, api }) => {
  installUsageFixtures(api);
  await page.clock.install({ time: new Date(fixedTime) });
  await page.clock.pauseAt(new Date(new Date(fixedTime).getTime() + 1000));
  await page.goto("/usage");
  const usage = page.locator(".global-usage");
  await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toBeVisible();
  await usageRange(usage).selectOption("7d");
  await expect(usage.getByRole("group", { name: "请求数", exact: true })).toContainText("17");
  const count = usageCalls(api).length;
  await page.clock.fastForward(30000);
  await expect.poll(() => usageCalls(api).length).toBe(count + 1);
  expect(usageCalls(api).at(-1)?.query.get("range")).toBe("7d");
});

for (const locale of [
  { language: "en", option: "English", group: "Usage time range", today: "Today", seven: "7 days", thirty: "30 days", all: "All", cost: "Estimated Cost" },
  { language: "ja", option: "日本語", group: "使用量の期間", today: "今日", seven: "7 日", thirty: "30 日", all: "すべて", cost: "推定コスト" },
] as const) {
  test(`global-usage locale ${locale.language}`, async ({ page, api }, info) => {
    if (locale.language === "ja") await page.setViewportSize({ width: 390, height: 844 });
    installUsageFixtures(api);
    await page.goto("/usage");
    await page.getByRole("button", { name: "界面语言", exact: true }).click();
    await page.getByRole("option", { name: locale.option, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale.language);
    expect(await page.evaluate(key => localStorage.getItem(key), languageStorageKey)).toBe(locale.language);
    const usage = page.locator(".global-usage");
    const selector = usage.getByRole("combobox", { name: locale.group, exact: true });
    await expect(selector).toHaveValue("all");
    for (const label of [locale.seven, locale.thirty, locale.all]) await expect(selector.getByRole("option", { name: label, exact: true })).toBeAttached();
    await selector.selectOption("30d");
    await expect(usage.getByRole("group", { name: locale.cost, exact: true })).toBeVisible();
    await expect(usage.getByText("ui-30d-model-with-a-long-enterprise-deployment-name", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(page, info, usage, `global-usage-${locale.language}`, "全局用量：多语言筛选、统计和趋势", "viewport");
  });
}

test.describe("global-usage personal scope", () => {
  test.use({ sessionUser: { ...user, role: "user" } });
  test("excludes provider dimensions", async ({ page, api }, info) => {
    installUsageFixtures(api);
    await page.goto("/usage");
    expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).user.role, maasSessionStorageKey)).toBe("user");
    const usage = page.locator(".global-usage");
    await expect(usage.getByRole("region", { name: "用量概览", exact: true })).toBeVisible();
    await usageRange(usage).selectOption("7d");
    await expect(usage.getByText("ui-7d-model-with-a-long-enterprise-deployment-name", { exact: true })).toBeVisible();
    await expect(usage.getByRole("heading", { name: /供应商|资源账号|成本中心/, includeHidden: true })).toHaveCount(0);
    await capture(page, info, usage, "global-usage-personal", "个人用量：时间筛选保留权限范围", "viewport");
  });
});

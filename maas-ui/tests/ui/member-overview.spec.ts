import { capture, expect, test } from "./harness";
import type { MockAPI } from "./network";
import { user } from "./fixtures/shell";

// Every member role (team leaders, regular users, consumers) drops the failure
// card and gets a three-card third row: two cost rankings plus the Token mix.
const failureLog = { id: "member-failure", request_id: "member-failure", project_id: "prj_ui", api_key_id: "", model: "fixture-model", status_code: 500, error_code: "provider_error", latency_ms: 120, created_at: "2026-09-07T01:00:00Z" };

function installOverviewFixtures(api: MockAPI) {
  api.define("GET", "/api/admin/audit/requests", () => ({
    json: { data: [failureLog], pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 }, summary: { all: 1, ok: 0, error: 1, average_latency_ms: 120 } },
  }), () => {});
  api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0, prepaid_usage: false });
  api.respond("GET", "/api/admin/users", { data: [user] });
  api.respond("GET", "/api/admin/resources/teams", { data: [] });
  api.respond("GET", "/api/admin/resources/project-members", { data: [] });
  api.respond("GET", "/api/admin/resources/announcements", { data: [] });
  api.respond("GET", "/api/admin/usage/timeseries", { data: [] });
  api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [{ id: "key-overview", project_id: "prj_ui", name: "Console key", key_prefix: "sk-ui", key_suffix: "1234", allowed_models: [], status: "active" }] } }), () => {});
  api.replaceResponse("GET", "/api/admin/usage/breakdown", {
    projects: [], api_keys: [{ id: "key-overview", request_count: 12, input_tokens: 18000, output_tokens: 4200, total_tokens: 22200, estimated_cost_usd: 0.62 }],
    models: [{ id: "fixture-model", request_count: 12, input_tokens: 18000, output_tokens: 4200, total_tokens: 22200, estimated_cost_usd: 0.62 }],
    members: [], providers: [], provider_resources: [], cost_centers: [],
  });
  api.replaceResponse("GET", "/api/admin/overview", {
    summary: { request_count: 12, input_tokens: 18000, output_tokens: 4200, total_tokens: 22200, cached_input_tokens: 0, estimated_cost_usd: 0.62, errors: 0 },
    projects: [], models: [], providers: [], provider_resources: [], alerts: [],
  });
}

for (const role of ["team_leader", "user", "consumer"] as const) {
  test.describe(`member overview ${role}`, () => {
    test.use({ sessionUser: { ...user, role } });
    test("member overview hides recent failures and shows three equal third-row cards", async ({ page, api }, info) => {
      installOverviewFixtures(api);
      await page.goto("/overview/");
      await expect(page.getByRole("heading", { name: "模型成本排行", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "API Key 成本排行", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Token 结构", exact: true })).toBeVisible();
      await expect(page.getByText("最近失败请求", { exact: true })).toHaveCount(0);

      // The Token mix moved out of the chart row, which now holds two panels.
      const chartGrid = page.locator(".role-overview [data-ui=summary-grid]").first();
      await expect(chartGrid.locator(":scope > [data-ui=summary-panel]")).toHaveCount(2);
      expect(await chartGrid.evaluate(element => new Set(Array.from(element.children, child => child.getBoundingClientRect().x)).size)).toBe(2);

      // The third row holds three equal-width cards on a wide desktop.
      const bottom = page.locator(".role-overview [data-ui=summary-grid]").nth(1);
      await expect(bottom.locator(":scope > [data-ui=summary-panel]")).toHaveCount(3);
      await page.setViewportSize({ width: 1440, height: 900 });
      const widths = await bottom.locator(":scope > [data-ui=summary-panel]").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
      expect(widths).toHaveLength(3);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
      // Every card stretches to the tallest one, and rows inside share one height.
      const heights = await bottom.locator(":scope > [data-ui=summary-panel]").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
      expect(heights).toHaveLength(3);
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      const rankRowHeights = await bottom.locator(".usage-rank-row").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
      expect(rankRowHeights.length).toBeGreaterThan(1);
      expect(Math.max(...rankRowHeights) - Math.min(...rankRowHeights)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await chartGrid.scrollIntoViewIfNeeded();
      await capture(page, info, chartGrid, `member-overview-chart-${role}`, "成员总览：第二行两张卡片", "section");
      await bottom.scrollIntoViewIfNeeded();
      await capture(page, info, bottom, `member-overview-cards-${role}`, "成员总览：第三行三张等分卡片", "section");

      // Below 760px the same row stacks into one column without overflow.
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await bottom.evaluate(element => new Set(Array.from(element.children, child => child.getBoundingClientRect().x)).size)).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  });
}

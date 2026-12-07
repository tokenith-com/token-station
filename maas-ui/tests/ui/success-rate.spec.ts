import { capture, expect, test } from "./harness";
import { shellResponses, user } from "./fixtures/shell";

test.use({ sessionUser: { ...user, role: "team_leader" } });

// Slow-but-successful requests used to render amber, which made normal chat
// latency look like an incident. They now use a muted green so the panel stays
// calm while failures remain unmistakable.
for (const theme of ["light", "dark"] as const) {
  test(`request health timeline uses a muted green for slow requests (${theme})`, async ({ context, page, api }, info) => {
    await context.addInitScript(`localStorage.setItem("tokenhub.theme", ${JSON.stringify(theme)})`);
    const overview = shellResponses().get("GET /api/admin/overview") as { summary: Record<string, number> };
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, summary: { ...overview.summary, request_count: 9, success_count: 6, errors: 3 } });
    api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0, prepaid_usage: false });
    api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), query => {
      expect(["", "page=1&page_size=1000&limit=1000"]).toContain(query.toString());
    });
    api.respond("GET", "/api/admin/users", { data: [user] });
    for (const path of ["resources/teams", "resources/announcements", "usage/timeseries"]) api.respond("GET", `/api/admin/${path}`, { data: [] });
    const logs = [
      ...[0, 1, 2].map(index => ({ id: `fast-${index}`, request_id: `fast-${index}`, project_id: "prj_ui", api_key_id: "", model: "fixture-model", status_code: 200, error_code: "", latency_ms: 400, created_at: "2026-09-07T01:00:00Z" })),
      ...[0, 1, 2].map(index => ({ id: `slow-${index}`, request_id: `slow-${index}`, project_id: "prj_ui", api_key_id: "", model: "fixture-model", status_code: 200, error_code: "", latency_ms: 12000, created_at: "2026-09-07T01:01:00Z" })),
      ...[0, 1, 2].map(index => ({ id: `failed-${index}`, request_id: `failed-${index}`, project_id: "prj_ui", api_key_id: "", model: "fixture-model", status_code: 500, error_code: "provider_error", latency_ms: 900, created_at: "2026-09-07T01:02:00Z" })),
    ];
    api.define("GET", "/api/admin/audit/requests", () => ({ json: {
      data: logs, pagination: { page: 1, page_size: 100, total: logs.length, total_pages: 1 }, summary: { all: logs.length, ok: 6, error: 3, average_latency_ms: 4433 },
    } }), query => {
      expect(["20", "100"]).toContain(query.get("page_size"));
      expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: query.get("page_size"), status: "all", q: "", ...(query.get("page_size") === "20" ? { range: "today" } : {}) });
    });
    await page.goto("/overview/");
    await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", theme);
    const panel = page.locator('[data-ui="summary-panel"]').filter({ has: page.getByRole("heading", { name: "请求健康时间线", exact: true }) });
    await expect(panel.getByText("偏慢", { exact: true })).toBeVisible();
    // The slow slice must be green, not amber.
    const slowColor = await panel.locator(".usage-health-legend .warning").evaluate(element => getComputedStyle(element).backgroundColor);
    const [red, green, blue] = slowColor.match(/\d+/g)!.map(Number);
    expect(green, `slow slice must be green-dominant, got ${slowColor}`).toBeGreaterThan(red);
    expect(green).toBeGreaterThan(blue);
    const successColor = await panel.locator(".usage-health-legend .success").evaluate(element => getComputedStyle(element).backgroundColor);
    expect(slowColor).not.toBe(successColor);
    await expect(panel.locator(".usage-health-bar")).toHaveCount(100);
    await panel.scrollIntoViewIfNeeded();
    await capture(page, info, panel, `request-health-slow-green-${theme}`, "请求健康时间线：偏慢使用浅绿", "section");
  });
}

for (const total of [6, 243]) {
const percentage = total === 6 ? "16.67%" : "0.41%";
test(`success-rate: one success out of ${total} requests`, async ({ page, api }, info) => {
  const overview = shellResponses().get("GET /api/admin/overview") as { summary: Record<string, number> };
  api.replaceResponse("GET", "/api/admin/overview", { ...overview, summary: { ...overview.summary, request_count: total, success_count: 1, errors: 0 } });
  api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0, prepaid_usage: false });
  api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), query => {
    expect(["", "page=1&page_size=1000&limit=1000"]).toContain(query.toString());
  });
  api.respond("GET", "/api/admin/users", { data: [user] });
  for (const path of ["resources/teams", "resources/announcements", "usage/timeseries"]) api.respond("GET", `/api/admin/${path}`, { data: [] });
  api.define("GET", "/api/admin/audit/requests", () => ({ json: {
    data: Array.from({ length: 6 }, (_, i) => ({ id: `success-log-${i}`, request_id: `success-request-${i}`, model: "fixture-model", status_code: i === 0 ? 200 : 499, error_code: i === 0 ? "" : "request_cancelled", latency_ms: 10, created_at: "2026-09-07T01:00:00Z" })),
    pagination: { page: 1, page_size: 20, total, total_pages: Math.ceil(total / 20) }, summary: { all: total, ok: 1, error: 0, average_latency_ms: 10 },
  } }), query => {
    expect(["20", "100"]).toContain(query.get("page_size"));
    expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: query.get("page_size"), status: "all", q: "", ...(query.get("page_size") === "20" ? { range: "today" } : {}) });
  });
  api.respond("GET", "/api/admin/audit/requests/success-request-0", { log: { request_id: "success-request-0", model: "fixture-model", status_code: 200 }, usage: [], attempts: [] });
  await page.goto("/overview/");
  await expect(page.getByRole("article").filter({ hasText: "成功率" })).toContainText(percentage);
  await expect(page.getByRole("article").filter({ hasText: "成功率" })).toContainText(`1 / ${total}`);
  await capture(page, info, page.locator("main"), `success-rate-overview-${total}`, `团队总览：1 / ${total} 次成功`, "viewport");
  await page.goto("/audit/");
  await expect(page.locator(".request-metrics .metric").filter({ hasText: "成功率" })).toContainText(percentage);
  await capture(page, info, page.locator("main"), `success-rate-audit-${total}`, `请求日志：成功率 ${percentage}`, "viewport");
});

}

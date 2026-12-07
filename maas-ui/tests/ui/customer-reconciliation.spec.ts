import { expectFilterRow, expectFormActionRow, expectRefreshButton, expectSharedTable, expectTableEmpty, expectTokenCss } from "./shared-layout";
import { capture, expect, test } from "./harness";
import { inspectSelectGeometry, inspectTableFrames, inspectUI } from "./ui-inspection";
import { user } from "./fixtures/shell";
const base = "/api/admin/customer-reconciliation";
const customer = { id: "customer-fixture", name: "Synthetic Customer", project_id: "project-fixture", project_name: "Synthetic Project" };
const job = { id: "snapshot-fixture", kind: "snapshot", team_id: customer.id, status: "completed", created_at: "2026-09-01T00:00:00Z", expires_at: "2026-09-08T00:00:00Z", row_count: 2 };
for (const mobile of [false, true]) test(`customer-reconciliation: ${mobile ? "mobile" : "desktop"} previews and exports a customer snapshot`, async ({ page, api }, info) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  api.respond("GET", "/api/admin/api-keys", { data: [
    { id: "customer-key", name: "Project Key", project_id: customer.project_id },
    { id: "another-key", name: "Other Key", project_id: "other-project" },
  ] });
  api.respond("GET", `${base}/customers`, { data: [customer, { ...customer, id: "customer-second", name: "Second Customer", project_id: "other-project", project_name: "Second Project" }] });
  let exported = false;
  let created = false;
  let snapshotReady = false;
  let completePreview!: () => void;
  const previewReady = new Promise<void>(resolve => { completePreview = resolve; });
  api.define("GET", `${base}/jobs`, () => ({
    json: { data: exported ? [{ ...job, id: "export-fixture", kind: "export", snapshot_id: job.id, format: "xlsx" }] : created ? [{ ...job, status: snapshotReady ? "completed" : "queued" }] : [] },
  }));
  api.define("POST", `${base}/snapshots`, input => { expect(input.body).toMatchObject({ team_id: customer.id, from: "2026-08-01", to: "2026-09-01" }); created = true; return { status: 202, json: { ...job, status: "queued" } }; });
  const firstPage = { job, customer, query: { team_id: customer.id, from: "2026-08-01", to: "2026-09-01", timezone: "UTC" }, summary: { requests: 2, success: 2, failed: 0, unknown_outcome: 0, unknown_amount: 0, incomplete: 0, known_amount: "1.250000", wallet_debit: "1.250000", unknown_debit: 0, partial: false, groups: [{ dimension: "model", value: "synthetic-model", currency: "USD", requests: 1, known_amount: "1.250000", unknown: 0 }] }, rows: [{ id: "row-fixture", request_id: "request-fixture", at: "2026-08-15T00:00:00Z", model: "synthetic-model", key_id: "key-fixture", key_name: "Synthetic Key", outcome: "success", amount: "1.250000", wallet_debit: "1.250000", currency: "USD", state: "estimated", time_basis: "request_admission", lines: [{ kind: "input", units: 1250000, rate: "1", amount: "1.25" }] }], page: 1, page_size: 1 };
  api.define("GET", `${base}/jobs/${job.id}`, async ({ query }) => {
    await previewReady;
    if (query.get("page") !== "2") return { json: firstPage };
    return { json: { ...firstPage, page: 2, rows: [{ ...firstPage.rows[0], id: "second-row", request_id: "second-request" }] } };
  }, query => {
    if (query.size !== 0) {
      expect(query.size).toBe(1);
      expect(["1", "2"]).toContain(query.get("page"));
    }
  });
  api.define("POST", `${base}/jobs/${job.id}/exports`, input => { expect(input.body).toEqual({ format: "xlsx" }); exported = true; return { status: 202, json: { ...job, id: "export-fixture", kind: "export", status: "queued" } }; });
  api.respond("GET", `${base}/jobs/export-fixture/download`, "synthetic-download");
  await page.goto("/customer-reconciliation/");
  await expect(page.locator(".customer-reconciliation").getByRole("heading", { name: "对账中心", exact: true })).toHaveCount(0);
  const picker = page.getByRole("combobox", { name: "客户", exact: true });
  await expect(picker).toHaveValue(customer.name);
  const reconciliation = page.locator(".customer-reconciliation");
  const panels = reconciliation.locator('[data-ui="summary-panel"], [data-ui="data-list"]');
  const jobs = panels.filter({ has: page.getByRole("heading", { name: "预览任务", exact: true }) });
  const fields = reconciliation.locator("form [data-ui='form-section']");
  const periodMode = fields.getByLabel("账期方式");
  const projectHint = reconciliation.locator(".reconciliation-customer-project");
  await expect(projectHint).toHaveText(/关联项目：Synthetic Project/);
  await expectTableEmpty(jobs.getByRole("table", { name: "预览任务", exact: true }), "暂无预览任务");
  const [formBounds, jobsBounds] = await Promise.all([fields.boundingBox(), jobs.boundingBox()]);
  expect(Math.abs(formBounds!.x - jobsBounds!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(formBounds!.width - jobsBounds!.width)).toBeLessThanOrEqual(1);
  await expect(fields.getByLabel("账期时区").locator('option[value="Asia/Tokyo"]')).toHaveCount(1);
  await expect(fields.getByLabel("API Key ID").locator('option[value="customer-key"]')).toHaveCount(1);
  await expect(fields.getByLabel("API Key ID").locator('option[value="another-key"]')).toHaveCount(0);
  await expect(fields.getByLabel("模型 ID").locator('option[value="ui-review-model"]')).toHaveCount(1);
  for (const mode of ["custom", "month"]) {
    await periodMode.selectOption(mode);
    expect(await inspectSelectGeometry(reconciliation)).toEqual([]);
    if (!mobile) {
      const positions = [];
      for (const control of (await fields.locator("input, select").all()).slice(0, 3)) {
        const shell = control.locator('xpath=ancestor::*[@data-ui="input-shell"][1]');
        const surface = await shell.count() ? shell : control;
        await expectTokenCss(surface, "height", "--control-h-md");
        positions.push((await surface.boundingBox())!.y);
      }
      expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(1);
    }
  }
  const pickerFrame = page.locator(".reconciliation-customer-picker");
  await expect(pickerFrame).toHaveAttribute("data-open", "false");
  const pickerArrow = pickerFrame.locator('[data-ui="input-shell"] > svg');
  await expect(pickerArrow).toBeVisible();
  await expect(pickerArrow).toHaveCSS("pointer-events", "none");
  await capture(page, info, page.locator(".customer-reconciliation"), `customer-picker-arrow-${mobile ? "mobile" : "desktop"}`, "客户字段显示下拉箭头", "viewport");
  await picker.click();
  await expect(pickerFrame).toHaveAttribute("data-open", "true");
  await picker.fill("missing");
  await expect(pickerFrame.getByRole("status")).toHaveText("没有匹配的客户");
  await picker.fill("SECOND");
  await expect(page.getByRole("listbox", { name: "客户", exact: true }).getByRole("option")).toHaveCount(1);
  await capture(page, info, page.locator(".customer-reconciliation"), `customer-picker-${mobile ? "mobile" : "desktop"}`, "客户搜索与选择合并为一个下拉框", "viewport");
  await page.getByRole("option", { name: "Second Customer" }).click();
  await expect(picker).toHaveValue("Second Customer");
  await expect(projectHint).toHaveText(/关联项目：Second Project/);
  await expect(fields.getByLabel("API Key ID").locator('option[value="another-key"]')).toHaveCount(1);
  await picker.click();
  await picker.fill("Synthetic");
  await picker.press("Enter");
  await expect(picker).toHaveValue(customer.name);
  try {
    await page.getByRole("button", { name: "预览消费", exact: true }).click();
    await expect(jobs.locator('[data-ui="alert"]')).toContainText("排队中");
    await expect(jobs.getByRole("row").getByText("排队中")).toBeVisible();
    await expect(jobs.getByRole("button", { name: "取消任务", exact: true })).toHaveCount(1);
    await expect(reconciliation.getByRole("heading", { name: "预览任务", exact: true })).toHaveCount(1);
  } finally {
    snapshotReady = true;
    completePreview();
  }
  await expect(page.getByText("request-fixture", { exact: true })).toBeVisible();
  const summary = page.getByRole("table", { name: "分组汇总", exact: true });
  const detail = page.getByRole("table", { name: "调用明细", exact: true });
  await expect(summary.getByText("synthetic-model", { exact: true })).toBeVisible();
  await expect(summary.getByRole("cell", { name: "1.25", exact: true })).toBeVisible();
  const summaryScroll = reconciliation.getByRole("region", { name: "分组汇总", exact: true });
  expect(await summaryScroll.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("combobox", { name: "汇总维度" }).selectOption("day");
  await expect(summary.getByRole("columnheader", { name: "分组" })).toBeVisible();
  await expectTableEmpty(summary, "当前汇总维度暂无数据");
  await page.getByRole("combobox", { name: "汇总维度" }).selectOption("model");
  const pagination = page.getByRole("navigation", { name: "明细分页", exact: true });
  await expect(pagination).toHaveAttribute("data-ui", "pagination");
  await pagination.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.getByText("second-request", { exact: true })).toBeVisible();
  await expect(pagination.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
  await pagination.getByRole("button", { name: "上一页", exact: true }).click();
  await expect(page.getByText("request-fixture", { exact: true })).toBeVisible();
  await expect(pagination.getByRole("button", { name: "上一页", exact: true })).toBeDisabled();
  await page.reload();
  await expect(jobs.getByRole("columnheader", { name: "账期区间" })).toBeVisible();
  const toolbar = jobs.locator('[data-ui="filter-bar"]');
  const view = toolbar.getByRole("combobox", { name: "对账中心", exact: true });
  const status = toolbar.getByRole("combobox", { name: "任务状态" });
  const search = toolbar.getByRole("searchbox", { name: "搜索预览任务" });
  await expectFilterRow(view, search, !mobile);
  await expectFilterRow(status, search, !mobile);
  await expectSharedTable(jobs.getByRole("table", { name: "预览任务", exact: true }));
  await status.selectOption("running");
  await expect(jobs.getByText("没有匹配的任务")).toBeVisible();
  await status.selectOption("completed");
  await search.fill(job.id);
  await expect(jobs.getByRole("row").last()).toContainText(/2026.*8.*1.*8.*31/);
  await expect(jobs.locator(`time[datetime="${job.created_at}"]`)).toBeVisible();
  await expect(jobs.getByText(job.id, { exact: true })).toHaveCount(0);
  await jobs.getByRole("button", { name: "恢复预览", exact: true }).click();
  await expect(page.getByText("request-fixture", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/^开始日期\*?$/)).toHaveValue("2026-08-01");
  await detail.locator("details summary").click();
  await expect(page.getByText("input: 1250000 ÷ 1,000,000 × 1 = 1.25 USD", { exact: true })).toBeVisible();
  for (const [name, id] of [["预览任务", "jobs"], ["分组汇总", "groups"], ["调用明细", "requests"]]) {
    const panel = panels.filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expectSharedTable(panel.getByRole("table", { name, exact: true }));
    await expectTokenCss(panel.getByRole("heading", { name, exact: true }), "font-size", "--text-md");
    const bounds = await panel.boundingBox();
    expect(Math.abs(bounds!.x - formBounds!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds!.width - formBounds!.width)).toBeLessThanOrEqual(1);
    await panel.getByRole("region", { name, exact: true }).evaluate(scroller => { scroller.scrollLeft = 0; });
    await panel.scrollIntoViewIfNeeded();
    await capture(page, info, panel, `reconciliation-${id}-${mobile ? "mobile" : "desktop"}`, name, "viewport");
  }
  expect(await inspectTableFrames(reconciliation)).toEqual([]);
  await inspectUI(reconciliation);
  await page.locator(".reconciliation-preview").scrollIntoViewIfNeeded();
  await capture(page, info, page.locator(".customer-reconciliation"), `customer-reconciliation-${mobile ? "mobile" : "desktop"}`, "对账中心：客户消费快照与明细", "viewport");
  await expectTokenCss(reconciliation.locator(".reconciliation-preview"), "row-gap", "--space-4");
  expect(await inspectSelectGeometry(reconciliation)).toEqual([]);
  await expectFormActionRow(page.getByRole("combobox", { name: "导出格式" }), page.getByRole("button", { name: "导出对账包", exact: true }));
  await page.locator(".reconciliation-export").scrollIntoViewIfNeeded();
  await capture(page, info, page.locator(".customer-reconciliation"), `reconciliation-export-spacing-${mobile ? "mobile" : "desktop"}`, "调用明细间距与导出控件底部对齐", "viewport");
  await page.getByRole("button", { name: "导出对账包", exact: true }).click();
  const historyToolbar = reconciliation.locator('[data-ui="data-list"]').filter({ has: page.getByRole("table", { name: "导出记录" }) }).locator('[data-ui="filter-bar"]');
  const historyView = historyToolbar.getByRole("combobox", { name: "对账中心", exact: true });
  await expect(historyView).toHaveValue("history");
  await expectFilterRow(historyView, historyToolbar.getByRole("searchbox", { name: "搜索导出记录" }), !mobile);
  const refresh = historyToolbar.getByRole("button", { name: "刷新", exact: true });
  await expectRefreshButton(refresh);
  await expect(page.getByRole("button", { name: "下载", exact: true })).toBeVisible();
  const historyReads = () => api.calls.filter(call => call.method === "GET" && call.path === `${base}/jobs`).length;
  const reads = historyReads();
  await refresh.click();
  await expect.poll(historyReads).toBeGreaterThan(reads);
  await page.getByRole("button", { name: "下载", exact: true }).click();
});
test("customer-reconciliation: rejects ambiguous mapping in the UI", async ({ page, api }) => {
  api.respond("GET", "/api/admin/api-keys", { data: [
    { id: "customer-key", name: "Project Key", project_id: customer.project_id },
    { id: "another-key", name: "Other Key", project_id: "other-project" },
  ] });
  api.respond("GET", `${base}/customers`, { data: [{ ...customer, mapping_error: "shared_project" }] });
  api.respond("GET", `${base}/jobs`, { data: [] });
  await page.goto("/customer-reconciliation/");
  await expect(page.getByRole("button", { name: "预览消费", exact: true })).toBeDisabled();
  await expect(page.getByText("客户必须关联且仅关联一个独占项目，请先修正团队与项目关系。")).toBeVisible();
});

test.describe("customer-reconciliation: team leader denied", () => {
  test.use({ sessionUser: { ...user, role: "team_leader", team_id: "synthetic-team" } });
  test("hides the menu and rejects direct page access", async ({ page, api }, info) => {
    api.respond("GET", "/api/admin/resources/project-members", { data: [] });
    api.respond("GET", "/api/admin/teams/synthetic-team/wallet", { wallet: { team_id: "synthetic-team", balance_micros: 0 }, currency: "USD", paid_calls_enabled: false });
    for (const path of ["users", "resources/teams", "resources/announcements"]) api.respond("GET", `/api/admin/${path}`, { data: [] });
    api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), () => {});
    api.define("GET", "/api/admin/audit/requests", () => ({ json: { data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 }, summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 } } }), () => {});
    api.define("GET", "/api/admin/usage/timeseries", () => ({ json: { data: [] } }), () => {});
    await page.goto("/customer-reconciliation/");
    await expect(page.getByRole("button", { name: "对账中心", exact: true })).toHaveCount(0);
    await expect(page.locator(".customer-reconciliation")).toHaveCount(0);
    await expect(page.locator(".app-shell")).toBeVisible();
    await capture(page, info, page.locator(".app-shell"), "reconciliation-team-leader-denied", "团队管理者无对账中心权限", "viewport");
  });
});


test("customer-reconciliation: an empty snapshot uses shared empty rows in both tables", async ({ page, api }) => {
  const emptyJob = { ...job, row_count: 0 };
  api.respond("GET", "/api/admin/api-keys", { data: [] });
  api.respond("GET", `${base}/customers`, { data: [customer] });
  api.respond("GET", `${base}/jobs`, { data: [emptyJob] });
  api.respond("GET", `${base}/jobs/${job.id}`, {
    job: emptyJob, customer,
    query: { team_id: customer.id, from: "2026-08-01", to: "2026-09-01", timezone: "UTC" },
    summary: { requests: 0, success: 0, failed: 0, unknown_outcome: 0, unknown_amount: 0, known_amount: "0", wallet_debit: "0", unknown_debit: 0, incomplete: 0, groups: [] },
    rows: [], page: 1, page_size: 20,
  });
  await page.goto("/customer-reconciliation/");
  await page.getByRole("button", { name: "恢复预览", exact: true }).click();
  for (const [name, title] of [
    ["分组汇总", "当前汇总维度暂无数据"],
    ["调用明细", "暂无调用明细"],
  ]) {
    await expectTableEmpty(page.getByRole("table", { name, exact: true }), title);
  }
  await expect(page.getByRole("navigation", { name: "明细分页" })).toHaveCount(0);
});

test("the export history filters, changes pages and cancels a queued export", async ({ page, api }) => {
  api.respond("GET", "/api/admin/api-keys", { data: [] });
  api.respond("GET", `${base}/customers`, { data: [customer] });
  let jobs = Array.from({ length: 11 }, (_, index) => ({
    ...job, id: `archive-job-${String(index + 1).padStart(2, "0")}`, kind: "export", format: "zip",
    status: index === 10 ? "queued" : "completed",
  }));
  const last = jobs[10];
  api.define("GET", `${base}/jobs`, () => ({ json: { data: jobs } }));
  api.define("POST", `${base}/jobs/${last.id}/cancel`, ({ body }) => {
    expect(body).toEqual({});
    const cancelled = { ...last, status: "cancelled" };
    jobs = [...jobs.slice(0, 10), cancelled];
    return { json: cancelled };
  });
  await page.goto("/customer-reconciliation/");
  await page.getByRole("combobox", { name: "对账中心", exact: true }).selectOption("history");
  const history = page.getByRole("table", { name: "导出记录", exact: true });
  const pending = history.getByRole("row").filter({ hasText: last.id });
  await expect(history.getByText(jobs[0].id, { exact: true })).toBeVisible();
  await expect(pending).toHaveCount(0);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(pending).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索导出记录" });
  await search.fill("unmatched archive");
  await expect(history.getByText("没有匹配的任务")).toBeVisible();
  await search.fill(last.id);
  await expect(pending).toBeVisible();
  await pending.getByRole("button", { name: "取消任务", exact: true }).click();
  await expect(pending).toContainText("已取消");
  await expect(pending.getByRole("button", { name: "取消任务", exact: true })).toHaveCount(0);
});

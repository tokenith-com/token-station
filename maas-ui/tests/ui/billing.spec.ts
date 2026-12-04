import type { Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect, openBilling, capture } from "./harness";
import { installStatementCustomers, readStatementQuery, statementResponse } from "./fixtures/billing";
import { model, project } from "./fixtures/shell";
import { statements } from "./scenarios/billing";

test.beforeEach(({ api }) => installStatementCustomers(api));

async function customer(form: Locator) {
  await form.getByRole("combobox", { name: "客户名称", exact: true }).fill("review");
  const options = form.getByRole("listbox", { name: "客户名称" }).getByRole("option");
  await expect(options).toHaveCount(1);
  await options.first().click();
  await form.getByRole("combobox", { name: /^搜索(?:客户)?项目$/ }).click();
  await form.getByRole("option", { name: new RegExp(project.name) }).click();
}
for (const scenario of statements) {
  test(`billing ${scenario.id}`, async ({ page, api }, testInfo) => {
    api.define("POST", "/api/admin/billing/statements", input => ({ json: statementResponse(readStatementQuery(input.body), scenario.state) }));
    await openBilling(page);
    const form = page.getByRole("region", { name: "费用对账单", exact: true });
    await form.getByLabel("对账单类型").selectOption(scenario.side);
    await expect(form.getByLabel("对账单币种")).toHaveValue("USD");
    await expect(form.getByLabel("手动汇率：1 USD 兑目标币种")).toHaveCount(0);
    await expect(form.getByLabel(/^结束日期\*?$/)).toHaveValue("2026-09-30");
    if (scenario.side !== "provider") await customer(form);
    await form.getByRole("button", { name: "预览对账单", exact: true }).click();
    await expect(form.getByRole("button", { name: "导出当前预览 CSV", exact: true })).toBeVisible();
    const query = readStatementQuery(api.calls.find(call => call.method === "POST")?.body);
    expect(query).toEqual({
      side: scenario.side, from: "2026-09-01", to: "2026-10-01", timezone: "Asia/Shanghai",
      customer: scenario.side === "provider" ? "" : "UI Review Customer",
      project_ids: scenario.side === "provider" ? [] : [project.id],
      provider_id: "", resource_id: "", model: "",
      display_currency: "USD", display_exchange_rate: "1",
    });
    if (scenario.state === "audio") {
      await expect(form.getByRole("cell", { name: "音频秒数: 12.5", exact: true })).toBeVisible();
      await expect(form.getByRole("cell", { name: "音频秒数: 0", exact: true })).toBeVisible();
      for (const details of await form.locator("details").all()) {
        if (await details.getAttribute("open") === null) await details.locator("summary").click();
      }
      await expect(form.getByText("音频秒数: 12.5 × US$0.02 = US$0.25", { exact: true })).toBeVisible();
      await expect(form.getByText("音频秒数: 0 × US$0.02 = US$0.00", { exact: true })).toBeVisible();
      await expect(form.getByText(/\/ 1M =/)).toHaveCount(0);
      await expect(form.locator(".statement-amount").first()).toContainText("换算金额：US$0.25");
      await expect(form.locator(".statement-conversion .statement-summary")).toContainText("US$0.25");
    } else if (scenario.state === "pending") {
      await expect(form.getByRole("alert")).toContainText("未知金额: 1");
      await expect(form.getByText("US$0.00", { exact: true })).toBeVisible();
      await expect(form.getByText("未知", { exact: true })).toBeVisible();
    } else if (scenario.state === "complete") {
      await expect(form.getByText(model.name, { exact: true }).first()).toBeVisible();
      if (scenario.side === "margin") await expect(form.getByText(/预计毛利.*0\.48/).first()).toBeVisible();
    } else {
      await expect(form.locator("thead")).toBeVisible();
      await expect(form.locator("tbody tr")).toHaveCount(1);
      await expect(form.locator("tbody .ui-table-empty")).toHaveText("暂无数据");
      await expect(form.locator("tbody .ui-empty-state")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    }
    await form.evaluate(element => element.scrollIntoView({ block: "start" }));
    await capture(page, testInfo, form, `${scenario.id}-form`, `${scenario.title}：表单`, "viewport");
    await form.locator(".statement-summary").first().evaluate(element => element.scrollIntoView({ block: "start" }));
    await capture(page, testInfo, form, `${scenario.id}-results`, `${scenario.title}：结果`, "viewport");
    if (scenario.side === "tenant" && scenario.state === "complete") {
      const downloadEvent = page.waitForEvent("download");
      await form.getByRole("button", { name: "导出当前预览 CSV", exact: true }).click();
      const download = await downloadEvent;
      const csv = await readFile((await download.path())!, "utf8");
      expect(csv).toContain('"UI Review Customer"');
      expect(csv).toContain('"1.08"');
      expect(api.calls.filter(call => call.method === "POST")).toHaveLength(1);
      await form.getByLabel(/^开始日期\*?$/).fill("2026-08-01");
      await expect(form.getByRole("button", { name: "导出当前预览 CSV", exact: true })).toHaveCount(0);
    }
  });
}

test("billing uses an inclusive final day and keeps the project chevron at the right edge", async ({ page, api }, info) => {
  api.define("POST", "/api/admin/billing/statements", ({ body }) => {
    const query = readStatementQuery(body);
    expect(query).toMatchObject({ from: "2026-09-07", to: "2026-09-08" });
    return { json: statementResponse(query, "empty") };
  });
  await openBilling(page);
  const form = page.getByRole("region", { name: "费用对账单", exact: true });
  const control = form.locator(".billing-project-control");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 1440) {
      const [customerField, modelField] = await Promise.all([
        form.getByRole("combobox", { name: "客户名称", exact: true }).boundingBox(),
        form.getByLabel("对外模型（留空为全部）").boundingBox(),
      ]);
      expect(Math.abs(customerField!.y - modelField!.y)).toBeLessThanOrEqual(1);
    }
    const position = await control.evaluate(root => {
      const arrow = root.querySelector(".billing-project-chevron")!.getBoundingClientRect();
      const frame = root.getBoundingClientRect();
      return { rightGap: frame.right - arrow.right, center: arrow.x - frame.x - frame.width / 2 };
    });
    expect(position.rightGap).toBeGreaterThanOrEqual(10);
    expect(position.rightGap).toBeLessThanOrEqual(16);
    expect(position.center).toBeGreaterThan(0);
  }
  await form.getByLabel(/^开始日期\*?$/).fill("2026-09-07");
  await form.getByLabel(/^结束日期\*?$/).fill("2026-09-07");
  await customer(form);
  const preview = form.getByRole("button", { name: "预览对账单", exact: true });
  const actions = form.locator(".billing-form-actions");
  expect(Math.abs((await preview.boundingBox())!.x - (await actions.boundingBox())!.x)).toBeLessThanOrEqual(1);
  await preview.scrollIntoViewIfNeeded();
  await capture(page, info, form, "statement-inclusive-date-project-picker", "结束日期含当天，项目选择箭头靠右", "viewport");
  await preview.click();
  await expect(form.getByRole("heading", { name: "预览结果" })).toBeVisible();
});

test("billing request failure is actionable", async ({ page, api }, testInfo) => {
  api.define("POST", "/api/admin/billing/statements", () => ({ status: 503, json: { error: { code: "fixture_unavailable", message: "Statement service unavailable" } } }));
  await openBilling(page);
  const form = page.getByRole("region", { name: "费用对账单", exact: true });
  await customer(form);
  await form.getByRole("button", { name: "预览对账单", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("Statement service unavailable");
  await expect(form.getByRole("button", { name: "预览对账单", exact: true })).toBeEnabled();
  await expect(form.getByRole("button", { name: "导出当前预览 CSV", exact: true })).toHaveCount(0);
  await capture(page, testInfo, form, "statement-error", "对账单失败与重试入口");
});

test("billing loading prevents duplicate submissions", async ({ page, api }, testInfo) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  api.define("POST", "/api/admin/billing/statements", async input => {
    await wait;
    return { json: statementResponse(readStatementQuery(input.body), "complete") };
  });
  try {
    await openBilling(page);
    const form = page.getByRole("region", { name: "费用对账单", exact: true });
    await customer(form);
    await form.getByRole("button", { name: "预览对账单", exact: true }).click();
    await expect(form.getByRole("button", { name: "生成中", exact: true })).toBeDisabled();
    await expect(form.getByLabel(/^开始日期\*?$/)).toBeDisabled();
    await capture(page, testInfo, form, "statement-loading", "加载中：阻止重复提交");
    release();
    await expect(form.getByRole("button", { name: "导出当前预览 CSV", exact: true })).toBeVisible();
    expect(api.calls.filter(call => call.method === "POST")).toHaveLength(1);
  } finally { release(); }
});

test("billing mobile retains statement actions", async ({ page, api }, testInfo) => {
  api.define("POST", "/api/admin/billing/statements", input => ({ json: statementResponse(readStatementQuery(input.body), "pending") }));
  await page.setViewportSize({ width: 390, height: 844 });
  await openBilling(page);
  const form = page.getByRole("region", { name: "费用对账单", exact: true });
  await form.getByLabel("对账单类型").selectOption("provider");
  await form.getByRole("button", { name: "预览对账单", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("未知金额: 1");
  await expect(form.getByRole("button", { name: "导出当前预览 CSV", exact: true })).toBeEnabled();
  await expect.poll(() => form.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await form.evaluate(element => element.scrollIntoView({ block: "start" }));
  await capture(page, testInfo, form, "statement-mobile-form", "手机：对账单表单", "viewport");
  await form.evaluate(element => element.scrollIntoView({ block: "end" }));
  await capture(page, testInfo, form, "statement-mobile-results", "手机：对账单状态与导出", "viewport");
});

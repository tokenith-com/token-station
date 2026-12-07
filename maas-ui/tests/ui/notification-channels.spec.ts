import type { AdminResource } from "../../features/admin/core/types";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { securityOperator } from "./fixtures/role-accounts";
import { test, expect, capture } from "./harness";
import { expectCompactFilterGaps, expectFilterRow } from "./shared-layout";

const scenarios = ["webhook-success", "email-success", "email-failure", "request-failure", "loading", "empty", "disabled"] as const;

function testNotificationChannel(scenario: typeof scenarios[number], asSecurity = false) {
  test(`notification-channels ${scenario}`, async ({ page, api }, testInfo) => {
    if (asSecurity) installMenuPatrolReads(api, securityOperator);
    const email = scenario.startsWith("email");
    const channel: AdminResource = {
      id: "ntf_ui", kind: "notification-channels", name: email ? "UI Email" : "UI Webhook",
      status: scenario === "disabled" ? "disabled" : "active",
      fields: email ? { type: "email", smtp_host: "smtp.example.test", smtp_from: "sender@example.test", email_to: "ops@example.test", smtp_password: "********" }
        : { type: "webhook", webhook_url: "********" },
    };
    const listPath = "/api/admin/resources/notification-channels";
    const channels = { data: scenario === "empty" ? [] : [channel] };
    if (asSecurity) api.replaceResponse("GET", listPath, channels);
    else api.respond("GET", listPath, channels);
    let release: (() => void) | undefined;
    const pending = new Promise<void>(resolve => { release = resolve; });
    api.define("POST", "/api/admin/resources/notification-channels/ntf_ui/test", async input => {
      expect(input.body).toBeUndefined();
      if (scenario === "loading") await pending;
      if (scenario === "request-failure") return { status: 404, json: { error: { message: "Notification channel not found" } } };
      return { json: { id: "dlv_ui", channel_id: channel.id, channel: channel.fields?.type, status: scenario === "email-failure" ? "failed" : "success", ...(scenario === "email-failure" ? { error: "SMTP authentication failed" } : {}) } };
    });
    await page.goto("/notification-channels");
    if (email) await page.getByRole("combobox", { name: "通知渠道类型" }).selectOption("email");
    const panel = page.getByRole("region", { name: "渠道配置", exact: true });
    const send = panel.getByRole("button", { name: "发送测试通知", exact: true });
    if (scenario === "empty") {
      await expect(send).toHaveCount(0);
      await expect(panel).toBeVisible();
      await capture(page, testInfo, panel, scenario, "尚未配置通知渠道");
      return;
    }
    await expect(send).toBeVisible();
    await capture(page, testInfo, panel, `${scenario}-channel`, "通知渠道测试入口");
    await send.click();
    if (scenario === "loading") {
      await expect.poll(() => api.calls.filter(call => call.method === "POST").length).toBe(1);
      await expect(send).toBeDisabled();
      await expect(page.getByText("测试通知发送中…", { exact: true })).toBeVisible();
      await capture(page, testInfo, page.getByText("测试通知发送中…", { exact: true }), "loading", "测试通知发送中");
      release!();
    }
    const message = scenario === "email-failure" ? "测试通知发送失败：SMTP authentication failed"
      : scenario === "request-failure" ? "Notification channel not found"
      : "测试通知已提交，请到收件箱或目标渠道确认接收。";
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await capture(page, testInfo, page.getByText(message, { exact: true }), `${scenario}-result`, "测试通知投递结果");
    expect(api.calls.filter(call => call.method === "POST")).toHaveLength(1);
  });
}

for (const scenario of scenarios) testNotificationChannel(scenario);

test.describe("notification channels as security_admin", () => {
  test.use({ sessionUser: securityOperator });
  for (const scenario of ["webhook-success", "email-success", "email-failure"] as const) testNotificationChannel(scenario, true);
});

test("notification channel filters use the shared gap at desktop and mobile widths", async ({ page, api }) => {
  api.respond("GET", "/api/admin/resources/notification-channels", { data: [] });
  await page.goto("/notification-channels/");
  const panel = page.getByRole("region", { name: "渠道配置", exact: true });
  const mode = panel.getByRole("combobox", { name: "通知渠道类型" });
  const search = panel.getByPlaceholder("搜索名称、ID、状态");

  for (const width of [1440, 1093, 390]) {
    await test.step(`${width}px viewport`, async () => {
      await page.setViewportSize({ width, height: 844 });
      for (const type of ["webhook", "email"]) {
        await mode.selectOption(type);
        await expectFilterRow(mode, search);
        await expectCompactFilterGaps(panel.locator('[data-ui="filter-bar"]'), 2);
      }
    });
  }
});

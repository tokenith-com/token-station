import { test, expect, capture } from "./harness";
import { user } from "./fixtures/shell";

const settings = { plans: [{ id: "ten", name: "Standard", amount_fen: 1000, disabled: false }], custom_enabled: false, min_fen: 100, max_fen: 5000000 };

test.describe("recharge administration", () => {
  test.use({ sessionUser: { ...user, role: "admin" } });
  test("disabled payments show setup guidance without save or retry", async ({ page, api }, info) => {
    api.define("GET", "/api/admin/recharge/settings", () => ({
      status: 503, json: { error: { code: "payments_disabled", message: "Payments are disabled" } },
    }));
    await page.goto("/billing/");
    await page.getByRole("tab", { name: "充值设置", exact: true }).click();
    const panel = page.getByRole("region", { name: "充值设置" });
    await expect(panel).toContainText("支付与充值未启用");
    await expect(panel).toContainText("TOKENHUB_PAYMENT_CONFIG_FILE");
    await expect(panel).not.toContainText(/Payments are disabled|payments_disabled/);
    await expect(panel.getByRole("button", { name: /保存充值设置|重试/ })).toHaveCount(0);
    await capture(page, info, panel, "recharge-disabled", "支付与充值未启用及配置指引");
  });

  test("administrators configure recharge plans and custom limits", async ({ page, api }, info) => {
    api.respond("GET", "/api/admin/recharge/settings", settings);
    let saved = false;
    api.define("PUT", "/api/admin/recharge/settings", ({ body }) => {
      expect(body).toEqual({ ...settings, custom_enabled: true, min_fen: 123 });
      saved = true;
      return { json: body };
    });
    await page.goto("/billing/");
    await page.getByRole("tab", { name: "充值设置", exact: true }).click();
    await page.getByLabel("允许自定义充值金额").check();
    await page.getByLabel(/^最低金额（元）\*?$/).fill("1.23");
    await page.getByRole("button", { name: "保存充值设置" }).click();
    await expect(page.getByRole("status").filter({ hasText: "充值设置已保存" })).toBeVisible();
    expect(saved).toBe(true);
    await capture(page, info, page.getByRole("region", { name: "充值设置" }), "recharge-settings", "Recharge configuration", "viewport");
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = page.getByRole("region", { name: "充值设置" });
    await expect.poll(() => panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect(page.getByRole("button", { name: "保存充值设置" })).toBeVisible();
    await capture(page, info, panel, "recharge-settings-mobile", "Mobile recharge configuration", "viewport");
  });
});

test.describe("custom recharge", () => {
  test.use({ sessionUser: { ...user, role: "consumer" } });
  test("consumers select plans or enter a bounded custom amount", async ({ page, api }, info) => {
    api.respond("GET", "/api/admin/consumer/wallet", { balance_fen: 0, available_fen: 0 });
    api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0 });
    api.define("GET", "/api/admin/wallet/usage", () => ({ json: { data: [] } }), query => { expect(Object.fromEntries(query)).toEqual({ limit: "10", offset: "0" }); });
    api.define("GET", "/api/admin/recharge/orders", () => ({ json: { data: [] } }), query => { expect(Object.fromEntries(query)).toEqual({ limit: "10", offset: "0" }); });
    api.respond("GET", "/api/admin/recharge/plans", { data: settings.plans, custom_enabled: true, min_fen: 100, max_fen: 5000, channels: ["wechat"] });
    api.define("POST", "/api/admin/recharge/orders", ({ body }) => {
      expect(body).toEqual({ plan_id: "", channel: "wechat", amount_fen: 1234 });
      return { status: 201, json: { order_no: "custom-fixture", status: "pending", qr_code: "weixin://fixture" } };
    });
    api.respond("GET", "/api/admin/recharge/orders/custom-fixture", { order_no: "custom-fixture", status: "succeeded" });
    await page.goto("/balance-recharge/");
    await expect(page.getByRole("button", { name: "¥10.00", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("combobox", { name: "充值金额", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "自定义金额", exact: true }).click();
    const amount = page.getByRole("spinbutton", { name: "自定义金额" });
    await amount.fill("0.99");
    await expect(page.getByRole("button", { name: "创建充值订单" })).toBeDisabled();
    await amount.fill("50.01");
    await expect(page.getByRole("button", { name: "创建充值订单" })).toBeDisabled();
    await amount.fill("12.34");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "自定义金额", exact: true })).toHaveAttribute("aria-pressed", "true");
    await capture(page, info, page.locator(".payment-workspace"), "custom-recharge", "Custom recharge amount", "viewport");
    await page.getByRole("button", { name: "创建充值订单" }).click();
    await expect(page.locator("canvas[title='支付二维码']")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "充值已到账" })).toBeVisible({ timeout: 10000 });
  });
});

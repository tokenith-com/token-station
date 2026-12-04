import type { AdminResource, AdminUser } from "../../features/admin/core/types";
import { test, expect, capture } from "./harness";
import { user } from "./fixtures/shell";

for (const scenario of ["save", "failed-save"] as const) {
  test(`quota default-user-${scenario}`, async ({ page, api }, testInfo) => {
    let policies: AdminResource[] = [];
    api.respond("GET", "/api/admin/api-keys", { data: [] });
    api.respond("GET", "/api/admin/users", { data: [user] });
    api.respond("GET", "/api/admin/resources/teams", { data: [] });
    api.define("GET", "/api/admin/resources/quota-policies", () => ({ json: { data: policies } }));
    api.define("POST", "/api/admin/resources/quota-policies", (input) => {
      expect(input.body).toMatchObject({ name: "Default monthly allowance", status: "active", fields: { scope: "user", scope_id: "all_users", monthly_cost_usd: 50 } });
      if (scenario === "failed-save") return { status: 400, json: { error: { message: "Policy could not be saved" } } };
      const policy = { ...(input.body as AdminResource), id: "quota_default" };
      policies = [policy];
      return { json: policy };
    });
    api.define("PATCH", "/api/admin/resources/quota-policies/quota_default", (input) => {
      expect(input.body).toMatchObject({ fields: { scope: "user", scope_id: "all_users", monthly_cost_usd: 25 } });
      policies = [{ ...(input.body as AdminResource), id: "quota_default" }];
      return { json: policies[0] };
    });
    await page.goto("/quota-policies");
    await page.getByRole("button", { name: "新增额度策略", exact: true }).first().click();
    await page.getByRole("textbox", { name: "名称", exact: true }).fill("Default monthly allowance");
    await page.getByRole("combobox", { name: "状态", exact: true }).selectOption("active");
    await page.getByRole("combobox", { name: "作用域", exact: true }).selectOption("user");
    const target = page.getByRole("combobox", { name: /^作用域对象/ });
    await target.selectOption("all_users");
    await page.getByRole("spinbutton", { name: "月成本 $", exact: true }).fill("50");
    await capture(page, testInfo, target.locator(".."), `default-user-${scenario}-target`, "默认用户额度：独立额度与严格合并说明");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    if (scenario === "failed-save") {
      await expect(page.getByRole("dialog").getByRole("alert").getByText("Policy could not be saved", { exact: true })).toBeVisible();
      await expect(target).toHaveValue("all_users");
      await expect(page.getByRole("spinbutton", { name: "月成本 $", exact: true })).toHaveValue("50");
      return;
    }
    const row = page.getByRole("row").filter({ hasText: "Default monthly allowance" });
    await expect(row).toContainText("按用户分别统计");
    await expect(row).toContainText("所有用户（每人独立额度）");
    await row.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(target).toHaveValue("all_users");
    await page.getByRole("spinbutton", { name: "月成本 $", exact: true }).fill("25");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(target).toHaveCount(0);
    await expect(row).toContainText("按用户分别统计");
    await capture(page, testInfo, row, "default-user-saved-policy", "默认额度保存后保留每人独立统计语义");
  });
}

const teamLeader: AdminUser = {
  ...user,
  id: "usr_ui_team_leader",
  username: "ui-team-leader",
  name: "UI Team Leader",
  email: "ui-team-leader@example.test",
  role: "team_leader",
  team_id: "team_ui",
};
const teamMember: AdminUser = {
  ...user,
  id: "usr_ui_team_member",
  username: "ui-team-member",
  name: "UI Team Member",
  email: "ui-team-member@example.test",
  role: "user",
  team_id: "team_ui",
};

test.describe("quota default-user permissions", () => {
  test.use({ sessionUser: teamLeader });

  test("quota team-leader-manages-members-without-global-scope", async ({ page, api }, testInfo) => {
    api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), query => {
      expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "1000", limit: "1000" });
    });
    api.respond("GET", "/api/admin/users", { data: [teamLeader, teamMember] });
    api.respond("GET", "/api/admin/resources/teams", { data: [{ id: "team_ui", name: "UI Review Team", status: "active" }] });
    const wallet = { id: "wallet_ui_team", scope_type: "team", scope_id: "team_ui", balance_micro: 0, credit_limit_micro: 0, reserved_micro: 0, available_micro: 0, settled_usage_micro: 0, currency: "USD", status: "active", created_at: "2026-06-20T00:00:00Z", updated_at: "2026-06-20T00:00:00Z" };
    api.respond("GET", "/api/admin/teams/team_ui/wallet", { data: wallet });
    api.define("GET", "/api/admin/audit/requests", () => ({ json: { data: [] } }), query => {
      expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "100", q: "", status: "all" });
    });
    api.respond("GET", "/api/admin/usage/timeseries", { data: [] });
    api.respond("GET", "/api/admin/resources/announcements", { data: [] });

    let policies: AdminResource[] = [];
    const endpoint = "/api/admin/resources/quota-policies";
    api.define("GET", endpoint, () => ({ json: { data: policies } }));
    api.define("POST", endpoint, ({ body }) => {
      expect(body).toMatchObject({ name: "Member quota patrol", fields: { scope: "user", scope_id: teamMember.id, monthly_cost_usd: 15 } });
      const policy = { ...(body as AdminResource), id: "member-patrol-quota" };
      policies = [policy];
      return { status: 201, json: policy };
    });
    api.define("PATCH", `${endpoint}/member-patrol-quota`, ({ body }) => {
      expect(body).toMatchObject({ fields: { scope_id: teamMember.id, monthly_cost_usd: 25 } });
      policies = [{ ...policies[0], ...(body as AdminResource) }];
      return { json: policies[0] };
    });
    api.define("DELETE", `${endpoint}/member-patrol-quota`, () => {
      policies = [];
      return { status: 204, json: null };
    });
    await page.goto("/quota-policies");
    await expect(page).toHaveURL(/\/quota-policies\/?$/);
    await page.getByRole("button", { name: "新增额度策略", exact: true }).first().click();
    const scope = page.getByRole("combobox", { name: "作用域", exact: true });
    await expect(scope).toHaveValue("user");
    await expect(scope.locator('option[value]:not([value=""])')).toHaveCount(1);
    await expect(scope.locator('option[value="project"], option[value="global"]')).toHaveCount(0);
    const target = page.getByRole("combobox", { name: /^作用域对象/ });
    await expect(target.locator('option[value="all_users"]')).toHaveCount(0);
    await expect(target.locator(`option[value="${teamMember.id}"]`)).toHaveCount(1);
    await capture(page, testInfo, page.locator("form.modal"), "team-leader-member-quota", "Team leaders manage member quotas without platform scopes", "viewport");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "名称", exact: true }).fill("Member quota patrol");
    await target.selectOption(teamMember.id);
    const budget = dialog.getByRole("spinbutton", { name: "月成本 $", exact: true });
    await budget.fill("15");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: "Member quota patrol" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(budget).toHaveValue("15");
    await budget.fill("25");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await row.getByRole("button", { name: "删除", exact: true }).click();
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(row).toHaveCount(0);
  });
});

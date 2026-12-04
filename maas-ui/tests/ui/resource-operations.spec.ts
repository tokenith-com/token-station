import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./harness";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { model, user } from "./fixtures/shell";
import { securityOperator, teamOperator } from "./fixtures/role-accounts";
import type { MockAPI } from "./network";

type Resource = {
  id: string;
  name: string;
  status?: string;
  fields?: Record<string, unknown>;
};

function installWrites(api: MockAPI, endpoint: string, seed: Resource[], expected: { create: Record<string, unknown>; edit: Record<string, unknown> }, {
  editMethod = "PATCH",
  toResponse = (row: Resource) => row,
}: { editMethod?: "PATCH" | "PUT"; toResponse?: (row: Resource) => Resource } = {}) {
  const id = "operation-resource";
  let rows = seed;
  const reload = () => api.replaceResponse("GET", endpoint, { data: rows.map(toResponse) });
  reload();
  api.define("POST", endpoint, ({ body }) => {
    expect(body).toMatchObject(expected.create);
    expect(rows.some(row => row.id === id)).toBe(false);
    const created = { ...(body as Resource), id };
    rows = [created, ...rows];
    reload();
    return { status: 201, json: toResponse(created) };
  });
  api.define(editMethod, `${endpoint}/${id}`, ({ body }) => {
    expect(body).toMatchObject(expected.edit);
    const existing = rows.find(row => row.id === id);
    expect(existing).toBeDefined();
    const updated = { ...existing, ...(body as Resource), id };
    rows = rows.map(row => row.id === id ? updated : row);
    reload();
    return { json: toResponse(updated) };
  });
  api.define("DELETE", `${endpoint}/${id}`, ({ body }) => {
    expect(body).toBeUndefined();
    expect(rows.some(row => row.id === id)).toBe(true);
    rows = rows.filter(row => row.id !== id);
    reload();
    return { status: 204, json: null };
  });
}

async function fillFields(dialog: Locator, fields: Record<string, string>) {
  for (const [label, value] of Object.entries(fields)) {
    const name = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[\\s*]|$)`);
    const field = dialog.getByRole("combobox", { name })
      .or(dialog.getByRole("textbox", { name }))
      .or(dialog.getByRole("spinbutton", { name }))
      .or(dialog.getByLabel(name).and(dialog.locator('input[type="password"]')));
    await expect(field).toBeVisible();
    if (await field.evaluate(element => element.tagName === "SELECT")) await field.selectOption(value);
    else await field.fill(value);
  }
}

type ListCase = {
  view: string;
  variant?: string;
  endpoint?: string;
  createButton: string | RegExp;
  fields?: Record<string, string>;
  data?: Record<string, unknown>;
  editFields?: Record<string, string>;
  editData?: Record<string, unknown>;
  before?: (page: Page) => Promise<unknown>;
  seed?: Pick<Resource, "fields">;
};

const resourceLists: ListCase[] = [
  {
    view: "cost-centers", createButton: "新增成本中心",
    fields: { 成本中心编码: "operations-patrol", "月预算 $": "180" },
    data: { fields: { code: "operations-patrol", monthly_budget_usd: 180 } },
    editFields: { "月预算 $": "240" }, editData: { fields: { code: "operations-patrol", monthly_budget_usd: 240 } },
  },
  { view: "teams", createButton: /新增.*团队/ },
  {
    view: "alerts", endpoint: "resources/alert-rules", createButton: "新增告警规则",
    fields: { 指标: "error_rate", 阈值: "0.2", 级别: "warning", 对象范围: "project" },
    data: { fields: { metric: "error_rate", threshold: "0.2", severity: "warning", scope: "project" } },
    editFields: { 阈值: "0.5" }, editData: { fields: { threshold: "0.5" } },
  },
  {
    view: "announcements", createButton: "新增公告通知",
    fields: { 通知模式: "silent", 目标对象: "ui-patrol" },
    data: { fields: { notify_mode: "silent", target: "ui-patrol" } },
    editFields: { 通知模式: "popup" }, editData: { fields: { notify_mode: "popup" } },
  },
  {
    view: "routing-policies", createButton: "新建作用域策略",
    fields: { 作用域: "unbound", 路由算法: "balanced" },
    data: { fields: { scope: "unbound", strategy: "balanced" } },
    editFields: { 路由算法: "priority_only" }, editData: { fields: { strategy: "priority_only" } },
  },
  {
    view: "role-configs", createButton: "新增可选角色",
    fields: { 角色标识: "team_leader", 显示名称: "测试负责人", 数据范围: "team" },
    data: { fields: { role_key: "team_leader", display_name: "测试负责人", data_scope: "team" } },
    editFields: { 显示名称: "测试负责人已更新" }, editData: { fields: { role_key: "team_leader", display_name: "测试负责人已更新" } },
  },
  {
    view: "quota-policies", createButton: "新增额度策略",
    fields: { 作用域: "global", 作用域对象: "global", "每分钟请求数（RPM）": "12" },
    data: { fields: { scope: "global", scope_id: "global", rate_limit_rpm: 12 } },
    editFields: { "每分钟请求数（RPM）": "24" }, editData: { fields: { rate_limit_rpm: 24 } },
  },
  {
    view: "security-policies", createButton: "新增安全策略",
    fields: { "IP 白名单": "192.0.2.10/32", 错误透传: "sanitized" },
    data: { fields: { ip_allowlist: "192.0.2.10/32", error_passthrough: "sanitized" } },
    editFields: { "IP 白名单": "192.0.2.20/32" }, editData: { fields: { ip_allowlist: "192.0.2.20/32" } },
  },
  {
    view: "notification-channels", createButton: /^配置.*Webhook/,
    seed: { fields: { type: "webhook" } },
    before: page => page.getByRole("combobox", { name: "通知渠道类型" }).selectOption("webhook"),
    fields: { "Webhook URL": "https://notifications.example.test/first" },
    data: { fields: { type: "webhook", webhook_url: "https://notifications.example.test/first" } },
    editFields: { "Webhook URL": "https://notifications.example.test/second" },
    editData: { fields: { type: "webhook", webhook_url: "https://notifications.example.test/second" } },
  },
  {
    view: "notification-channels", variant: "email", createButton: "配置 Email",
    seed: { fields: { type: "email" } },
    before: page => page.getByRole("combobox", { name: "通知渠道类型" }).selectOption("email"),
    fields: { "SMTP Host": "smtp.example.test", "SMTP 端口": "587", 发件人: "alerts@example.test", 收件人: "first@example.test" },
    data: { fields: { type: "email", smtp_host: "smtp.example.test", smtp_port: 587, smtp_from: "alerts@example.test", email_to: "first@example.test" } },
    editFields: { 收件人: "updated@example.test" }, editData: { fields: { email_to: "updated@example.test" } },
  },
  {
    view: "users", endpoint: "users", createButton: "新增用户",
    fields: { 用户名: "operation-patrol", 邮箱: "operation@example.test", 密码: "Synthetic-operation-only-123!", 角色: "user" },
    data: { username: "operation-patrol", email: "operation@example.test", password: "Synthetic-operation-only-123!", role: "user" },
    editFields: { 邮箱: "updated@example.test" }, editData: { email: "updated@example.test", role: "user" },
  },
];

for (const operator of [user, securityOperator]) {
  const scenarios = operator.role === "admin" ? resourceLists : resourceLists.filter(
    scenario => ["alerts", "security-policies", "notification-channels"].includes(scenario.view),
  );
  test.describe(`resource operations as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    for (const scenario of scenarios) {
      test(`${scenario.variant ? `${scenario.view} ${scenario.variant}` : scenario.view} filters and pages, then persists creation, editing and deletion`, async ({ api, page }) => {
        installMenuPatrolReads(api, operator);
        const endpoint = `/api/admin/${scenario.endpoint ?? "resources/" + scenario.view}`;
        const original = "操作验证-新增";
        const updated = "操作验证-已修改";
        const nameLabel = scenario.view === "users" ? "姓名" : "名称";
        const records = Array.from({ length: 21 }, (_, index) => ({
          id: `operation-fixture-${index + 1}`, name: `基准记录 ${String(index + 1).padStart(2, "0")}`,
          status: "active", ...scenario.seed,
        }));
        if (scenario.view === "teams") {
          for (const { id } of [...records, { id: "operation-resource" }]) {
            api.respond("GET", `/api/admin/teams/${id}/wallet`, {
              wallet: { team_id: id, balance_micros: 0 }, currency: "USD", paid_calls_enabled: false,
            });
          }
        }
        installWrites(api, endpoint, records, {
          create: { name: original, ...scenario.data },
          edit: { name: updated, ...scenario.editData },
        });
        await page.goto(`/${scenario.view}/`);
        if (scenario.before) await scenario.before(page);
        const table = page.getByRole("table");
        const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
        const row = (name: string) => table.getByRole("row").filter({ hasText: name });
        await expect(row(records[0].name)).toBeVisible();
        await expect(row(records[20].name)).toHaveCount(0);
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await expect(row(records[20].name)).toBeVisible();
        await expect(row(records[0].name)).toHaveCount(0);
        await search.fill(records[0].name);
        await expect(row(records[0].name)).toBeVisible();
        await expect(row(records[20].name)).toHaveCount(0);

        await search.fill("");
        await page.getByRole("button", { name: scenario.createButton, exact: true }).click();
        const dialog = page.getByRole("dialog");
        await fillFields(dialog, { [nameLabel]: original, ...scenario.fields });
        await dialog.getByRole("button", { name: "保存", exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(row(original)).toBeVisible();

        await row(original).getByRole("button", { name: "编辑", exact: true }).click();
        await expect(dialog.getByRole("textbox", { name: new RegExp(`^${nameLabel}`) })).toHaveValue(original);
        await fillFields(dialog, { [nameLabel]: updated, ...scenario.editFields });
        await dialog.getByRole("button", { name: "保存", exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(row(original)).toHaveCount(0);
        await expect(row(updated)).toBeVisible();

        await row(updated).getByRole("button", { name: "删除", exact: true }).click();
        await expect(dialog).toContainText(updated);
        await dialog.getByRole("button", { name: "删除", exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(row(updated)).toHaveCount(0);
        await expect(row(records[0].name)).toBeVisible();
      });
    }
  });
}

test("content security policies save the active rule, persist edits and remove it from the list", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const endpoint = "/api/admin/guardrail-policies";
  const detection = { detector_type: "sensitive_data", action: "block", config: { data_types: ["credential"] } };
  const bindings = [{ scope_type: "all_projects", checkpoint: "before_provider", protocol: "all" }];
  const seeds = Array.from({ length: 21 }, (_, index) => ({
    id: `content-${index}`, name: `内容策略样例-${String(index).padStart(2, "0")}`, status: "active",
    detection_items: [{ ...detection, name: "敏感信息识别" }], bindings,
  }));
  installWrites(api, endpoint, seeds, {
    create: { name: "内容规则-新增", status: "active", detection_items: [expect.objectContaining(detection)], bindings },
    edit: { name: "内容规则-已修改", description: "保存后可搜索", detection_items: [expect.objectContaining(detection)] },
  }, { editMethod: "PUT" });
  await page.goto("/security-policies/");
  await page.getByRole("combobox", { name: "安全策略分类" }).selectOption("content");
  const table = page.getByRole("table");
  await expect(table.getByText(seeds[0].name, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(table.getByText(seeds[20].name, { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索策略名称或说明" });
  await search.fill(seeds[0].name);
  await expect(table.getByText(seeds[0].name, { exact: true })).toBeVisible();
  await expect(table.getByText(seeds[20].name, { exact: true })).toHaveCount(0);
  await search.fill("");

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "新增策略", exact: true }).click();
  await dialog.getByLabel(/^策略名称/).fill("内容规则-新增");
  await dialog.getByRole("button", { name: "保存并应用", exact: true }).click();
  const created = table.getByRole("row").filter({ hasText: "内容规则-新增" });
  await expect(created).toContainText("1 项");
  await created.getByRole("button", { name: "编辑策略", exact: true }).click();
  await expect(dialog.getByLabel(/^策略名称/)).toHaveValue("内容规则-新增");
  await dialog.getByLabel(/^策略名称/).fill("内容规则-已修改");
  await dialog.getByLabel("说明", { exact: true }).fill("保存后可搜索");
  await dialog.getByRole("button", { name: "保存并应用", exact: true }).click();
  await search.fill("保存后可搜索");
  const edited = table.getByRole("row").filter({ hasText: "内容规则-已修改" });
  await expect(edited).toBeVisible();
  await expect(created).toHaveCount(0);
  await edited.getByRole("button", { name: "删除策略", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(table.getByText("没有匹配的内容安全策略", { exact: true })).toBeVisible();
});

test("identity provider wizard saves a new configuration and editing preserves its stored secret", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const secretMask = "••••••••";
  const seed = Array.from({ length: 21 }, (_, index) => ({
    id: `identity-fixture-${index + 1}`,
    name: `身份源样例-${String(index + 1).padStart(2, "0")}`,
    status: "active", fields: { provider_type: "oidc" },
  }));
  installWrites(api, "/api/admin/resources/identity-providers", seed, {
    create: { name: "测试身份源", fields: { provider_type: "oidc", client_id: "operation-client", client_secret: "synthetic-sso-secret" } },
    edit: { name: "测试身份源已更新", fields: { client_id: "operation-client-v2", client_secret: secretMask } },
  }, {
    toResponse: row => row.fields?.client_secret
      ? { ...row, fields: { ...row.fields, client_secret: secretMask, client_secret_configured: true } }
      : row,
  });
  await page.goto("/identity-providers/");
  const table = page.getByRole("table");
  const seededRow = (index: number) => table.getByRole("row").filter({ hasText: seed[index].name });
  await expect(seededRow(0)).toBeVisible();
  await expect(seededRow(20)).toHaveCount(0);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(seededRow(20)).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  await search.fill(seed[0].name);
  await expect(seededRow(0)).toBeVisible();
  await expect(seededRow(20)).toHaveCount(0);
  await search.fill("");
  await page.getByRole("button", { name: "新增身份源", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "身份源", exact: true });
  await dialog.getByRole("button", { name: /^Google/ }).click();
  const next = dialog.getByRole("button", { name: "下一步", exact: true });
  await next.click();
  await fillFields(dialog, { 名称: "测试身份源", "Client ID": "operation-client", "Client Secret": "synthetic-sso-secret" });
  await next.click();
  await dialog.getByRole("button", { name: "跳过并完成", exact: true }).click();
  const created = table.getByRole("row").filter({ hasText: "测试身份源" });
  await expect(created).toBeVisible();
  await created.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(dialog.getByLabel(/^Client Secret/)).toHaveValue("");
  await fillFields(dialog, { 名称: "测试身份源已更新", "Client ID": "operation-client-v2" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const edited = table.getByRole("row").filter({ hasText: "测试身份源已更新" });
  await expect(edited).toBeVisible();
  await edited.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect(edited).toHaveCount(0);
});

test("the reports page offers creation in an empty configuration list and after deleting the first item", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const name = "首份定时报表配置";
  installWrites(api, "/api/admin/resources/reports", [], {
    create: { name, fields: { dataset: "usage", schedule: "weekly" } },
    edit: {},
  });
  await page.goto("/reports/");
  const create = page.getByRole("button", { name: "新增配置", exact: true });
  await create.click();
  const dialog = page.getByRole("dialog");
  await fillFields(dialog, { 名称: name, 数据集: "usage", 频率: "weekly" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("每周");
  await row.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(create).toBeEnabled();
});

for (const operator of [user, teamOperator]) {
  test.describe(`user model access as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("user model access filters and pages overrides, then saves and removes a selected model scope", async ({ api, page }) => {
      installMenuPatrolReads(api, operator);
      const member = operator.role === "admin" ? operator : {
        ...operator, id: "patrol-scope-member", username: "scope-member", name: "Scope Patrol Member", role: "user",
      };
      const outsider = { ...member, id: "other-team-member", team_id: "other-team", name: "Outside Scope Member" };
      api.replaceResponse("GET", "/api/admin/users", { data: [operator, member, outsider] });
      const endpoint = "/api/admin/resources/user-model-access";
      const seed = Array.from({ length: 21 }, (_, index) => {
        const owner = `scope-user-${String(index + 1).padStart(2, "0")}`;
        return { id: `scope-${index + 1}`, name: `Scope for ${owner}`, status: "active",
          fields: { user_id: owner, model_access_mode: "inherit" } };
      });
      installWrites(api, endpoint, seed, {
        create: { name: "用户范围覆盖", fields: { user_id: member.id, model_access_mode: "inherit" } },
        edit: { name: "用户范围覆盖", fields: { user_id: member.id, model_access_mode: "restricted", allowed_models: model.name } },
      });
      await page.goto("/user-model-access/");
      const table = page.getByRole("table");
      const first = table.getByRole("cell", { name: seed[0].fields.user_id, exact: true });
      const last = table.getByRole("cell", { name: seed[20].fields.user_id, exact: true });
      await expect(first).toBeVisible();
      await expect(last).toHaveCount(0);
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(last).toBeVisible();
      const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
      await search.fill(seed[0].fields.user_id);
      await expect(first).toBeVisible();
      await expect(last).toHaveCount(0);
      await search.fill("");
      await page.getByRole("button", { name: "新增用户模型权限", exact: true }).click();
      const dialog = page.getByRole("dialog");
      if (operator.role === "team_leader") await expect(dialog.getByRole("option", { name: /Outside Scope Member/ })).toHaveCount(0);
      await fillFields(dialog, { 名称: "用户范围覆盖", 用户: member.id, 范围模式: "inherit" });
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      const row = page.getByRole("row").filter({ hasText: member.name });
      await expect(row).toContainText(/继承(?:客户)?项目范围/);
      await row.getByRole("button", { name: "编辑", exact: true }).click();
      await expect(dialog.getByRole("combobox", { name: /^范围模式/ })).toHaveValue("inherit");
      await fillFields(dialog, { 范围模式: "restricted" });
      const allowed = dialog.getByRole("combobox", { name: /^允许的模型/ });
      await allowed.selectOption(model.name);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(row).toContainText("白名单 · 1 个模型");
      await row.getByRole("button", { name: "编辑", exact: true }).click();
      await expect(allowed).toHaveValue(model.name);
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await row.getByRole("button", { name: "删除", exact: true }).click();
      await dialog.getByRole("button", { name: "删除", exact: true }).click();
      await expect(row).toHaveCount(0);
    });
  });
}

test("a saved report configuration can be created, edited, exported and deleted independently of existing reports", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const original = "每周用量配置";
  const updated = "每日用量配置";
  const csv = "model,total_tokens\nfixture-model,248\n";
  api.define("GET", "/api/admin/export/usage", () => ({ body: csv, contentType: "text/csv" }), query => {
    expect(Object.fromEntries(query)).toEqual({ period: "2026-08" });
  });
  installWrites(api, "/api/admin/resources/reports", [{
    id: "existing-report", name: "保留原有配置", status: "active", fields: { dataset: "requests", schedule: "manual" },
  }], {
    create: { name: original, fields: { dataset: "usage", schedule: "weekly", recipients: "reports@example.test" } },
    edit: { name: updated, fields: { dataset: "usage", schedule: "daily", recipients: "new@example.test" } },
  });
  await page.goto("/reports/");
  await page.getByRole("button", { name: "新增配置", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await fillFields(dialog, { 名称: original, 数据集: "usage", 频率: "weekly", 接收人: "reports@example.test" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: original });
  await expect(row).toContainText("每周");
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: /^频率/ })).toHaveValue("weekly");
  await fillFields(dialog, { 名称: updated, 频率: "daily", 接收人: "new@example.test" });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const edited = page.getByRole("row").filter({ hasText: updated });
  await expect(edited).toContainText("每日");
  await expect(edited).toContainText("new@example.test");
  page.once("dialog", prompt => prompt.accept("2026-08"));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    edited.getByRole("button", { name: "导出", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("tokenstation-usage-2026-08.csv");
  expect(await readFile((await download.path())!, "utf8")).toBe(csv);
  await edited.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(edited).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "保留原有配置" })).toBeVisible();
});

test("customer onboarding submits the reviewed records and adds the new team leader to the account list", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const endpoint = "/api/admin/customer-onboarding";
  const leader = { ...user, id: "operations-leader", username: "operations-leader", name: "操作验证负责人", email: "lead@example.test", role: "team_leader" };
  api.define("POST", endpoint, ({ body }) => {
    expect(body).toEqual({
      cost_center_code: "new-cost-center", cost_center_name: "新成本中心", team_name: "新团队",
      project_name: "新项目", leader_username: leader.username, leader_email: leader.email,
      leader_password: "Synthetic-Onboard-123!", idempotency_key: expect.any(String),
    });
    api.replaceResponse("GET", "/api/admin/users", { data: [user, leader] });
    return { status: 201, json: {} };
  });
  await page.goto("/users/");
  await page.getByRole("button", { name: "开通客户", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const next = dialog.getByRole("button", { name: "下一步", exact: true });
  await fillFields(dialog, { 成本中心编码: "new-cost-center", 成本中心名称: "新成本中心" });
  await next.click();
  await fillFields(dialog, { 客户团队名称: "新团队", 客户项目名称: "新项目" });
  await next.click();
  await fillFields(dialog, { 负责人用户名: leader.username, 负责人邮箱: leader.email, 密码: "Synthetic-Onboard-123!", 确认密码: "Synthetic-Onboard-123!" });
  await next.click();
  await expect(dialog).toContainText("新项目");
  await expect(dialog).toContainText(leader.email);
  expect(api.calls.some(call => call.method === "POST" && call.path === endpoint)).toBe(false);
  await dialog.getByRole("button", { name: "确认开通", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: leader.username })).toContainText(leader.email);
});

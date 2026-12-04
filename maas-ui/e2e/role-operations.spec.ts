import { randomUUID } from "node:crypto";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import defaults from "./config.cjs";
import { startMailSink } from "./mail-sink";
import { login, openLogin } from "./session";

const backend = `http://127.0.0.1:${process.env.TOKENHUB_E2E_BACKEND_PORT ?? defaults.backendPort}`;
const upstream = `http://127.0.0.1:${process.env.TOKENHUB_E2E_UPSTREAM_PORT ?? defaults.upstreamPort}`;
const setupHeaders = { authorization: "Bearer e2e_admin_token_0000000000000000" };
const notificationChannels = `${backend}/api/admin/resources/notification-channels`;
const test = base.extend<{ mailSink: Awaited<ReturnType<typeof startMailSink>> }>({
  mailSink: async ({}, runWithMailSink) => {
    const sink = await startMailSink();
    try {
      await runWithMailSink(sink);
    } finally {
      await sink.close();
    }
  },
});
test.use({ actionTimeout: 10_000 });

type ActorRole = "security_admin" | "team_leader" | "user" | "consumer";

async function createAccount(request: APIRequestContext, role: ActorRole, teamID = "") {
  const username = `role-${randomUUID().slice(0, 12)}`;
  const email = `${username}@example.test`;
  const password = `Fixture-only-${randomUUID()}`;
  const created = await request.post(`${backend}/api/admin/users`, {
    headers: setupHeaders,
    data: { username, name: username, email, password, role, team_id: teamID, status: "active" },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json() as { id: string };
  return { id, email, password, username, role };
}

async function signIn(page: Page, account: Awaited<ReturnType<typeof createAccount>>) {
  await page.goto("/");
  const form = await openLogin(page);
  await form.getByLabel("账号", { exact: true }).fill(account.email);
  await form.getByLabel("密码", { exact: true }).fill(account.password);
  const authenticated = page.waitForResponse(response => response.url() === `${backend}/api/admin/auth/login` && response.request().method() === "POST");
  await form.getByRole("button", { name: "登录", exact: true }).click();
  const response = await authenticated;
  expect(response.ok()).toBe(true);
  const session = await response.json() as { token: string; user: { id: string; role: string } };
  expect(session.user).toMatchObject({ id: account.id, role: account.role });
  await expect(page.locator(".app-shell")).toBeVisible();
  return { authorization: `Bearer ${session.token}` };
}

async function createPlaygroundModel(request: APIRequestContext, name: string) {
  const provider = await request.post(`${backend}/api/admin/providers`, {
    headers: setupHeaders, data: { name, type: "openai", base_url: `${upstream}/open/v1`, status: "active", healthy: true,
      catalog_id: "custom", custom_models: [{ id: "e2e-chat-model", name: "e2e-chat-model", type: "chat" }],
      selected_models: ["e2e-chat-model"] },
  });
  expect(provider.status(), await provider.text()).toBe(201);
  const { provider: { id: providerID } } = await provider.json() as { provider: { id: string } };
  const model = await request.post(`${backend}/api/admin/models`, {
    headers: setupHeaders, data: { name, modality: "chat", input_modalities: ["text", "image"], status: "active",
      input_price_usd_per_1m: 1, output_price_usd_per_1m: 1,
      routes: [{ provider_id: providerID, provider_model: "e2e-chat-model", priority: 1, weight: 100, status: "active" }] },
  });
  expect(model.status(), await model.text()).toBe(201);
}

test("the platform administrator saves a collaboration team, assigns a member, and reloads project quota", async ({ page, request }) => {
  const label = `project-workspace-${randomUUID().slice(0, 8)}`;
  const team = await request.post(`${backend}/api/admin/resources/teams`, {
    headers: setupHeaders, data: { name: `${label}-collaborators`, status: "active" },
  });
  expect(team.status(), await team.text()).toBe(201);
  const { id: teamID } = await team.json() as { id: string };
  const member = await createAccount(request, "user", teamID);
  const memberLogin = await request.post(`${backend}/api/admin/auth/login`, { data: { identity: member.email, password: member.password } });
  expect(memberLogin.ok()).toBe(true);
  const memberHeaders = { authorization: `Bearer ${(await memberLogin.json()).token}` };
  const project = await request.post(`${backend}/api/admin/projects`, {
    headers: setupHeaders, data: { name: label, status: "active", team_id: "team_platform" },
  });
  expect(project.status(), await project.text()).toBe(201);
  const { id: projectID } = await project.json() as { id: string };
  const memberCanSeeProject = async () => {
    const response = await request.get(`${backend}/api/admin/projects`, { headers: memberHeaders });
    expect(response.ok()).toBe(true);
    return (await response.json()).data.some((item: { id: string }) => item.id === projectID);
  };
  expect(await memberCanSeeProject()).toBe(false);
  await login(page);
  await page.goto("/projects/");
  const open = page.getByRole("row").filter({ hasText: label }).getByRole("button", { name: "查看与配置", exact: true });
  const workspace = page.getByRole("dialog", { name: label, exact: true });
  await page.getByRole("searchbox", { name: "搜索名称、ID、状态" }).fill(label);
  await open.click();
  const edit = workspace.getByRole("button", { name: "编辑客户项目", exact: true });
  await edit.click();
  await workspace.getByRole("button", { name: "添加协作团队", exact: true }).click();
  await workspace.getByRole("combobox", { name: "协作团队", exact: true }).selectOption(teamID);
  await workspace.getByRole("button", { name: "保存更改", exact: true }).click();
  await expect(workspace.locator(".project-teams-overview")).toContainText(`${label}-collaborators`);
  expect(await memberCanSeeProject()).toBe(true);

  await workspace.getByRole("button", { name: "添加成员", exact: true }).click();
  const assignment = page.getByRole("dialog", { name: "客户项目成员", exact: true });
  await assignment.getByRole("combobox", { name: /^用户/ }).selectOption(member.id);
  await assignment.getByRole("combobox", { name: /^客户项目角色/ }).selectOption("viewer");
  await assignment.getByRole("button", { name: "保存", exact: true }).click();
  await expect(workspace.locator(".project-member-list")).toContainText(member.username);

  const quota = workspace.getByRole("spinbutton", { name: "每日成本上限（USD）", exact: true });
  await quota.fill("12");
  await workspace.getByRole("button", { name: "保存额度", exact: true }).click();
  await expect(workspace.getByText("已配置客户项目专属额度", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("searchbox", { name: "搜索名称、ID、状态" }).fill(label);
  await open.click();
  await expect(quota).toHaveValue("12");
  await expect(workspace.locator(".project-member-list")).toContainText(member.username);
  await expect(workspace.locator(".project-teams-overview")).toContainText(`${label}-collaborators`);
  const memberRow = workspace.locator(".project-member-row").filter({ hasText: member.email });
  await memberRow.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("dialog", { name: "确认删除" }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(workspace.locator(".project-member-list")).not.toContainText(member.username);
  await edit.click();
  await workspace.getByRole("button", { name: "移除客户团队", exact: true }).click();
  await workspace.getByRole("button", { name: "保存更改", exact: true }).click();
  await expect(workspace.locator(".project-teams-overview")).not.toContainText(`${label}-collaborators`);
  const stored = await request.get(`${backend}/api/admin/projects/${projectID}/teams`, { headers: setupHeaders });
  expect(stored.status()).toBe(200);
  const { data: teams } = await stored.json() as { data: Array<{ team_id: string }> };
  expect(teams.map(team => team.team_id)).toEqual(["team_platform"]);
  expect(await memberCanSeeProject()).toBe(false);
});

async function fundConsumerPlayground(request: APIRequestContext, headers: Record<string, string>) {
  const orders = `${backend}/api/admin/consumer/recharge-orders`;
  const created = await request.post(orders, { headers, data: { amount_cents: 5000, payment_method: "wechat" } });
  expect(created.status(), await created.text()).toBe(201);
  const { order } = await created.json() as { order: { id: string } };
  const paid = await request.post(`${orders}/${order.id}/simulate-pay`, { headers });
  expect(paid.status(), await paid.text()).toBe(200);
  expect(await paid.json()).toMatchObject({ balance_cents: 5000, order: { status: "paid" } });
  const wallet = await request.get(`${backend}/api/admin/wallet`, { headers });
  return (await wallet.json()).prepaid_usage === true;
}

for (const role of ["admin", "team_leader", "user", "consumer"] as const) {
  test(`${role} stops a live playground response and validates image input for the account`, async ({ page, request }) => {
    const model = `playwright-vision-${randomUUID().slice(0, 10)}`;
    await createPlaygroundModel(request, model);
    let actorID: string;
    let actorHeaders = setupHeaders;
    if (role === "admin") {
      await login(page);
      const users = await request.get(`${backend}/api/admin/users`, { headers: setupHeaders });
      actorID = ((await users.json()).data as Array<{ id: string; email: string }>).find(user => user.email === defaults.adminIdentity)!.id;
    } else {
      const actor = await createAccount(request, role, role === "consumer" ? "" : "team_platform");
      actorHeaders = await signIn(page, actor);
      actorID = actor.id;
    }
    const prepaid = role === "consumer" && await fundConsumerPlayground(request, actorHeaders);
    let issued;
    if (role === "consumer") {
      issued = await request.post(`${backend}/api/admin/api-keys`, { headers: actorHeaders, data: { name: model } });
    } else {
      const project = await request.post(`${backend}/api/admin/projects`, {
        headers: setupHeaders, data: { name: model, owner_user_id: actorID, team_id: "team_platform", status: "active" },
      });
      expect(project.status(), await project.text()).toBe(201);
      const { id: projectID } = await project.json() as { id: string };
      issued = await request.post(`${backend}/api/admin/projects/${projectID}/keys`, {
        headers: setupHeaders, data: { name: model, owner_user_id: actorID, model_access_mode: "restricted", allowed_models: [model] },
      });
    }
    expect(issued.status()).toBe(201);
    const { id: keyID } = await issued.json() as { id: string };
    await page.goto("/playground/");
    const models = page.getByRole("combobox", { name: "选择模型", exact: true });
    await models.selectOption(model);
    await page.getByRole("combobox", { name: "选择 API Key", exact: true }).selectOption(keyID);
    const message = page.getByRole("textbox", { name: "消息", exact: true });
    const send = page.getByTitle("发送", { exact: true });
    const prompt = `Stop browser stream ${model}`;
    await message.fill(prompt);
    await send.click();
    await expect(page.getByText("First partial result", { exact: true })).toBeVisible();
    await page.getByTitle("停止生成", { exact: true }).click();
    await expect(page.getByText("已取消", { exact: true })).toBeVisible();
    await expect(page.getByText("First partial result", { exact: true })).toBeVisible();
    await expect.poll(async () => {
      const status = await request.get(`${upstream}/test/playground/stopped`, { params: { prompt } });
      return (await status.json()).stopped;
    }).toBe(true);
    await page.getByRole("button", { name: "清空历史", exact: true }).click();
    if (prepaid) {
      await expect(page.locator(".playground-image-button")).toBeDisabled();
      return;
    }
    await expect(page.getByTitle("上传图片", { exact: true })).toBeEnabled();
    const image = { name: "fixture-pixel.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=", "base64") };
    await page.locator('input[type="file"]').setInputFiles(image);
    await expect(page.getByRole("img", { name: image.name })).toBeVisible();
    await send.click();
    await expect(page.getByText("Image received by local upstream", { exact: true })).toBeVisible();
  });
}

test("the security account changes a rule and has no access to platform backups or accounts", async ({ page, request }) => {
  const account = await createAccount(request, "security_admin");
  const headers = await signIn(page, account);
  const rules = `${backend}/api/admin/resources/alert-rules`;
  const name = `${account.username}-alert`;
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  await page.getByRole("complementary").getByRole("button", { name: "告警规则", exact: true }).click();
  await page.getByRole("button", { name: "新增告警规则", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /^名称/ }).fill(name);
  await dialog.getByRole("combobox", { name: /^指标/ }).selectOption("error_rate");
  await dialog.getByRole("textbox", { name: /^阈值/ }).fill("0.25");
  await dialog.getByRole("combobox", { name: /^级别/ }).selectOption("warning");
  await dialog.getByRole("combobox", { name: /^对象范围/ }).selectOption("project");
  const create = page.waitForResponse(response => response.url() === rules && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const created = await create;
  expect(created.status(), await created.text()).toBe(201);
  const rule = await created.json() as { id: string };
  await search.fill(name);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("0.25");
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: /^阈值/ })).toHaveValue("0.25");
  await dialog.getByRole("textbox", { name: /^阈值/ }).fill("0.5");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(row).toContainText("0.5");
  await page.reload();
  await search.fill(name);
  await expect(row).toContainText("0.5");

  await row.getByRole("button", { name: "删除", exact: true }).click();
  const remove = page.waitForResponse(response => response.url() === `${rules}/${rule.id}` && response.request().method() === "DELETE");
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  expect((await remove).status()).toBe(204);
  await expect(row).toHaveCount(0);

  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByRole("button", { name: "数据备份", exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "平台账号", exact: true })).toHaveCount(0);
  const forbidden = await request.get(`${backend}/api/admin/sqlite/backups`, { headers });
  expect(forbidden.status()).toBe(403);
  await page.goto("/sqlite-backups/");
  await expect(page.getByRole("button", { name: "创建备份", exact: true })).toHaveCount(0);
  await expect(page.locator(".content-panel")).toBeVisible();
});

test("the security account saves a draft access policy and reloads its updated allowlist", async ({ page, request }) => {
  const account = await createAccount(request, "security_admin");
  const headers = await signIn(page, account);
  const endpoint = `${backend}/api/admin/resources/security-policies`;
  const name = `${account.username}-policy`;
  await page.getByRole("complementary").getByRole("button", { name: "安全策略", exact: true }).click();
  await page.getByRole("button", { name: "新增安全策略", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /^名称/ }).fill(name);
  await dialog.getByRole("combobox", { name: /^状态/ }).selectOption("draft");
  await dialog.getByRole("combobox", { name: "错误透传", exact: true }).selectOption("sanitized");
  const allowlist = dialog.getByRole("textbox", { name: /^IP 白名单/ });
  await allowlist.fill("192.0.2.10/32");
  const saving = page.waitForResponse(response => response.url() === endpoint && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const created = await saving;
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json() as { id: string };
  const row = page.getByRole("row").filter({ hasText: name });
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(allowlist).toHaveValue("192.0.2.10/32");
  await allowlist.fill("192.0.2.20/32");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(allowlist).toHaveValue("192.0.2.20/32");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await row.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
  const policies = await request.get(endpoint, { headers });
  expect(policies.status()).toBe(200);
  expect((await policies.json()).data.some((policy: { id: string }) => policy.id === id)).toBe(false);
});

for (const role of ["user", "consumer"] as const) {
  test(`${role} creates, searches, disables, enables and deletes an owned key`, async ({ page, request }) => {
    const account = await createAccount(request, role, role === "user" ? "team_platform" : "");
    const other = await createAccount(request, role, role === "user" ? "team_platform" : "");
    const headers = await signIn(page, account);
    const otherLogin = await request.post(`${backend}/api/admin/auth/login`, { data: { identity: other.email, password: other.password } });
    expect(otherLogin.ok()).toBe(true);
    const otherSession = await otherLogin.json() as { token: string };
    await page.goto("/api-keys/");
    const name = `${account.username}-key`;
    await page.getByRole("button", { name: "新建 API Key", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: /^名称/ }).fill(name);
    const created = page.waitForResponse(res => /\/api\/admin\/(?:projects\/[^/]+\/keys|api-keys)$/.test(new URL(res.url()).pathname) && res.request().method() === "POST");
    await dialog.getByRole("button", { name: /^(确认|创建|创建 Key|创建 API Key|确定|生成 Key)$/ }).click();
    const response = await created;
    expect(response.status(), await response.text()).toBe(201);
    const setup = page.getByRole("dialog", { name: role === "consumer" ? "新 Key 已生成" : "使用 API Key", exact: true });
    await expect(setup.getByLabel("完整 Key")).toHaveValue(/^sk_/);
    await setup.getByRole("button", { name: "我已保存，关闭" }).click();
    const search = page.getByPlaceholder("搜索 API Key", { exact: true });
    const row = page.getByRole("row").filter({ hasText: name });
    await search.fill("unmatched-key");
    await expect(row).toHaveCount(0);
    await search.fill(name);
    await expect(row).toContainText("生效中");
    await expect(row.getByRole("button", { name: /^(编辑|轮换)$/ })).toHaveCount(0);

    const keys = `${backend}/api/admin/api-keys`;
    const current = await request.get(keys, { headers });
    expect(current.ok()).toBe(true);
    const { data } = await current.json() as { data: Array<{ id: string; name: string; owner_user_id: string }> };
    const key = data.find(item => item.name === name);
    expect(key).toMatchObject({ owner_user_id: account.id });
    const denied = await request.patch(`${keys}/${key!.id}`, {
      headers: { authorization: `Bearer ${otherSession.token}` }, data: { status: "disabled" },
    });
    expect([403, 404]).toContain(denied.status());
    await page.reload();
    await expect(row).toContainText("生效中");
    await row.getByRole("button", { name: "禁用", exact: true }).click();
    await expect(row).toContainText("已禁用");
    await row.getByRole("button", { name: "启用", exact: true }).click();
    await expect(row).toContainText("生效中");
    await row.getByRole("button", { name: "删除", exact: true }).click();
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(row).toHaveCount(0);
    const remaining = await request.get(keys, { headers });
    expect((await remaining.json()).data.some((item: { id: string }) => item.id === key!.id)).toBe(false);
  });
}

test("a team leader filters, adds, edits and removes a member within the team", async ({ page, request }) => {
  const account = await createAccount(request, "team_leader", "team_platform");
  const otherTeam = await request.post(`${backend}/api/admin/resources/teams`, {
    headers: setupHeaders, data: { name: `${account.username}-other-team`, status: "active" },
  });
  expect(otherTeam.status()).toBe(201);
  const outside = await createAccount(request, "user", (await otherTeam.json()).id);
  const prepared = await request.post(`${backend}/api/admin/projects`, {
    headers: setupHeaders, data: { name: `${account.username}-project`, owner_user_id: account.id, team_id: "team_platform", status: "active" },
  });
  expect(prepared.status(), await prepared.text()).toBe(201);
  const headers = await signIn(page, account);
  await page.goto("/users/");
  await page.getByRole("button", { name: "新增团队成员", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const memberName = `${account.username}-member`;
  await dialog.getByRole("textbox", { name: "姓名" }).fill(memberName);
  await dialog.getByRole("textbox", { name: "邮箱" }).fill(`${memberName}@example.test`);
  await dialog.getByRole("textbox", { name: "用户名" }).fill(memberName);
  await dialog.getByLabel(/^密码/).fill(account.password);
  await dialog.getByLabel(/^确认密码/).fill(account.password);
  await dialog.getByRole("button", { name: "确定", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索团队成员" });
  await search.fill(memberName);
  const row = page.getByRole("row").filter({ hasText: memberName });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await dialog.getByRole("textbox", { name: "姓名" }).fill(`${memberName} Updated`);
  await dialog.getByRole("button", { name: "确定", exact: true }).click();
  await expect(row).toContainText(`${memberName} Updated`);
  await search.fill(outside.username);
  await expect(page.getByRole("row").filter({ hasText: outside.username })).toHaveCount(0);
  const denied = await request.patch(`${backend}/api/admin/users/${outside.id}`, { headers, data: { name: "Forbidden change" } });
  expect([403, 404]).toContain(denied.status());
  await search.fill(memberName);
  await row.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
});

test("a team leader issues, edits, rotates and deletes a project key", async ({ page, request }) => {
  const leader = await createAccount(request, "team_leader", "team_platform");
  const member = await createAccount(request, "user", "team_platform");
  const projectName = `${leader.username}-keys`;
  const prepared = await request.post(`${backend}/api/admin/projects`, {
    headers: setupHeaders, data: { name: projectName, owner_user_id: leader.id, team_id: "team_platform", status: "active" },
  });
  expect(prepared.status(), await prepared.text()).toBe(201);
  const project = await prepared.json() as { id: string };
  const headers = await signIn(page, leader);
  await page.goto("/api-keys/");
  await page.getByRole("button", { name: "发放 Key", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(projectName) }).click();
  await page.getByLabel("归属用户").selectOption(member.id);
  await page.getByRole("button", { name: "下一步" }).click();
  const name = `${leader.username}-project-key`;
  await page.getByLabel("Key 名称").fill(name);
  for (let step = 0; step < 3; step++) await page.getByRole("button", { name: "下一步" }).click();
  const creating = page.waitForResponse(response => response.url() === `${backend}/api/admin/projects/${project.id}/keys` && response.request().method() === "POST");
  await page.getByRole("button", { name: "生成 Key", exact: true }).click();
  const created = await creating;
  expect(created.status(), await created.text()).toBe(201);
  const key = await created.json() as { id: string; api_key: string; owner_user_id: string };
  expect(key.owner_user_id).toBe(member.id);
  const setup = page.getByRole("dialog", { name: "使用 API Key", exact: true });
  await expect(setup.getByLabel("完整 Key")).toHaveValue(/^sk_/);
  await setup.getByRole("button", { name: "我已保存，关闭" }).click();

  const dialog = page.getByRole("dialog");
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "编辑", exact: true }).click();
  const updated = `${name}-updated`;
  await dialog.getByLabel("Key 名称").fill(updated);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const renamed = page.getByRole("row").filter({ hasText: updated });
  await expect(renamed).toHaveCount(1);
  await renamed.getByRole("button", { name: "轮换", exact: true }).click();
  const rotating = page.waitForResponse(response => response.url() === `${backend}/api/admin/api-keys/${key.id}/rotate` && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "确认轮换", exact: true }).click();
  const rotated = await rotating;
  expect(rotated.status(), await rotated.text()).toBe(201);
  const replacement = await rotated.json() as { id: string; api_key: string; rotated_from_id: string };
  expect(replacement.rotated_from_id).toBe(key.id);
  expect(replacement.api_key !== key.api_key).toBe(true);
  await expect(setup.getByLabel("完整 Key")).toHaveValue(/^sk_/);
  await setup.getByRole("button", { name: "我已保存，关闭" }).click();

  const keys = `${backend}/api/admin/api-keys`;
  const list = await request.get(keys, { headers });
  expect(list.status()).toBe(200);
  const data = (await list.json()).data as Array<{ id: string; name: string; status: string }>;
  expect(data.find(item => item.id === key.id)).toMatchObject({ status: "revoked" });
  expect(data.find(item => item.id === replacement.id)).toMatchObject({ name: updated, status: "active" });
  const current = renamed.filter({ has: page.locator(`a[href="/api-keys/?usage_key=${replacement.id}"]`) });
  await current.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(current).toHaveCount(0);
  const remaining = await request.get(keys, { headers });
  expect((await remaining.json()).data.some((item: { id: string }) => item.id === replacement.id)).toBe(false);
});

test("the primary team leader decides key requests and the security account is denied", async ({ page, request }) => {
  const security = await createAccount(request, "security_admin");
  const account = await createAccount(request, "team_leader", "team_platform");
  const projectResponse = await request.post(`${backend}/api/admin/projects`, {
    headers: setupHeaders, data: { name: `${account.username}-approval-project`, status: "active", team_id: "team_platform", owner_user_id: account.id },
  });
  expect(projectResponse.status(), await projectResponse.text()).toBe(201);
  const project = await projectResponse.json() as { id: string };
  const flowPath = `${backend}/api/admin/resources/approval-flows`;
  const config = await request.post(flowPath, {
    headers: setupHeaders, data: { name: `${account.username}-flow`, status: "active",
      fields: { trigger: "api_key_create", approver_role: "team_leader" } },
  });
  expect(config.status(), await config.text()).toBe(201);
  const { id: flowID } = await config.json() as { id: string };
  const names = [`${account.username}-approved`, `${account.username}-rejected`];
  const ids: string[] = [];
  try {
    for (const name of names) {
      const pending = await request.post(`${backend}/api/admin/projects/${project.id}/keys`, { headers: setupHeaders, data: { name } });
      expect(pending.status(), await pending.text()).toBe(202);
      const { approval } = await pending.json() as { approval: { id: string } };
      ids.push(approval.id);
    }
    const securitySession = await request.post(`${backend}/api/admin/auth/login`, {
      data: { identity: security.email, password: security.password },
    });
    expect(securitySession.ok()).toBe(true);
    const securityToken = (await securitySession.json()).token as string;
    const securityHeaders = { authorization: `Bearer ${securityToken}` };
    const securityRecords = await request.get(`${backend}/api/admin/approvals`, { headers: securityHeaders });
    expect(securityRecords.ok()).toBe(true);
    expect((await securityRecords.json()).data.some((item: { id: string }) => ids.includes(item.id))).toBe(false);
    const denied = await request.post(`${backend}/api/admin/approvals/${ids[0]}/approve`, {
      headers: securityHeaders, data: {},
    });
    expect(denied.status()).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: "approval_primary_team_forbidden" } });
    await signIn(page, account);
    await page.goto("/approvals/");
    const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
    for (const [index, operation] of ["批准", "驳回"].entries()) {
      await search.fill(ids[index]);
      const row = page.getByRole("table").getByRole("row").filter({ has: page.getByRole("button", { name: operation, exact: true }) });
      await expect(row).toHaveCount(1);
      await row.getByRole("button", { name: operation, exact: true }).click();
      await expect(page.getByRole("table").getByRole("cell", { name: index === 0 ? "已批准" : "已驳回", exact: true })).toBeVisible();
      if (index === 0) {
        const issued = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "使用 API Key" }) });
        await expect(issued.getByLabel("完整 Key")).toHaveValue(/^sk_/);
        await issued.getByRole("button", { name: "我已保存，关闭" }).click();
      }
    }
    const keys = await request.get(`${backend}/api/admin/api-keys`, { headers: setupHeaders });
    expect(keys.ok()).toBe(true);
    const { data } = await keys.json() as { data: Array<{ name: string }> };
    expect(data.filter(key => names.includes(key.name)).map(key => key.name)).toEqual([names[0]]);
  } finally {
    const removed = await request.delete(`${flowPath}/${flowID}`, { headers: setupHeaders });
    expect(removed.status()).toBe(204);
  }
});

test("the security account sends an email through its saved channel and finds the delivery record", async ({ page, request, mailSink }) => {
  const account = await createAccount(request, "security_admin");
  const headers = await signIn(page, account);
  const channelName = `${account.username}-email`;
  await page.getByRole("complementary").getByRole("button", { name: "通知渠道", exact: true }).click();
  await page.getByRole("combobox", { name: "通知渠道类型" }).selectOption("email");
  await page.getByRole("button", { name: "配置 Email", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /^名称/ }).fill(channelName);
  await dialog.getByRole("textbox", { name: "SMTP Host", exact: true }).fill(mailSink.host);
  await dialog.getByRole("spinbutton", { name: "SMTP 端口", exact: true }).fill(String(mailSink.port));
  await dialog.getByRole("combobox", { name: /^SMTP 加密/ }).selectOption("auto");
  await dialog.getByRole("textbox", { name: "SMTP 用户名", exact: true }).fill("");
  await dialog.getByRole("textbox", { name: "发件人", exact: true }).fill("sender@example.test");
  await dialog.getByRole("textbox", { name: /^收件人/ }).fill(account.email);
  const creating = page.waitForResponse(response => response.url() === notificationChannels && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const created = await creating;
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json() as { id: string };
  try {
    const row = page.getByRole("row").filter({ hasText: channelName });
    const sending = page.waitForResponse(response => response.url() === `${notificationChannels}/${id}/test` && response.request().method() === "POST");
    await row.getByRole("button", { name: "发送测试通知", exact: true }).click();
    const response = await sending;
    expect(response.status()).toBe(200);
    const delivery = await response.json() as { alert_id: string; channel_id: string; status: string };
    expect(delivery).toMatchObject({ channel_id: id, status: "success" });
    expect(mailSink.messages).toHaveLength(1);
    expect(mailSink.messages[0]).toContain(`To: ${account.email}`);
    await page.getByRole("complementary").getByRole("button", { name: "通知记录", exact: true }).click();
    await page.getByRole("searchbox", { name: "搜索名称、ID、状态" }).fill(delivery.alert_id);
    const record = page.getByRole("row").filter({ hasText: delivery.alert_id });
    await expect(record).toContainText(account.email);
    await expect(record).toContainText("成功");
  } finally {
    await request.delete(`${notificationChannels}/${id}`, { headers });
  }
});

test("the platform administrator imports accounts and emails a reset after each import", async ({ page, request, mailSink }) => {
  const created = await request.post(notificationChannels, { headers: setupHeaders, data: {
    name: "CSV import mail sink", status: "active", fields: {
      type: "email", smtp_host: mailSink.host, smtp_port: mailSink.port, smtp_from: "sender@example.test",
    },
  } });
  expect(created.status(), await created.text()).toBe(201);
  const channel = await created.json() as { id: string };
  try {
    const username = await importAccountTwice(page);
    const accounts = await request.get(`${backend}/api/admin/users`, { headers: setupHeaders });
    expect((await accounts.json()).data.filter((account: { username: string }) => account.username === username)).toEqual([
      expect.objectContaining({ name: "CSV Patrol Updated", role: "user" }),
    ]);
    expect(mailSink.messages).toHaveLength(2);
    for (const message of mailSink.messages) {
      expect(message.includes(`To: ${username}@example.test`) && message.includes("#reset_token=")).toBe(true);
    }
  } finally {
    await request.delete(`${notificationChannels}/${channel.id}`, { headers: setupHeaders });
  }
});

async function importAccountTwice(page: Page) {
  await login(page);
  await page.goto("/users/");
  const username = `csv-patrol-${randomUUID().slice(0, 10)}`;
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  const row = page.getByRole("table").getByRole("row").filter({ hasText: username });
  for (const [index, displayName] of ["CSV Patrol New", "CSV Patrol Updated"].entries()) {
    await page.getByRole("button", { name: "导入用户", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "导入用户", exact: true });
    const csv = `username,name,email,role,team_id,status\n${username},${displayName},${username}@example.test,user,team_platform,active`;
    await dialog.getByRole("textbox", { name: /^CSV 内容/ }).fill(csv);
    const importing = page.waitForResponse(response => response.url() === `${backend}/api/admin/users/import` && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "开始导入", exact: true }).click();
    const response = await importing;
    expect(response.ok(), await response.text()).toBe(true);
    expect(await response.json()).toMatchObject({ created: index === 0 ? 1 : 0, updated: index === 0 ? 0 : 1, reset_emails_sent: 1 });
    await search.fill(username);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(displayName);
  }
  return username;
}

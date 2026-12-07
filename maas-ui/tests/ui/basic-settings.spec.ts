import { expectTokenCss } from "./shared-layout";
import { capture, expect, test } from "./harness";
import { installConsistencyReads } from "./fixtures/ui-consistency";

test("basic settings group the gateway fields and report catalog sync", async ({ api, page }, info) => {
  installConsistencyReads(api, "settings");
  api.replaceResponse("GET", "/api/admin/resources/settings", { data: [{
    id: "cfg_gateway", name: "Gateway", status: "active", fields: {
      provider_egress_mode: "inherit_environment",
      provider_synthetic_dns_enabled: false,
      provider_synthetic_dns_cidrs: "198.18.0.0/15",
    },
  }] });
  api.define("POST", "/api/admin/models/restore-defaults", input => {
    expect(input.body).toEqual({});
    return { json: { data: {} } };
  });

  await page.goto("/settings/");
  const content = page.locator(".content-panel");
  const settings = content.locator(".system-settings-section");
  await expect(settings.getByRole("heading", { level: 4 })).toHaveText([
    "基础网关与配额", "API Key 与安全策略", "上游出口代理", "高级网络（Synthetic DNS / Fake-IP）",
  ]);
  await expect(settings.getByText("沿用系统环境网络（未启用统一代理）")).toBeVisible();
  await expect(settings.getByText("已关闭", { exact: true })).toBeVisible();
  for (const text of ["控制台偏好", "界面语言", "cfg_gateway", "插件面板", "插件运行时状态", "代理密码", "代理 Host", "Synthetic DNS / Fake-IP 网段"]) {
    await expect(content.getByText(text, { exact: true })).toHaveCount(0);
  }
  await capture(page, info, settings, "basic-settings-groups", "职责分组与默认折叠的基础设置", "viewport");

  const edit = settings.getByRole("button", { name: "编辑配置", exact: true });
  await expect(edit).toHaveCount(1);
  await expect(settings.getByRole("heading", { name: "基础设置", exact: true })).toHaveCount(0);
  await expect(settings.locator('[data-ui="settings-panel"]').first().getByRole("button", { name: "编辑配置" })).toBeVisible();
  await expect(content.getByRole("combobox", { name: "系统设置分类", exact: true })).toHaveCount(0);
  await expect(settings.locator('[data-ui="settings-panel"] h3')).toHaveText(["网关基础设置", "模型参考目录"]);
  await expect(settings.locator('[data-ui="settings-panel"]')).toHaveCount(2);
  await expectTokenCss(settings.getByRole("heading", { level: 3, name: "网关基础设置" }), "font-size", "--text-md");
  await expectTokenCss(settings.getByRole("heading", { level: 4 }).first(), "font-size", "--text-sm");
  await expectTokenCss(settings.locator("dt").first(), "font-size", "--text-xs");
  await edit.click();
  const editor = page.getByRole("dialog", { name: "系统设置", exact: true });
  const egress = editor.getByLabel(/^Provider 出口模式/);
  const syntheticDNS = editor.getByRole("radiogroup", { name: "允许 Provider 使用 Synthetic DNS / Fake-IP", exact: true });
  await expect(egress.locator("option:checked")).toHaveText("沿用系统环境");
  await expect(editor.getByRole("textbox", { name: "代理 Host", exact: true })).toHaveCount(0);
  await expect(editor.getByRole("textbox", { name: /^Synthetic DNS \/ Fake-IP 网段/ })).toHaveCount(0);
  await egress.selectOption("configured_proxy");
  await expect(editor.getByRole("textbox", { name: "代理 Host", exact: true })).toBeVisible();
  await syntheticDNS.getByRole("radio").filter({ hasText: /^开启$/ }).click();
  const ranges = editor.getByRole("textbox", { name: /^Synthetic DNS \/ Fake-IP 网段/ });
  await expect(ranges).toHaveValue("198.18.0.0/15");
  await syntheticDNS.getByRole("radio").filter({ hasText: /^关闭$/ }).click();
  await expect(ranges).toHaveCount(0);
  await editor.getByRole("button", { name: "取消" }).click();

  await expect(settings.getByText("可手动同步", { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "同步模型参考目录" }).click();
  await page.getByRole("dialog", { name: "同步模型参考目录" }).getByRole("button", { name: "同步", exact: true }).click();
  await expect(settings.getByText(/^上次同步：/)).toBeVisible();
  await expect(settings.getByRole("button", { name: "同步模型参考目录" })).toBeEnabled();
});

test("settings pages use sidebar navigation and list cards keep their position", async ({ api, page }, info) => {
  installConsistencyReads(api, ["settings", "role-configs"]);
  await page.goto("/settings/");
  const sidebar = page.locator(".sidebar");
  const content = page.locator(".content-panel");

  async function listGeometry() {
    const table = content.getByRole("table");
    const card = content.locator(".list-card").filter({ has: page.getByRole("table") });
    const toolbar = card.locator('[data-ui="filter-bar"]');
    const [frame, filters, header] = await Promise.all([
      card.boundingBox(), toolbar.boundingBox(), table.locator("thead").boundingBox(),
    ]);
    return { left: frame!.x, top: frame!.y, width: frame!.width, toolbarLeft: filters!.x, tableHeaderLeft: header!.x, tableTop: header!.y };
  }

  let roleList: Awaited<ReturnType<typeof listGeometry>> | undefined;
  for (const [menu, path, ready] of [
    ["角色配置", "/role-configs/", content.getByRole("table")],
    ["身份源", "/identity-providers/", content.getByRole("table")],
    ["基础设置", "/settings/", content.getByRole("heading", { name: "网关基础设置", exact: true })],
  ] as const) {
    await sidebar.getByRole("button", { name: menu, exact: true }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("navigation", { name: "当前位置" })).toContainText(menu);
    await expect(ready).toBeVisible();
    await expect(content.getByRole("combobox", { name: "系统设置分类", exact: true })).toHaveCount(0);
    if (menu === "角色配置") roleList = await listGeometry();
    if (menu === "身份源") {
      const identityList = await listGeometry();
      for (const [key, value] of Object.entries(identityList)) {
        expect.soft(Math.abs(value - roleList![key as keyof typeof roleList]), `Identity list ${key}`).toBeLessThanOrEqual(1);
      }
      await capture(page, info, content.locator(".list-card"), "settings-identity-list", "身份源列表与其他设置列表对齐");
    }
  }
});

test("saving proxy and Synthetic DNS settings retains the chosen values after reload", async ({ api, page }) => {
  installConsistencyReads(api, "settings");
  const path = "/api/admin/resources/settings";
  const fixture = { id: "cfg_gateway", name: "Gateway", status: "active", fields: {
    provider_egress_mode: "inherit_environment", provider_synthetic_dns_enabled: false, provider_synthetic_dns_cidrs: "198.18.0.0/15",
  } };
  api.replaceResponse("GET", path, { data: [fixture] });
  api.define("PATCH", `${path}/${fixture.id}`, ({ body }) => {
    expect(body).toMatchObject({ fields: {
      provider_egress_mode: "configured_proxy", provider_proxy_protocol: "http", provider_proxy_host: "proxy.example.test",
      provider_proxy_port: 8080, provider_synthetic_dns_enabled: true, provider_synthetic_dns_cidrs: "198.18.0.0/15",
    } });
    const changed = { ...fixture, ...(body as object) };
    api.replaceResponse("GET", path, { data: [changed] });
    return { json: changed };
  });
  await page.goto("/settings/");
  const edit = page.getByRole("button", { name: "编辑配置", exact: true });
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "系统设置", exact: true });
  const mode = dialog.getByLabel(/^Provider 出口模式/);
  await mode.selectOption("configured_proxy");
  const protocol = dialog.getByRole("combobox", { name: /^代理协议/ });
  await protocol.selectOption("http");
  const proxy = dialog.getByRole("textbox", { name: "代理 Host", exact: true });
  await proxy.fill("proxy.example.test");
  await dialog.getByRole("spinbutton", { name: /^代理端口/ }).fill("8080");
  const enabled = dialog.getByRole("radiogroup", { name: "允许 Provider 使用 Synthetic DNS / Fake-IP", exact: true }).getByRole("radio").filter({ hasText: /^开启$/ });
  await enabled.click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await edit.click();
  await expect(mode).toHaveValue("configured_proxy");
  await expect(protocol).toHaveValue("http");
  await expect(proxy).toHaveValue("proxy.example.test");
  await expect(enabled).toBeChecked();
  await expect(dialog.getByRole("textbox", { name: /^Synthetic DNS \/ Fake-IP 网段/ })).toHaveValue("198.18.0.0/15");
});

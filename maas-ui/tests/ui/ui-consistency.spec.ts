import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { capture, expect, section, test } from "./harness";
import {
  consistencyLeader, consistencyProvider, installBillingReconciliationReads, installConsistencyReads,
  installPersonalKeyReads, installTeamTableReads, type ConsistencyView,
} from "./fixtures/ui-consistency";
import { readStatementQuery, statementResponse } from "./fixtures/billing";
import { model, project, shellResponses, user } from "./fixtures/shell";
import { installUsageFixtures } from "./fixtures/global-usage";
import { renderUIPrimitives } from "./fixtures/ui-primitives";
import { inspectControlStyles, inspectFocus, inspectHover } from "./control-styles";
import { inspectDialogScroll, inspectFormRows, inspectTableFrames, inspectUI, standardToolbars } from "./ui-inspection";
import { expectCompactFilterGaps, expectFilterRow, expectFormActionRow, expectRowAction, expectSharedTable, expectTokenCss } from "./shared-layout";

const rechargeScenarios: { view: ConsistencyView; path: string; ready: (page: Page) => Locator; label: string }[] = [
  { view: "recharge-settings", path: "/billing/", ready: page => page.getByLabel(/^最低金额（元）\*?$/), label: "充值设置" },
  { view: "balance-recharge", path: "/balance-recharge/", ready: page => page.getByRole("table", { name: "充值订单", exact: true }), label: "余额充值" },
];

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function expectDialogSpacing(dialog: Locator, horizontalPadding: number) {
  const body = dialog.locator(":scope > :is(.modal-body, .modal-scroll-body, .ui-modal-content)");
  await expect(body).toHaveCSS("padding", `20px ${horizontalPadding}px`);
  await expect(body).toHaveCSS("row-gap", /^(16|17|18|19|20)px$/);
  expect(await body.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

async function editCustomHeader(dialog: Locator, state: string) {
  const headers = dialog.locator(".provider-custom-headers");
  await expect(headers.getByRole("heading", { name: "自定义请求头" })).toBeVisible();
  await headers.getByRole("button", { name: "新增请求头" }).click();
  await headers.getByLabel("请求头名称", { exact: true }).fill("X-Consistency");
  await headers.getByLabel("请求头值", { exact: true }).fill(state);
  const preview = headers.locator("summary", { hasText: "最终请求头预览" });
  const details = preview.locator("..");
  await expect(preview).toBeVisible();
  if (await details.getAttribute("open") !== null) await preview.click();
  await expect(details).not.toHaveAttribute("open", "");
  await preview.click();
  await expect(details).toHaveAttribute("open", "");
  await expect(headers.getByText(`X-Consistency: ${state}`, { exact: true })).toBeVisible();
}

const paginationSelector = '[data-ui="pagination"]';

// The sidebar follows viewport changes through a matchMedia listener in a React
// effect, so a resize to desktop re-expands it one frame later. Reading geometry
// straight after setViewportSize can still see the collapsed 72px rail.
async function settleShellForViewport(page: Page, width: number) {
  const shell = page.locator(".app-shell");
  if (width > 980) await expect(shell).not.toHaveClass(/(?:^|\s)sidebar-collapsed(?:\s|$)/);
  else await expect(shell).toHaveClass(/(?:^|\s)sidebar-collapsed(?:\s|$)/);
}

async function expectStandardControls(view: Locator) {
  await expect(view.locator('select:not([data-ui="select"])')).toHaveCount(0);
  await expect(view.locator(`:is(${standardToolbars}) button:not([data-ui="button"], [data-ui="tab"])`)).toHaveCount(0);
}

async function expectSecondaryButton(button: Locator) {
  await expect(button).toHaveAttribute("data-ui", "button");
  await expect(button).toHaveAttribute("data-variant", "secondary");
  await expect(button).toHaveCSS("border-top-width", "1px");
  await expectTokenCss(button, "border-top-left-radius", "--radius-md");
  await expectTokenCss(button, "height", "--control-h-sm");
}

async function expectMatchingTextInputs(dialog: Locator, labels: [RegExp, RegExp], sideBySide: boolean) {
  const measurements = [];
  for (const name of labels) {
    const field = dialog.getByRole("textbox", { name });
    await expect(field).toHaveAttribute("data-ui", "input");
    await expect(field).toHaveCSS("height", "32px");
    measurements.push(await field.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const { backgroundColor, borderRadius, borderWidth, fontSize } = getComputedStyle(element);
      return { x, y, width, height, style: { backgroundColor, borderRadius, borderWidth, fontSize } };
    }));
  }
  const [name, description] = measurements;
  expect(name.style).toEqual(description.style);
  if (sideBySide) {
    expect(Math.abs(name.y - description.y), "Name and description must be on the same row").toBeLessThanOrEqual(1);
    expect(description.x).toBeGreaterThanOrEqual(name.x + name.width - 1);
  } else {
    expect(description.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
  }
}

async function expectFormFields(scope: Locator) {
  const measurements = await scope.locator(':is(input[data-ui="input"], select[data-ui="select"], textarea):visible').evaluateAll(controls =>
    controls.map(control => {
      const field = control.closest(".field");
      const label = field?.querySelector(":scope > span:first-child");
      const slot = control.closest('[data-ui="input-shell"], .ui-select') ?? control;
      const bounds = slot.getBoundingClientRect();
      return {
        name: label?.textContent ?? control.getAttribute("aria-label") ?? control.getAttribute("placeholder"),
        height: bounds.height,
        font: getComputedStyle(control).fontSize,
        multiline: control instanceof HTMLTextAreaElement,
        gap: label ? bounds.top - label.getBoundingClientRect().bottom : null,
        fill: field && slot.parentElement === field ? field.clientWidth - bounds.width : null,
      };
    }),
  );
  expect(measurements.length).toBeGreaterThan(0);
  for (const field of measurements) {
    if (!field.multiline) {
      expect(field.height, field.name ?? "Control height").toBe(32);
      expect(field.font, field.name ?? "Control font size").toBe("13px");
    }
    if (field.gap !== null) expect(field.gap, field.name ?? "Label gap").toBeGreaterThanOrEqual(4);
    if (field.fill !== null) expect(Math.abs(field.fill), field.name ?? "Field width").toBeLessThanOrEqual(1);
  }
}

test.describe("Unauthenticated layout", () => {
  test.use({ sessionUser: null, viewport: { width: 1440, height: 1000 } });

  test("login introduction stays anchored across registration and password reset", async ({ api, page }, info) => {
    api.respond("GET", "/api/admin/auth/identity-providers", { data: [] });
    api.respond("GET", "/api/admin/auth/register/captcha", {
      captcha_id: "consistency-captcha", expires_in_secs: 300,
      image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    });
    api.define("POST", "/api/admin/auth/reset-password", ({ body }) => {
      expect(body).toEqual({ token: "fixture-reset", password: "synthetic-password" });
      return { json: {} };
    });
    await page.goto("/");
    const intro = page.locator(".tc-login-preview-intro");
    const panel = page.locator(".tc-login-preview-panel");
    const top = () => intro.evaluate(element => element.getBoundingClientRect().top);
    await expect(page.getByRole("heading", { name: "欢迎回来", exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const initial = await top();
    const loginHeight = (await panel.boundingBox())!.height;
    await page.getByRole("button", { name: "邮箱注册", exact: true }).click();
    await expect(page.getByRole("heading", { name: "注册账号", exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: "验证码", exact: true })).toBeVisible();
    expect(Math.abs((await panel.boundingBox())!.height - loginHeight)).toBeGreaterThan(1);
    expect(Math.abs(await top() - initial)).toBeLessThanOrEqual(1);
    await capture(page, info, intro, "consistency-login-register", "注册时左侧介绍位置保持稳定", "viewport");
    await page.getByRole("button", { name: "已有账号？返回登录", exact: true }).click();
    await expect(page.getByRole("heading", { name: "欢迎回来", exact: true })).toBeVisible();
    expect(Math.abs(await top() - initial)).toBeLessThanOrEqual(1);

    await page.goto("/#reset_token=fixture-reset");
    await page.reload();
    await expect(page.getByRole("heading", { name: "重置密码", exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(Math.abs(await top() - initial)).toBeLessThanOrEqual(1);
    await page.getByLabel(/^新密码\*?$/).fill("synthetic-password");
    await page.getByLabel(/^确认新密码\*?$/).fill("synthetic-password");
    await page.getByRole("button", { name: "重置密码", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("密码已重置，请使用新密码登录");
    expect(Math.abs(await top() - initial)).toBeLessThanOrEqual(1);
  });
});

test.describe("UI consistency", () => {
  test.use({ sessionUser: user, viewport: { width: 1440, height: 1000 } });

  for (const theme of ["light", "dark"] as const) {
    test(`administrator sidebar patrol keeps the accent and header stable (${theme})`, async ({ context, page, api }, info) => {
      test.setTimeout(90_000);
      // The full sidebar inventory runs in menu-patrol.spec.ts. These pages exercise shell reuse and specific workflows.
      const scenarios = [
        { view: "overview", menu: "平台总览", ready: () => page.locator(".overview-report") },
        { view: "providers", menu: "供应商", ready: () => page.getByText(consistencyProvider.name, { exact: true }).first() },
        { view: "models", menu: "模型目录", ready: () => page.getByRole("button", { name: `查看模型详情：${model.name}`, exact: true }) },
        { view: "routes", menu: "路由策略", ready: () => page.getByRole("button", { name: `配置路由：${model.name}`, exact: true }) },
        { view: "projects", menu: "客户项目", ready: () => page.getByText(project.name, { exact: true }).first() },
        { view: "api-keys", menu: "Key 管理", ready: () => page.getByText("Synthetic Consistency Key", { exact: true }) },
        { view: "billing", menu: "成本账单", ready: () => page.getByRole("combobox", { name: /^搜索(?:客户)?项目$/ }) },
        { view: "customer-reconciliation", menu: "对账中心", ready: () => page.getByRole("combobox", { name: "客户", exact: true }) },
        { view: "audit", menu: "请求日志", ready: () => page.locator('.request-history [data-ui="pagination"]') },
        { view: "users", menu: "平台账号", ready: () => page.getByRole("button", { name: "开通客户", exact: true }) },
        { view: "role-configs", menu: "角色配置", ready: () => page.getByRole("row").filter({ hasText: "Consistency Role" }) },
        { view: "security-policies", menu: "安全策略", ready: () => page.locator(".security-policies-view") },
        { view: "plugins", menu: "插件管理", ready: () => page.getByRole("table", { name: "已安装插件", exact: true }) },
        { view: "settings", menu: "基础设置", ready: () => page.locator(".system-settings-section") },
        { view: "identity-providers", menu: "身份源", ready: () => page.locator(".resource-table-pane table") },
        { view: "notification-channels", menu: "通知渠道", ready: () => page.getByRole("combobox", { name: "通知渠道类型" }) },
        { view: "database-status", menu: "数据库状态", ready: () => page.getByRole("region", { name: "数据库状态", exact: true }) },
        { view: "settlement-settings", menu: "结算配置", ready: () => page.getByText("汇率已配置", { exact: true }) },
      ] satisfies { view: ConsistencyView; menu: string; ready: () => Locator }[];
      let releaseManifest!: (response: { json: unknown }) => void;
      const manifest = new Promise<{ json: unknown }>(resolve => { releaseManifest = resolve; });
      installConsistencyReads(api, scenarios.map(scenario => scenario.view), () => manifest);
      const errors = collectErrors(page);
      await context.addInitScript(value => {
        localStorage.setItem("tokenhub.theme", value);
        const samples = new Set<string>();
        Object.defineProperty(window, "adminAccentSamples", { value: samples });
        function sample() {
          const console = document.querySelector(".app-shell");
          const colors = ["--accent", "--accent-fill", "--accent-fill-hover"];
          for (const node of console?.querySelectorAll(".workspace, .content-panel, .page-header, [data-ui=button], [role=dialog]") ?? []) {
            const style = getComputedStyle(node);
            samples.add(style.getPropertyValue("--accent").trim());
            const shellStyle = getComputedStyle(console!);
            for (const color of colors) {
              if (style.getPropertyValue(color) !== shellStyle.getPropertyValue(color)) samples.add(`Overridden ${color}`);
            }
          }
          requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, theme);

      await page.goto("/overview/");
      const shell = page.locator(".app-shell");
      const header = shell.locator(".page-header");
      const title = header.locator('[aria-current="page"]');
      const accent = theme === "light" ? "#8a5fc4" : "#a37fd2";
      await expect(shell).toHaveAttribute("data-theme", theme);
      await expect(header).toHaveCSS("--accent", accent);
      const geometry = () => header.evaluate(node => {
        const { x, y, width, bottom } = node.getBoundingClientRect();
        const title = node.querySelector('[aria-current="page"]')!.getBoundingClientRect();
        const trail = node.querySelector(".page-breadcrumb")!.getBoundingClientRect();
        return { x, y, width, bottom, trailX: trail.x, titleY: title.y };
      });
      const initial = await geometry();
      const adminContent = await shell.locator(".source-admin-content").elementHandle();
      releaseManifest({ json: { data: [{
        id: "fixture-blue", plugin_id: "fixture-sim", slot: "theme.tokens",
        schema: { default: true, mode: theme, tokens: { accent: "#2563eb" } },
      }] } });
      await expect(shell.getByText("3", { exact: true }).first()).toBeVisible();

      for (const scenario of scenarios) {
        await test.step(scenario.view, async () => {
          if (scenario.view !== "overview") {
            await shell.locator(".sidebar").getByRole("button", { name: scenario.menu, exact: true }).click();
          }
          await expect(page).toHaveURL(new RegExp(`/${scenario.view}/?$`));
          await expect(title).toHaveText(scenario.menu);
          await expect(scenario.ready()).toBeVisible();
          await expect(header.locator(".scope-chip")).toHaveCount(0);
          await expect(header.getByText("记录", { exact: true })).toHaveCount(0);
          await expect(shell.getByText(/全(?:局)?平台范围/)).toHaveCount(0);
          await expect(header).toHaveCSS("--accent", accent);
          await expect(header).toHaveCSS("border-bottom-width", "1px");
          const position = await geometry();
          for (const key of Object.keys(initial) as (keyof typeof initial)[]) {
            expect(Math.abs(position[key] - initial[key]), key).toBeLessThanOrEqual(1);
          }
          const content = shell.locator(".content-panel");
          await expect(content.locator("h1")).toHaveCount(0);
          await expect(content.getByRole("heading", { level: 2, name: scenario.menu, exact: true })).toHaveCount(0);
          for (const title of ["网关概览", "对外模型目录", "模型路由规则", "渠道配置"]) {
            await expect(content.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
          }
          await expect(content.getByRole("tablist")).toHaveCount(scenario.view === "billing" ? 1 : 0);
          await expectStandardControls(content);
          await inspectUI(shell);
          if (scenario.view === "audit") {
            await capture(page, info, scenario.ready(), `consistency-audit-pagination-${theme}`, "审计日志分页");
          }
          if (["models", "providers", "projects", "api-keys", "users", "role-configs", "identity-providers", "audit"].includes(scenario.view)) {
            if (scenario.view === "models") {
              await content.getByRole("combobox", { name: "展示方式" }).selectOption("table");
              const search = content.getByPlaceholder("搜索对外模型、Provider 或上游模型", { exact: true });
              await expect(search).toBeVisible();
              expect((await search.boundingBox())!.width).toBeGreaterThanOrEqual(160);
            }
            if (scenario.view === "audit") await content.getByRole("combobox", { name: "日志类型" }).selectOption("admin");
            await expect(content.locator('[data-ui="data-table"]').first()).toBeVisible();
            expect(await inspectTableFrames(content)).toEqual([]);
          }
          if (scenario.view === "overview") {
            await page.getByRole("button", { name: "外观设置", exact: true }).click();
            const drawer = page.getByRole("dialog", { name: "外观设置", exact: true });
            await inspectUI(drawer, { dialog: "contained" });
            await expect(drawer.getByRole("radio")).toHaveCount(16);
            await capture(page, info, drawer, `appearance-drawer-${theme}`, "外观设置抽屉", "viewport");
            await page.keyboard.press("Escape");
          }
          await content.evaluate(node => { node.scrollTop = 0; });
          await capture(page, info, shell, `admin-patrol-${scenario.view}-${theme}`, scenario.menu, "viewport");
          if (scenario.view === "projects") {
            await page.getByRole("button", { name: "新建客户项目并配置客户团队", exact: true }).click();
            const editor = page.getByRole("dialog", { name: "创建客户项目", exact: true });
            await inspectUI(editor, { dialog: "contained" });
            await editor.getByRole("combobox", { name: /^模型访问模式/ }).selectOption("restricted");
            await editor.getByRole("searchbox", { name: "按模型名称搜索", exact: true }).fill(model.name);
            await editor.getByRole("button", { name: "全选当前搜索结果", exact: true }).click();
            await expect(editor.getByRole("checkbox", { name: model.name, exact: true })).toBeChecked();
            await inspectUI(editor, { dialog: "contained" });
            await capture(page, info, editor, `admin-project-model-access-${theme}`, "客户项目模型访问", "viewport");
            await editor.getByRole("button", { name: "取消", exact: true }).click();
          }
          if (scenario.view === "billing") {
            const apiCalls = api.calls.length;
            await page.getByRole("tab", { name: "计费管理", exact: true }).click();
            await inspectUI(page.locator("#billing-panel-management"));
            await page.getByRole("tab", { name: "费用对账单", exact: true }).click();
            await expect(scenario.ready()).toBeVisible();
            expect(api.calls.length).toBe(apiCalls);
          }
          if (scenario.view === "plugins") {
            await page.getByRole("button", { name: "安装本地插件", exact: true }).click();
            const installer = page.getByRole("dialog", { name: "安装插件包", exact: true });
            await expect(installer).toBeFocused();
            await expect(installer.getByLabel(/^下载 URL\*?$/)).toBeVisible();
            await inspectUI(installer, { dialog: "contained" });
            await installer.getByRole("combobox", { name: "安装方式" }).selectOption("upload");
            await expect(installer.getByRole("combobox", { name: "安装方式" })).toHaveValue("upload");
            await inspectUI(installer, { dialog: "contained" });
            await installer.getByRole("button", { name: "关闭", exact: true }).click();
          }
        });
      }

      await shell.locator(".sidebar").getByRole("button", { name: "平台总览", exact: true }).click();
      await expect(title).toHaveText("平台总览");
      await expect(scenarios[0].ready()).toBeVisible();
      await page.waitForLoadState("networkidle");
      for (const path of ["overview", "providers", "plugin-ui-manifest"]) {
        expect(api.calls.filter(call => call.path === `/api/admin/${path}`), path).toHaveLength(1);
      }
      expect(await adminContent!.evaluate(node => node.isConnected)).toBe(true);
      const samples = await page.evaluate(() => [...(window as unknown as { adminAccentSamples: Set<string> }).adminAccentSamples]);
      expect(samples).toContain(accent);
      expect(samples.filter(color => color !== "#8a5fc4" && color !== "#a37fd2")).toEqual([]);
      expect(errors, "Unexpected browser errors").toEqual([]);
    });
  }

  for (const scenario of rechargeScenarios) {
    test.describe(scenario.view, () => {
      test.use({ sessionUser: scenario.view === "balance-recharge" ? { ...user, role: "consumer" } : user });
      for (const theme of ["light", "dark"] as const) {
        test(`core console geometry: ${scenario.view} (${theme})`, async ({ context, page, api }, info) => {
          installConsistencyReads(api, scenario.view);
          const errors = collectErrors(page);
          await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
          await page.goto(scenario.path);
          const shell = page.locator(".app-shell");
          await expect(shell).toHaveAttribute("data-theme", theme);
          if (scenario.view === "recharge-settings") await page.getByRole("tab", { name: "充值设置", exact: true }).click();
          await expect(scenario.ready(page)).toBeVisible();
          await page.waitForLoadState("networkidle");
          await inspectUI(shell);
          await capture(page, info, shell, `consistency-${scenario.view}-${theme}`, scenario.label, "viewport");
          expect(errors, "Unexpected browser errors").toEqual([]);
        });
      }
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`audit selector remains readable in ${theme} theme`, async ({ api, context, page }) => {
      installConsistencyReads(api, "audit");
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      await page.goto("/audit/");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", theme);
      const selector = page.getByRole("combobox", { name: "日志类型" });
      for (const [value, label, search] of [
        ["requests", "大模型请求历史", "搜索请求历史"],
        ["admin", "后台操作审计", "搜索后台操作审计"],
      ]) {
        await selector.selectOption(value);
        await expect(selector.locator("option:checked")).toHaveText(new RegExp(label + " \\(\\d+\\)"));
        await expect(selector).toHaveCSS("height", "32px");
        const toolbar = selector.locator("xpath=ancestor::div[@data-ui='filter-bar']");
        const searchInput = toolbar.getByLabel(search, { exact: true });
        await expect(searchInput).toBeVisible();
        await inspectUI(toolbar, { singleRow: true });
      }
    });
  }

  test("usage totals lead the page and Token types fill the details grid", async ({ api, page }, info) => {
    installUsageFixtures(api);
    await page.goto("/usage/");
    const overview = page.getByRole("region", { name: "用量概览" });
    const details = page.getByText("Token 类型", { exact: true });
    await expect(overview.getByRole("group", { name: "估算成本" })).toBeVisible();
    await expect(overview.getByRole("group", { name: "请求数" })).toBeVisible();
    await expect(overview.getByRole("group", { name: "总 Token" })).toBeVisible();
    const table = details.locator("xpath=../..").getByRole("table");
    await expect(table.getByRole("columnheader", { name: "Token" })).toHaveAttribute("data-numeric", "true");
    await expect(table.getByRole("cell").nth(1)).toHaveCSS("text-align", "end");
    expect((await overview.boundingBox())!.y).toBeLessThan((await details.boundingBox())!.y);
    expect((await details.locator("xpath=../..").boundingBox())!.width).toBeCloseTo((await overview.boundingBox())!.width, 0);
    await capture(page, info, overview, "usage-summary-totals", "用量概览与累计成本");
  });

  test("reconciliation history uses standard buttons and a centered empty state", async ({ api, page }, info) => {
    const base = "/api/admin/customer-reconciliation";
    api.respond("GET", `${base}/customers`, { data: [{ id: "review-team", name: "Review Team" }] });
    const job = { id: "review-job", team_id: "review-team", kind: "snapshot", status: "completed", created_at: "2026-09-07T02:00:00Z" };
    api.respond("GET", "/api/admin/api-keys", { data: [] });
    api.respond("GET", `${base}/jobs`, { data: [job] });
    api.respond("GET", `${base}/jobs/${job.id}`, { job, query: { from: "2026-08-01", to: "2026-09-01", timezone: "UTC" } });
    await page.goto("/customer-reconciliation/");
    await expectRowAction(page.getByRole("button", { name: "恢复预览", exact: true }));
    await page.getByRole("combobox", { name: "对账中心", exact: true }).selectOption("history");
    const scope = page.locator(".customer-reconciliation");
    const refresh = scope.getByRole("button", { name: "刷新", exact: true });
    await expect(refresh).toHaveAttribute("data-ui", "button");
    await expectTokenCss(refresh, "height", "--control-h-md");
    const empty = scope.getByRole("cell").filter({ has: page.getByRole("status") });
    await expect(empty).toHaveText("暂无导出记录，先预览消费并生成对账包。");
    await expect(empty).toHaveCSS("text-align", "center");
    await expect(empty.locator(".ui-empty-state")).toHaveCSS("text-align", "center");
    await expect(empty).toHaveCSS("padding-top", "0px");
    const table = (await scope.getByRole("table").boundingBox())!;
    const emptyBox = (await empty.boundingBox())!;
    expect(Math.abs(emptyBox.y + emptyBox.height - table.y - table.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(emptyBox.x + emptyBox.width / 2 - table.x - table.width / 2)).toBeLessThanOrEqual(1);
    await inspectUI(scope);
    await capture(page, info, scope, "consistency-reconciliation-empty", "对账导出记录空态与刷新按钮", "viewport");
  });

  for (const populated of [false, true]) {
    test(`model directory waits for provider models before showing the ${populated ? "catalog" : "onboarding"}`, async ({ api, page }) => {
      installConsistencyReads(api, ["overview", "models"]);
      if (!populated) {
        api.replaceResponse("GET", "/api/admin/models", { data: [] });
        api.replaceResponse("GET", "/api/admin/provider-models", { data: [] });
      }
      let release!: () => void;
      const response = new Promise<void>(resolve => { release = resolve; });
      let requested = false;
      await page.route("**/api/admin/provider-models", async route => {
        if (route.request().method() === "GET") {
          requested = true;
          await response;
        }
        await route.fallback();
      });
      await page.goto("/overview/");
      await page.locator(".sidebar").getByRole("button", { name: "模型目录", exact: true }).click();
      try {
        await expect.poll(() => requested).toBe(true);
        await expect(page.getByText("正在加载模型列表...", { exact: true })).toBeVisible();
        await expect(page.locator(".model-directory")).toHaveCount(0);
        await expect(page.getByText("先引入可用的 Provider 模型", { exact: true })).toHaveCount(0);
      } finally {
        release();
      }
      if (populated) await expect(page.getByRole("button", { name: `查看模型详情：${model.name}` })).toBeVisible();
      else await expect(page.getByText("先引入可用的 Provider 模型", { exact: true })).toBeVisible();
      await expect(page.getByText("正在加载模型列表...", { exact: true })).toHaveCount(0);
    });
  }

  test("project workspace has equal field widths and labels include the quota currency", async ({ api, page }, info) => {
    installConsistencyReads(api, "projects");
    await page.goto("/projects/");
    await page.getByRole("button", { name: "查看与配置", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: project.name });
    await expect(dialog.getByRole("spinbutton", { name: "每日成本上限（USD）", exact: true })).toBeVisible();
    await expect(dialog.getByRole("spinbutton", { name: "每月成本上限（USD）", exact: true })).toBeVisible();
    await expect(dialog.getByText("$", { exact: true })).toHaveCount(0);
    await inspectUI(dialog, { dialog: "scrolling" });
    await dialog.getByRole("button", { name: "编辑客户项目", exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "项目名称", exact: true })).toBeVisible();
    const teams = dialog.locator(".project-teams-editor");
    await teams.getByRole("button", { name: "添加协作团队", exact: true }).click();
    await expectFormFields(dialog);
    for (const selector of [".project-basics-grid", ".project-team-editor-grid", ".project-team-draft-row", ".project-quota-grid"]) {
      const widths = await dialog.locator(selector).locator('input[data-ui="input"], select[data-ui="select"]')
        .evaluateAll(controls => controls.map(control => control.getBoundingClientRect().width));
      expect(widths.length, selector).toBeGreaterThanOrEqual(2);
      expect(Math.max(...widths) - Math.min(...widths), selector).toBeLessThanOrEqual(1);
    }
    const teamRow = teams.locator(".project-team-draft-row");
    const [teamSelect, remove] = await Promise.all([
      teamRow.getByRole("combobox").first().boundingBox(), teamRow.getByRole("button").boundingBox(),
    ]);
    expect(Math.abs(teamSelect!.y + teamSelect!.height / 2 - remove!.y - remove!.height / 2)).toBeLessThanOrEqual(1);
    await inspectUI(dialog, { dialog: "scrolling" });
    await teams.scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "consistency-project-workspace", "客户项目团队与权限", "viewport");
  });

  test("project model access keeps unavailable rules until explicitly removed", async ({ api, page }, info) => {
    installConsistencyReads(api, "projects");
    const team = { id: "fixture-primary", name: "Fixture Team", status: "active" };
    const previous = ["retired-model", "paused-model", model.name];
    const next = { ...model, id: "fixture-new", name: "fixture-new" };
    const models = [model, next, { ...model, id: "fixture-paused", name: "paused-model", status: "disabled" }];
    const current = {
      ...project, team_id: team.id, model_access_mode: "restricted", allowed_models: previous,
      teams: [{ project_id: project.id, team_id: team.id, role: "maintainer", is_primary: true }],
    };
    const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, projects: [current], models });
    api.replaceResponse("GET", "/api/admin/resources/teams", { data: [team] });
    api.replaceResponse("GET", "/api/admin/models", { data: models });
    api.define("PATCH", `/api/admin/projects/${project.id}`, ({ body }) => {
      expect(body).toMatchObject({ model_access_mode: "restricted", allowed_models: ["paused-model", model.name, next.name], excluded_models: [] });
      const saved = { ...current, ...body as typeof current };
      api.replaceResponse("GET", "/api/admin/overview", { ...overview, projects: [saved], models });
      return { json: saved };
    });
    await page.goto("/projects/");
    await page.getByRole("button", { name: "查看与配置", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: project.name });
    await dialog.getByRole("button", { name: "编辑客户项目", exact: true }).click();
    const warning = dialog.getByRole("alert").filter({ hasText: "以下已选模型当前不可选" });
    await expect(warning).toContainText("retired-model · 未在目录中找到");
    await expect(warning).toContainText("paused-model · 已停用");
    await dialog.getByRole("searchbox", { name: "按模型名称搜索" }).fill(next.name);
    await dialog.getByRole("checkbox", { name: next.name }).check();
    await expect(dialog.getByText("已选 4 个模型", { exact: true })).toBeVisible();
    await inspectUI(dialog, { dialog: "scrolling" });
    await dialog.locator(".project-model-access").scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "project-retained-models", "客户项目：保留历史模型并添加新模型", "viewport");
    await warning.getByRole("button", { name: "移除模型 retired-model" }).click();
    await expect(warning).not.toContainText("retired-model");
    await expect(warning).toContainText("paused-model");
    await dialog.getByRole("button", { name: "保存更改", exact: true }).click();
    await expect(page.getByText("项目设置已保存", { exact: true })).toBeVisible();
    await expect(dialog.getByText(`paused-model, ${model.name}, ${next.name}`, { exact: true })).toBeVisible();
    expect(api.calls.filter(call => call.method !== "GET")).toHaveLength(1);
  });

  test("new project has clean defaults and a fixed footer while the form scrolls", async ({ api, page }, info) => {
    installConsistencyReads(api, "projects");
    await page.setViewportSize({ width: 960, height: 560 });
    await page.goto("/projects/");
    await page.getByRole("button", { name: /^新建(?:客户)?项目并配置(?:客户)?团队$/ }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("textbox", { name: "项目名称", exact: true })).toHaveAttribute("placeholder", "请输入项目名称");
    await expect(dialog.getByRole("combobox", { name: "负责人", exact: true })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "团队角色", exact: true })).toHaveValue("maintainer");
    await expect(dialog.locator('option[value="team_leader"]')).toHaveCount(0);
    await expect(dialog.locator(".project-team-draft-row")).toHaveCount(0);
    await expect(dialog.getByText(/0 个团队/)).toBeVisible();
    await expect(dialog.getByText(/项目成员|项目额度/)).toHaveCount(0);
    const footer = dialog.locator('[data-ui="modal-footer"]');
    await expect(footer.getByRole("button", { name: "创建项目", exact: true })).toBeVisible();
    const before = await footer.boundingBox();
    await dialog.locator(".project-workspace-body").evaluate(body => { body.scrollTop = body.scrollHeight; });
    await expect.poll(() => dialog.locator(".project-workspace-body").evaluate(body => body.scrollTop)).toBeGreaterThan(0);
    expect(await footer.boundingBox()).toEqual(before);
    await inspectUI(dialog, { dialog: "scrolling" });
    await capture(page, info, dialog, "new-project-footer", "创建项目表单独立滚动，底栏固定", "viewport");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`flat project team details keep text, badges and rows separated in ${theme} theme`, async ({ api, context, page }, info) => {
      installConsistencyReads(api, "projects");
      const teams = [
        { id: "fixture-primary", name: "Fixture Operations Team", status: "active" },
        { id: "fixture-additional", name: "Fixture Research Team", status: "active" },
      ];
      api.replaceResponse("GET", "/api/admin/resources/teams", { data: teams });
      const summary = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
      api.replaceResponse("GET", "/api/admin/overview", {
        ...summary,
        projects: [{
          ...project, team_id: teams[0].id,
          teams: teams.map((team, index) => ({
            project_id: project.id, team_id: team.id, role: index === 0 ? "maintainer" : "viewer", is_primary: index === 0,
          })),
        }],
      });
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      await page.goto("/projects/");
      await page.getByRole("button", { name: "查看与配置", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: project.name });
      const overview = dialog.locator(".project-teams-overview");
      await expect(overview.getByText(teams[1].name, { exact: true })).toBeVisible();
      const primary = overview.locator(".project-primary-team-card");
      const title = primary.locator(".project-team-card-title");
      const additional = overview.locator(".project-additional-teams");
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 950 });
        await page.evaluate(() => document.fonts.ready);
        await expectDialogSpacing(dialog, width === 1440 ? 24 : 16);
        await expect(primary).toHaveCSS("padding", "0px");
        const geometry = await overview.evaluate(root => {
          const rect = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
          const heading = rect(".project-team-card-title > div");
          const label = rect(".project-team-card-title strong");
          const badge = rect(".project-team-card-title .project-team-kind");
          const description = rect(".project-team-card-title p");
          const primaryRow = rect(".project-primary-team-card .project-team-access-row");
          const additionalTitle = rect(".project-additional-teams-head strong");
          const additionalDescription = rect(".project-additional-teams-head > div > span");
          return {
            badge: Math.max(badge.left - label.right, badge.top - label.bottom),
            description: description.top - heading.bottom,
            primaryRow: primaryRow.top - description.bottom,
            additionalDescription: additionalDescription.top - additionalTitle.bottom,
            additionalRow: rect(".project-additional-teams .project-team-access-row").top - rect(".project-additional-teams-head").bottom,
          };
        });
        expect(geometry.badge).toBeGreaterThanOrEqual(9);
        expect(geometry.description).toBeGreaterThanOrEqual(5);
        expect(geometry.primaryRow).toBeGreaterThanOrEqual(11);
        expect(geometry.additionalDescription).toBeGreaterThanOrEqual(3);
        expect(geometry.additionalRow).toBeGreaterThanOrEqual(11);
        await inspectUI(dialog, { dialog: "scrolling" });
        await title.scrollIntoViewIfNeeded();
        await additional.scrollIntoViewIfNeeded();
        await capture(page, info, dialog, `project-team-details-${theme}-${width}`, "客户团队与权限详情", "viewport");
      }
    });
  }

  test("user model access uses consistent selects and search fields", async ({ api, page }, info) => {
    api.respond("GET", "/api/admin/users", { data: [user] });
    api.respond("GET", "/api/admin/resources/user-model-access", { data: [] });
    await page.goto("/user-model-access/");
    await page.getByRole("button", { name: "新增用户模型权限", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "用户模型权限", exact: true });
    await expect(dialog.getByRole("combobox")).toHaveCount(3);
    await expectFormFields(dialog);
    await dialog.getByRole("combobox", { name: /^范围模式/ }).selectOption("restricted");
    await expect(dialog.getByRole("searchbox")).toBeVisible();
    await expectFormFields(dialog);
    await inspectUI(dialog, { dialog: "contained" });
    await capture(page, info, dialog, "consistency-user-model-access", "用户模型权限字段", "viewport");
  });

  test("administrator model directory loads if the extension manifest is unavailable", async ({ api, page }) => {
    installConsistencyReads(api, "models", () => ({ status: 404, json: { error: { code: "not_found" } } }));
    await page.goto("/models/");
    await expect(page.getByRole("button", { name: `查看模型详情：${model.name}`, exact: true })).toBeVisible();
    await expect(page.locator(".status-stack").getByRole("alert")).toHaveCount(0);
  });

  test("detects a visible nested scroll container", async ({ page }) => {
    await page.setContent(`<section role="dialog"><div class="outer" style="height:100px;overflow-y:auto">
      <div class="inner" style="height:200px;overflow-y:scroll"><p style="height:400px">Long content</p></div>
    </div></section>`);
    expect(await inspectDialogScroll(page)).toEqual(["section: div.inner scrolls inside div.outer"]);
  });

  test("detects a tall field beside a single-line input in a dialog grid", async ({ page }) => {
    await page.setContent(`<div role="dialog"><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <label>Name <input data-ui="input" style="display:block;height:32px;box-sizing:border-box"></label>
      <div><label>Description <textarea data-ui="textarea" style="display:block;height:76px;box-sizing:border-box"></textarea></label></div>
    </div></div>`);
    const dialog = page.getByRole("dialog");
    expect(await inspectFormRows(dialog)).toEqual(["Name / Description: 44.00px height difference"]);
    await page.addStyleTag({ content: await readFile("components/ui/controls.css", "utf8") });
    expect(await inspectFormRows(dialog)).toEqual([]);
  });

  test("detects a second focus frame and disappearing hovered buttons", async ({ page }) => {
    await page.setContent(renderUIPrimitives("light"));
    await page.addStyleTag({ content: `
      [data-ui="input-shell"] input:focus { border: 1px solid; outline: 1px solid; }
      [data-variant="primary"]:hover { background: white; color: white; }
      [data-variant="ghost"]:hover { background: transparent; color: transparent; }
    ` });
    const main = page.locator("main");
    expect(await inspectFocus(main)).toEqual(expect.arrayContaining([expect.stringContaining("second frame")]));
    expect(await inspectHover(main)).toEqual(expect.arrayContaining([
      expect.stringContaining('primary button "Add model" hover: contrast 1.00:1'),
      expect.stringContaining('ghost button "Help" hover: contrast 1.00:1'),
    ]));
  });

  test("detects tinted fields, pill buttons, and broken form hierarchy", async ({ page }) => {
    await page.setContent(`<form>
      <h3>Connection settings</h3>
      <label class="field"><span>Endpoint</span><input placeholder="Hostname"></label>
      <small>Use a host name</small>
      <button data-ui="button">Save</button>
    </form>`);
    await page.addStyleTag({ content: `
      :root {
        --surface: white; --ink: black; --placeholder: gray;
        --text-xs: 12px; --text-sm: 13px; --text-md: 14px;
        --radius-pill: 999px; --control-h-md: 32px;
      }
      input { background: lightgray; height: 40px; }
      input::placeholder, small { color: black; }
      button { border-radius: 999px; font-size: 11px; }
      h3 { font-size: 12px; } label, small { font-size: 14px; }
    ` });
    const violations = await inspectControlStyles(page.locator("form"));
    expect(violations).toEqual(expect.arrayContaining([
      expect.stringContaining("input surface"), expect.stringContaining("field height"),
      expect.stringContaining("placeholder must use"), expect.stringContaining("button style: radius 999px"),
      expect.stringContaining("section title"), expect.stringContaining("field label"), expect.stringContaining("field help"),
    ]));
  });

  test("model creation has a single scroll body on both steps", async ({ api, page }, info) => {
    installConsistencyReads(api, "models");
    const templates = Array.from({ length: 24 }, (_, index) => ({
      ...model, id: `template-${index}`, name: `Consistency Template ${index}`, metadata: { source: "tokenhub-standard-catalog" },
    }));
    api.replaceResponse("GET", "/api/admin/models", { data: [model, ...templates] });
    await page.setViewportSize({ width: 1093, height: 480 });
    await page.goto("/models/");
    await page.getByRole("button", { name: "新建对外模型", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "新建对外模型" });
    await expect(dialog.locator(".model-create-template-list > button")).toHaveCount(24);
    const option = dialog.getByRole("button", { name: /Consistency Template 0\b/ });
    await expect(option).toHaveAttribute("aria-pressed", "false");
    await expect(option).toHaveCSS("display", "grid");
    await expectTokenCss(option, "padding-inline-start", "--space-3");
    const [optionBox, listBox] = await Promise.all([option.boundingBox(), option.locator("..").boundingBox()]);
    expect(optionBox!.width).toBeGreaterThan(listBox!.width - 16);
    expect(optionBox!.height).toBeGreaterThanOrEqual(44);
    await inspectUI(dialog, { dialog: "scrolling" });
    await capture(page, info, dialog, "consistency-model-catalog-dialog", "模型目录选择", "viewport");
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "下一步：选择 Provider 模型", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "配置 Provider 映射与对外价格" })).toBeVisible();
    const stepLabel = dialog.getByText("选择 Provider 模型并定价", { exact: true });
    expect(await stepLabel.evaluate(element => element.scrollWidth - element.clientWidth),
      "Wizard step labels must fit without truncation").toBeLessThanOrEqual(1);
    const advanced = dialog.getByRole("button", { name: "高级模型设置", exact: true });
    if (await advanced.getAttribute("aria-expanded") === "true") await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await inspectUI(dialog, { dialog: "scrolling" });
    await capture(page, info, dialog, "consistency-model-config-dialog", "模型线路与定价", "viewport");
    await advanced.click();
    await expect(advanced).toHaveAttribute("aria-expanded", "true");
    const advancedFields = dialog.locator("#model-create-advanced-fields");
    await expect(advancedFields).toBeVisible();
    const pricing = advancedFields.locator(".model-create-field").filter({ has: page.locator('textarea[data-ui="textarea"]') });
    await expect(pricing).toHaveCSS("grid-column", "1 / -1");
    await inspectUI(dialog, { dialog: "scrolling" });
    await advanced.scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "consistency-model-advanced-fields", "模型高级设置", "viewport");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`API Key wizard model checklist scrolls with its body in ${theme}`, async ({ api, page, context }, info) => {
      test.setTimeout(60_000);
      installConsistencyReads(api, "api-keys");
      const models = Array.from({ length: 24 }, (_, index) => ({
        ...model, id: `wizard-model-${index}`, name: `Consistency Key Model ${index}`,
      }));
      api.replaceResponse("GET", "/api/admin/models", { data: models });
      const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
      api.replaceResponse("GET", "/api/admin/overview", { ...overview, models });
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      await page.goto("/api-keys/");
      for (const width of [1093, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 674 : 495 });
        await page.getByRole("button", { name: "发放 Key", exact: true }).first().click();
        const dialog = page.getByRole("dialog", { name: "创建内部调用 Key" });
        await dialog.getByRole("button", { name: /UI Review Project/ }).click();
        await dialog.getByRole("combobox").selectOption(user.id);
        await expect(dialog.getByRole("combobox")).toHaveCSS("height", "32px");
        await expectDialogSpacing(dialog, width === 390 ? 16 : 24);
        await expect(dialog.locator(".wizard-panel")).toHaveCSS("padding-block", "16px 0px");
        await expect(dialog.locator(".wizard-panel-head")).toHaveCSS("row-gap", "8px");
        await expect(dialog.locator('[data-ui="modal-footer"]')).toBeVisible();
        await expect(dialog.locator('[aria-current="step"]')).toHaveCSS("height", "32px");
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        await dialog.getByLabel(/^Key 名称\*?$/).fill("Consistency Wizard Key");
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        await dialog.getByRole("button", { name: /指定模型白名单/ }).click();
        await expect(dialog.getByRole("checkbox")).toHaveCount(24);
        await inspectUI(dialog, { dialog: "scrolling" });
        await dialog.getByRole("checkbox", { name: /Consistency Key Model 23/ }).check();
        await expect(dialog.getByRole("button", { name: "下一步", exact: true })).toBeEnabled();
        await capture(page, info, dialog, `consistency-key-wizard-dialog-${theme}-${width}`, "API Key 模型白名单", "viewport");
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        await expect(dialog.getByRole("heading", { name: "设置安全护栏" })).toBeVisible();
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        await expect(dialog.getByRole("heading", { name: "确认后生成 Key" })).toBeVisible();
        await expect(dialog.locator(".wizard-review-item").first()).toHaveCSS("grid-template-columns", /^\d+(?:\.\d+)?px \d+(?:\.\d+)?px$/);
        await inspectUI(dialog, { dialog: "scrolling" });
        await capture(page, info, dialog, `consistency-key-wizard-review-${theme}-${width}`, "API Key 发放确认", "viewport");
        await dialog.getByRole("button", { name: "关闭", exact: true }).click();
      }
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`identity provider wizard and edit sections stay flat in ${theme}`, async ({ api, context, page }, info) => {
      test.setTimeout(60_000);
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      api.respond("GET", "/api/admin/resources/identity-providers", { data: [{
        id: "fixture-identity", name: "Fixture Identity Provider", status: "active",
        fields: { provider_type: "oidc", provider_template: "google", client_id: "fixture-client" },
      }] });
      await page.goto("/identity-providers/");
      const content = page.locator(".content-panel");
      await expect(content.getByText("Fixture Identity Provider", { exact: true }).first()).toBeVisible();
      expect(await inspectTableFrames(content)).toEqual([]);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await content.getByRole("button", { name: "新增身份源", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "身份源", exact: true });
        await dialog.getByRole("button", { name: /^Google/ }).click();
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        const name = dialog.getByLabel(/^名称\*?$/);
        const protocol = dialog.getByRole("combobox", { name: "协议", exact: true });
        await name.fill("Fixture SSO");
        await dialog.getByLabel(/^Client ID\*?$/).fill("fixture-client");
        const [nameBox, protocolBox] = await Promise.all([name.boundingBox(), protocol.boundingBox()]);
        if (width === 1440) expect(Math.abs(nameBox!.y - protocolBox!.y)).toBeLessThanOrEqual(1);
        else expect(protocolBox!.y).toBeGreaterThan(nameBox!.y + nameBox!.height);
        await expectDialogSpacing(dialog, width === 1440 ? 24 : 16);
        await inspectUI(dialog, { dialog: "contained" });
        await capture(page, info, dialog, `identity-connection-${theme}-${width}`, "身份源连接配置", "viewport");
        await dialog.getByRole("button", { name: "下一步", exact: true }).click();
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: /^高级设置/ }).last().click();
        await expect(dialog.getByRole("textbox", { name: "Token 端点", exact: true })).toBeVisible();
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "取消", exact: true }).click();

        await content.getByRole("button", { name: "编辑", exact: true }).click();
        const advanced = dialog.locator(".identity-provider-advanced");
        if (await advanced.getAttribute("open") === null) await advanced.locator("summary").click();
        await expect(advanced).toHaveAttribute("open", "");
        await inspectUI(dialog, { dialog: "scrolling" });
        await advanced.locator("summary").scrollIntoViewIfNeeded();
        await capture(page, info, dialog, `identity-edit-${theme}-${width}`, "身份源编辑与高级配置", "viewport");
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
      }
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`provider onboarding and editing expose advanced settings, headers, and model import in ${theme}`, async ({ api, context, page }, info) => {
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      installConsistencyReads(api, "providers");
      const catalog = {
        id: "consistency-catalog", name: "Consistency Catalog", display_name: "Consistency Catalog",
        type: "openai_compatible", base_url: "https://provider.example.test/v1", categories: ["openai"], models_count: 24, source: "fixture",
      };
      const models = Array.from({ length: 24 }, (_, index) => ({
        id: `import-model-${index}`, name: `Consistency Import Model ${index}`, category: "openai", type: "chat",
      }));
      const provider = { ...consistencyProvider, type: catalog.type, base_url: catalog.base_url, options: { catalog_id: catalog.id } };
      api.replaceResponse("GET", "/api/admin/providers", { data: [provider] });
      api.replaceResponse("GET", "/api/admin/provider-catalog", { data: [catalog] });
      api.replaceResponse("GET", "/api/admin/provider-adapters", { data: [{ type: "openai_compatible", capabilities: ["chat"],
        provider_policy: { api_key_required: true, default_catalog_provider_type: true, supports_custom_headers: true } }] });
      api.respond("GET", "/api/admin/provider-catalog/" + catalog.id, { data: { ...catalog, models } });
      await page.setViewportSize({ width: 390, height: 600 });
      await page.goto("/providers/");
      await page.getByRole("button", { name: "添加供应商", exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByPlaceholder("搜索供应商名称或地址")).toBeVisible();
      await expectDialogSpacing(dialog, 16);
      await inspectUI(dialog, { dialog: "contained" });
      await dialog.getByRole("button", { name: /Consistency Catalog/ }).click();
      await expect(dialog.getByRole("switch")).toHaveCount(24);
      await expectSecondaryButton(dialog.getByRole("button", { name: "更换供应商", exact: true }));
      await expectSecondaryButton(dialog.getByRole("button", { name: "测试连接", exact: true }));
      await expectFormFields(dialog);
      await inspectUI(dialog, { dialog: "scrolling" });
      await dialog.getByRole("switch", { name: "引入 Consistency Import Model 23" }).click();
      await expect(dialog.getByRole("switch", { name: "移除 Consistency Import Model 23" })).toHaveAttribute("aria-checked", "true");
      await capture(page, info, dialog, `consistency-provider-import-dialog-${theme}`, "供应商配置与模型引入", "viewport");
      await dialog.locator("summary", { hasText: "高级连接设置" }).click();
      await expect(dialog.getByLabel("Provider ID", { exact: true })).toBeVisible();
      await editCustomHeader(dialog, "onboarding");
      await expectSecondaryButton(dialog.getByRole("button", { name: "新增请求头", exact: true }));
      await expectFormFields(dialog);
      await inspectUI(dialog, { dialog: "scrolling" });
      await dialog.getByLabel("请求头名称", { exact: true }).scrollIntoViewIfNeeded();
      await capture(page, info, dialog, `consistency-provider-onboarding-advanced-${theme}`, "添加供应商的高级配置与请求头", "viewport");
      await dialog.getByRole("button", { name: "取消", exact: true }).click();

      await page.setViewportSize({ width: 1440, height: 850 });
      const edit = page.locator('button[data-action-id="edit"]');
      if (!(await edit.isVisible())) await page.getByLabel(`更多操作：${provider.name}`, { exact: true }).click();
      await edit.click();
      await expect(dialog.getByRole("combobox", { name: "Provider 编辑区" })).toHaveValue("connect");
      await expectDialogSpacing(dialog, 24);
      await expect(dialog.locator(".provider-edit-section").first()).toHaveCSS("padding", "16px 0px 0px");
      await editCustomHeader(dialog, "edit");
      await inspectUI(dialog, { dialog: "contained" });
      await capture(page, info, dialog, `consistency-provider-edit-headers-${theme}`, "编辑供应商的自定义请求头", "viewport");
      await dialog.getByRole("combobox", { name: "Provider 编辑区" }).selectOption("advanced");
      await expect(dialog.getByLabel("Provider ID", { exact: true })).toBeVisible();
      await inspectUI(dialog, { dialog: "contained" });
      await capture(page, info, dialog, `consistency-provider-edit-advanced-${theme}`, "编辑供应商的高级配置", "viewport");
      await dialog.getByRole("combobox", { name: "Provider 编辑区" }).selectOption("models");
      await expect(dialog.getByPlaceholder("搜索模型、能力、参数")).toBeVisible();
      await expect(dialog.getByRole("checkbox", { name: /Consistency Import Model 23/ })).toBeVisible();
      await inspectUI(dialog, { dialog: "scrolling" });
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`account and role lists use the same layout in ${theme}`, async ({ api, context, page }) => {
      installConsistencyReads(api, ["users", "role-configs"]);
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      const layouts = [];
      for (const [view, record] of [["users", user.name], ["role-configs", "Consistency Role"]] as const) {
        await page.goto(`/${view}/`);
        const list = page.locator(".content-panel .list-card");
        const toolbar = list.locator('[data-ui="filter-bar"]');
        const table = list.getByRole("table");
        const row = table.getByRole("row").filter({ hasText: record });
        await expect(row).toBeVisible();
        await expectSharedTable(table);
        const header = table.getByRole("columnheader").first();
        const cell = row.getByRole("cell").first();
        await Promise.all([
          expectTokenCss(list, "border-radius", "--radius-lg"),
          expectTokenCss(toolbar, "padding-inline-start", "--space-4"),
          expectTokenCss(toolbar, "gap", "--space-2"),
          expectTokenCss(header, "background-color", "--surface-2"),
          expectTokenCss(header, "font-size", "--text-xs"),
          expectTokenCss(cell, "padding-inline-start", "--space-3"),
          expectTokenCss(row.getByRole("button", { name: "编辑", exact: true }), "height", "--control-h-sm"),
        ]);
        const layout = [];
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 844 });
          await settleShellForViewport(page, width);
          const [card, filters, body] = await Promise.all([list, toolbar, table].map(node => node.boundingBox()));
          expect(card).not.toBeNull();
          expect(filters).not.toBeNull();
          expect(body).not.toBeNull();
          layout.push({
            left: card!.x, top: card!.y, width: card!.width,
            toolbarLeft: filters!.x, toolbarTop: filters!.y, toolbarHeight: filters!.height,
            tableLeft: body!.x, tableTop: body!.y,
          });
        }
        layouts.push(layout);
      }
      for (const [index, accountList] of layouts[0].entries()) {
        for (const key of Object.keys(accountList) as (keyof typeof accountList)[]) {
          expect.soft(layouts[1][index][key], `${index === 0 ? "Desktop" : "Mobile"} role list ${key}`).toBeCloseTo(accountList[key], 0);
        }
      }
    });
  }

  for (const view of ["users", "role-configs"] as const) {
    test(`edit dialog geometry: ${view}`, async ({ api, page }, info) => {
      installConsistencyReads(api, view);
      await page.setViewportSize({ width: 390, height: 500 });
      await page.goto(`/${view}/`);
      await page.getByRole("row").filter({ hasText: view === "users" ? user.name : "Consistency Role" })
        .getByRole("button", { name: "编辑", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expectDialogSpacing(dialog, 16);
      if (view === "role-configs") {
        await expectMatchingTextInputs(dialog, [/^(名称|角色名称.*)$/, /^(说明|备注.*)$/], false);
        await page.setViewportSize({ width: 1440, height: 900 });
        await expectDialogSpacing(dialog, 24);
        await expectMatchingTextInputs(dialog, [/^(名称|角色名称.*)$/, /^(说明|备注.*)$/], true);
      }
      await inspectUI(dialog, { dialog: view === "users" ? "scrolling" : "contained" });
      await capture(page, info, dialog, `consistency-edit-dialog-${view}`, "编辑表单与底部操作", "viewport");
    });
  }

  test("platform account onboarding separates its steps from the form", async ({ api, page, context }, info) => {
    installConsistencyReads(api, "users");
    await context.addInitScript(() => localStorage.setItem("tokenhub.theme", "dark"));
    await page.goto("/users/");
    await page.getByRole("button", { name: "开通客户", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "开通客户", exact: true });
    const form = dialog.locator(".platform-account-form-section");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 840 });
      await expectDialogSpacing(dialog, width === 1440 ? 24 : 16);
      await expect(form).toHaveCSS("padding-block", "16px 0px");
      await expect(form).toHaveCSS("row-gap", "12px");
      const steps = await dialog.getByRole("list", { name: "开通步骤" }).boundingBox();
      const fields = await form.boundingBox();
      expect(fields!.y - steps!.y - steps!.height).toBeGreaterThanOrEqual(15);
      await inspectUI(dialog, { dialog: "contained" });
      await capture(page, info, dialog, `platform-account-onboarding-dark-${width}`, "平台账号开通客户", "viewport");
    }
  });

  for (const [value, placeholder] of [
    ["access", "搜索名称、ID、状态"],
    ["content", "搜索策略名称或说明"],
  ] as const) {
    test(`security policy filters use the shared gap in ${value}`, async ({ api, page }) => {
      api.respond("GET", "/api/admin/resources/security-policies", { data: [] });
      api.respond("GET", "/api/admin/guardrail-policies", { data: [] });
      await page.goto("/security-policies/");
      const mode = page.getByRole("combobox", { name: "安全策略分类", exact: true });
      await mode.selectOption(value);
      const search = page.getByPlaceholder(placeholder);
      const toolbar = page.locator('[data-ui="filter-bar"]').filter({ has: mode });
      await expect(search).toBeVisible();

      for (const width of [1440, 1093, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expectFilterRow(mode, search);
        await expectCompactFilterGaps(toolbar, 2);
      }
    });
  }

  test("security editor and test panel share one scroll body", async ({ api, page }, info) => {
    api.respond("GET", "/api/admin/resources/security-policies", { data: [] });
    api.respond("GET", "/api/admin/guardrail-policies", { data: [{
      id: "consistency-policy", name: "Consistency Policy", status: "active",
      detection_items: [], bindings: [{ scope_type: "all_projects" }],
    }] });
    api.define("POST", "/api/admin/guardrail-policies/test", ({ body }) => {
      expect(body).toMatchObject({ text: "Synthetic policy test text", policy: {
        name: "Consistency Policy", detection_items: [expect.objectContaining({ detector_type: "sensitive_data" })],
      } });
      return { json: { action: "allow", findings: [], short_circuited: false, detection_degraded: false, duration_ms: 2 } };
    });
    await page.setViewportSize({ width: 1093, height: 490 });
    await page.goto("/security-policies/");
    await page.getByRole("combobox", { name: "安全策略分类", exact: true }).selectOption("content");
    await page.getByRole("button", { name: "新增策略", exact: true }).first().click();
    const newPolicy = page.getByRole("dialog", { name: "新增策略", exact: true });
    await inspectUI(newPolicy, { dialog: "contained" });
    await newPolicy.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("button", { name: "编辑策略", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Consistency Policy" });
    await inspectUI(dialog, { dialog: "contained" });
    await dialog.getByRole("button", { name: "添加检测项" }).click();
    await dialog.getByRole("radiogroup").getByRole("radio", { name: /^指定/ }).click();
    await dialog.getByRole("checkbox", { name: /UI Review Project/ }).check();
    await dialog.getByRole("button", { name: "测试当前配置" }).click();
    await expect(dialog.getByRole("heading", { name: "测试当前配置" })).toBeVisible();
    const text = dialog.getByPlaceholder("输入一段待检查的请求内容");
    await text.fill("Synthetic policy test text");
    await inspectUI(dialog, { dialog: "scrolling" });
    const panel = dialog.getByRole("complementary", { name: "测试当前配置" });
    const runTest = panel.getByRole("button", { name: "运行测试" });
    const [textareaWidth, actionWidth] = await Promise.all([text, runTest].map(control =>
      control.evaluate(element => element.getBoundingClientRect().width)));
    expect(Math.abs(textareaWidth - actionWidth), "The test textarea must fill the panel").toBeLessThanOrEqual(1);
    await runTest.click();
    await expect(panel.getByText("未命中检测项")).toBeVisible();
    await inspectUI(panel);
    await dialog.getByRole("heading", { name: "测试当前配置" }).scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "consistency-security-dialog", "安全策略与测试面板", "viewport");
    await panel.getByText("未命中检测项").scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "consistency-security-result", "安全策略测试结果", "viewport");
  });

  test("system settings reveal the configured proxy form", async ({ api, page }, info) => {
    installConsistencyReads(api, "settings");
    await page.goto("/settings/");
    await page.getByRole("button", { name: "编辑配置", exact: true }).last().click();
    const dialog = page.getByRole("dialog", { name: "系统设置", exact: true });
    const mode = dialog.getByRole("combobox", { name: /^Provider 出口模式/ });
    await expect(mode).toBeVisible();
    await inspectUI(dialog, { dialog: "contained" });
    await mode.selectOption("configured_proxy");
    const proxy = dialog.getByRole("textbox", { name: "代理 Host", exact: true });
    await proxy.fill("proxy.example.test");
    await inspectUI(dialog, { dialog: "contained" });
    await proxy.scrollIntoViewIfNeeded();
    await capture(page, info, dialog, "consistency-settings-proxy", "系统设置的代理配置", "viewport");
  });

  test("playground inspects advanced model parameters and a filled composer", async ({ api, page }, info) => {
    installConsistencyReads(api, "playground");
    await page.goto("/playground/");
    const playground = page.locator(".playground-shell");
    await expect(playground.locator(".playground-model-select select")).toHaveValue(model.name);
    const advanced = playground.locator("summary", { hasText: "高级参数" });
    await expect(advanced.locator("..")).toHaveAttribute("open", "");
    await advanced.click();
    await expect(advanced.locator("..")).not.toHaveAttribute("open", "");
    await inspectUI(playground);
    await advanced.click();
    await playground.getByRole("spinbutton", { name: "top_p", exact: true }).fill("0.8");
    await playground.getByRole("textbox", { name: /^系统提示/ }).fill("Respond briefly.");
    const message = playground.getByRole("textbox", { name: "消息", exact: true });
    await message.fill("Synthetic playground prompt");
    await expectFormFields(playground.locator(".playground-message-field"));
    await expect(playground.locator(".playground-send-button")).toBeEnabled();
    await inspectUI(playground);
    await capture(page, info, playground, "consistency-playground-parameters", "演练场高级参数与消息输入", "viewport");
    await playground.getByRole("button", { name: "查看代码", exact: true }).click();
    await expect(playground.getByRole("combobox", { name: "API 调用语言" })).toHaveValue("python");
    await inspectUI(playground);
  });

  test("model statement dialog contains the scroll and restores the trigger", async ({ api, page }, info) => {
    installConsistencyReads(api, "models");
    const projects = Array.from({ length: 24 }, (_, index) => ({ ...project, id: `statement-project-${index}`, name: `Consistency Statement Project ${index}` }));
    api.replaceResponse("GET", "/api/admin/projects", { data: projects });
    const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, projects, providers: [consistencyProvider] });
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.goto("/models/");
    await page.getByRole("combobox", { name: "展示方式" }).selectOption("table");
    const more = page.getByRole("button", { name: `更多操作：${model.name}`, exact: true });
    await more.click();
    await page.getByRole("button", { name: "下游费用对账单", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "费用对账单" });
    const search = dialog.getByRole("combobox", { name: /^搜索(?:客户)?项目$/ });
    await page.setViewportSize({ width: 390, height: 560 });
    await inspectUI(dialog, { dialog: "scrolling" });
    await search.fill("Project 23");
    await dialog.getByRole("option", { name: /Consistency Statement Project 23/ }).click();
    await search.press("Escape");
    await expect(dialog.getByText("已选 1 项")).toBeVisible();
    await capture(page, info, dialog, "consistency-statement-dialog", "对账单筛选与底部操作", "viewport");
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(more).toBeFocused();
  });

  test.describe("team tables", () => {
    test.use({ sessionUser: consistencyLeader });
    test("customer team group creation and editing keep names and descriptions level", async ({ api, page }, info) => {
      installTeamTableReads(api, "teams");
      await page.goto("/teams/");
      const table = page.locator(".team-groups-view");
      const triggers = [
        table.getByRole("button", { name: /新增.*分组/ }),
        table.getByRole("row").filter({ has: page.getByRole("cell", { name: "Consistency Team 1", exact: true }) })
          .getByRole("button", { name: "编辑", exact: true }),
      ];
      for (const [index, trigger] of triggers.entries()) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await trigger.click();
        const dialog = page.getByRole("dialog");
        await expectMatchingTextInputs(dialog, [/分组名称/, /备注/], true);
        await inspectUI(dialog, { dialog: "contained" });
        await capture(page, info, dialog, `consistency-team-group-${index === 0 ? "create" : "edit"}`, "客户团队分组名称与备注");
        await page.setViewportSize({ width: 390, height: 600 });
        await expectMatchingTextInputs(dialog, [/分组名称/, /备注/], false);
        await inspectUI(dialog, { dialog: "contained" });
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
      }
    });

    for (const view of ["users", "teams"] as const) {
      test(`standard filters and pagination: ${view}`, async ({ api, page }, info) => {
        installTeamTableReads(api, view);
        await page.goto(`/${view}/`);
        const scope = view === "users" ? ".team-accounts-view" : ".team-groups-view";
        const table = page.locator(scope);
        const filters = table.locator('[data-ui="filter-bar"]');
        await expect(filters.getByRole("searchbox")).toHaveAttribute("data-ui", "input");
        const pagination = table.locator(paginationSelector);
        await expect(pagination).toContainText("共 11 条数据");
        await pagination.getByRole("button", { name: "2", exact: true }).click();
        await expect(pagination.getByRole("button", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");
        await expect(table.getByRole("cell", { name: `Consistency ${view === "users" ? "Member" : "Team"} 11`, exact: true })).toBeVisible();
        await pagination.getByRole("combobox", { name: "每页条数" }).selectOption("20");
        await expect(pagination.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
        await expectStandardControls(table);
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 1000 });
          await inspectUI(table, { singleRow: true });
          expect(await inspectTableFrames(table)).toEqual([]);
          await capture(page, info, table, `consistency-team-${view}-${width}`, "团队列表标准筛选与分页", "viewport");
        }
      });
    }
  });

  test.describe("personal keys", () => {
    test.use({ sessionUser: { ...user, role: "user" } });
    test("standard actions and pagination: personal API keys", async ({ api, page }, info) => {
      installPersonalKeyReads(api);
      await page.goto("/api-keys/");
      const table = page.locator(".personal-api-keys-view");
      await expect(table.locator('[data-ui="action-bar"] > button', { hasText: "新建 API Key" })).toBeVisible();
      const pagination = table.locator(paginationSelector);
      await expect(pagination).toContainText("共 11 条数据");
      await pagination.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(table.getByRole("cell", { name: "Personal Key 11", exact: true })).toBeVisible();
      await expectStandardControls(table);
      await inspectUI(table, { singleRow: true });
      expect(await inspectTableFrames(table)).toEqual([]);
      await capture(page, info, table, "consistency-personal-keys", "个人 API Key 操作与分页", "viewport");
    });
  });

  for (const theme of ["light", "dark"] as const) {
    test(`billing workspace tabs fit desktop and mobile in ${theme} theme`, async ({ api, context, page }, info) => {
      test.setTimeout(60_000);
      installConsistencyReads(api, ["billing", "recharge-settings"]);
      installBillingReconciliationReads(api);
      api.define("POST", "/api/admin/billing/statements", ({ body }) => {
        return { json: statementResponse(readStatementQuery(body), "complete") };
      });
      api.respond("GET", "/api/admin/payment-orders", { data: [
        { order_no: "consistency-order", channel: "alipay", amount_fen: 1000, status: "succeeded" },
      ] });
      api.define("GET", "/api/admin/payment-wallet/usage", () => ({ json: { data: [
        { request_id: "consistency-request", model: model.name, reserved_micros: 2000000 },
      ] } }), query => expect(Object.fromEntries(query)).toEqual({ status: "pending_review" }));
      await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
      await page.goto("/billing/");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("heading", { name: "成本账单", exact: true })).toHaveCount(1);
      const workspace = page.locator(".billing-workspace");
      for (const [name, id] of [
        ["费用对账单", "statements"], ["支付与钱包对账", "wallet"], ["充值设置", "recharge"], ["计费管理", "management"],
      ] as const) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await workspace.getByRole("tab", { name, exact: true }).click();
        await expect(workspace.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
        const panel = workspace.getByRole("tabpanel", { name, exact: true });
        await expect(panel).toBeVisible();
        if (id === "statements") {
          const period = panel.getByRole("group", { name: "账期与币种" });
          const tops = await period.locator("input, select").evaluateAll(controls =>
            controls.slice(0, 3).map(control => control.getBoundingClientRect().top),
          );
          expect(tops).toHaveLength(3);
          expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
          const previewButton = panel.getByRole("button", { name: "预览对账单", exact: true });
          await expectTokenCss(previewButton, "color", "--accent-fill-ink");
          await expectTokenCss(previewButton, "background-color", "--accent-fill");
          await previewButton.hover();
          await expectTokenCss(previewButton, "color", "--accent-fill-ink");
          await expectTokenCss(previewButton, "background-color", "--accent-fill-hover");
          await panel.getByLabel("对账单类型").selectOption("provider");
          const explanation = panel.locator("summary", { hasText: "对账说明" });
          await expectTokenCss(explanation, "font-size", "--text-xs");
          await explanation.click();
          await panel.getByRole("button", { name: "预览对账单" }).click();
          await expect(panel.getByRole("heading", { name: "预览结果" })).toBeVisible();
          await expect(panel.locator(".statement-metrics > div")).toHaveCount(3);
        } else if (id === "wallet") {
          await expect(panel.getByText("consistency-order", { exact: true })).toBeVisible();
          await panel.getByRole("combobox", { name: "对账记录" }).selectOption("pending");
          await panel.getByRole("button", { name: "结算待核对请求" }).click();
          const dialog = page.getByRole("dialog");
          const reason = dialog.getByRole("textbox", { name: "对账或退款原因" });
          await expect(reason).toHaveAttribute("data-ui", "textarea");
          await expect(reason).toHaveCSS("min-block-size", "76px");
          await expect(reason).toHaveCSS("max-block-size", "240px");
          await expect(reason).toHaveCSS("resize", "vertical");
          await inspectUI(dialog, { dialog: "contained" });
          await dialog.getByRole("button", { name: "取消", exact: true }).click();
        } else if (id === "recharge") {
          const group = panel.getByRole("group", { name: "基础充值规则" });
          await expect(group).toHaveAttribute("data-ui", "form-section");
          await expect(group.getByRole("checkbox")).toBeEnabled();
          await expect(panel.getByLabel("档位名称")).toHaveCSS("height", "32px");
          await expect(panel.getByLabel("金额（元）", { exact: true })).toHaveCSS("height", "32px");
        } else {
          await panel.getByRole("button", { name: "添加时段" }).click();
          await expect(panel.getByRole("group", { name: "时段覆盖" })).toBeVisible();
          await inspectUI(panel, { formRows: true });
          await expectFormActionRow(
            panel.getByRole("textbox", { name: "请求 ID", exact: true }),
            panel.getByRole("button", { name: "读取计费证据", exact: true }),
          );
          const identityFields = await panel.locator(".rate-card-form .form-grid").first().locator("input, select").evaluateAll(
            controls => controls.map(control => control.getBoundingClientRect().bottom),
          );
          expect(identityFields).toHaveLength(4);
          expect(Math.max(...identityFields) - Math.min(...identityFields)).toBeLessThanOrEqual(1);
          await panel.getByRole("button", { name: "删除时段" }).click();
          await expect(panel.getByRole("heading", { name: "成本分摊明细" })).toBeVisible();
          const sections = panel.locator(".billing-management > :is(.section, .billing-management-group)");
          await expect(sections).toHaveCount(3);
          for (const section of await sections.all()) {
            await expect(section).toHaveCSS("border-inline-start-width", "0px");
            await expect(section).toHaveCSS("border-radius", "0px");
            await expect(section).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
          }
          expect(await inspectTableFrames(panel)).toEqual([]);
          await expect(panel.getByTitle("编辑连接器", { exact: true })).toHaveCSS("height", "28px");
          await expect(panel.locator('.billing-management-group [data-ui="pagination"] select').first()).toHaveCSS("height", "28px");
        }
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 1000 });
          await expect(panel.getByRole("heading", { name, exact: true })).toHaveCount(0);
          const inset = width < 520 ? "--space-3" : "--space-4";
          await expectTokenCss(panel, "padding-block-start", inset);
          await expectTokenCss(panel, "padding-inline-start", inset);
          if (id === "wallet") {
            await expectFilterRow(
              panel.getByRole("combobox", { name: "对账记录" }),
              panel.getByRole("searchbox", { name: "搜索订单或请求" }),
              width >= 1280,
            );
          }
          await expect.poll(() => panel.evaluate(element => element.scrollWidth - element.clientWidth),
            `${name} at ${width}px should fit without horizontal overflow`).toBeLessThanOrEqual(1);
          await inspectUI(workspace, { formRows: true });
          await workspace.getByRole("tab", { name, exact: true }).scrollIntoViewIfNeeded();
          await capture(page, info, panel, `consistency-billing-${id}-${theme}-${width}`, name, "viewport");
        }
      }
      await workspace.getByRole("button", { name: "新增连接器", exact: true }).click();
      const connector = page.getByRole("dialog", { name: "账单连接器" });
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await inspectUI(connector, { formRows: true, dialog: "contained" });
        await expect(connector.getByRole("textbox", { name: "名称", exact: true })).toHaveCSS("height", "32px");
        await expect(connector.getByRole("combobox", { name: "类型", exact: true })).toHaveCSS("height", "32px");
        await capture(page, info, connector, `consistency-billing-connector-${theme}-${width}`, "账单连接器", "viewport");
      }
      await connector.getByRole("button", { name: "取消", exact: true }).click();
      await workspace.getByRole("button", { name: "新增对账规则", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "新增对账规则", exact: true });
      await expect(dialog.locator(".modal-header").getByRole("heading")).toHaveText("新增对账规则");
      await expect(dialog.locator(".modal-header .eyebrow")).toHaveCount(0);
      const group = dialog.getByRole("group", { name: "匹配维度" });
      await expect(group).toHaveAttribute("data-ui", "form-section");
      await expect(group.locator("legend")).toHaveCount(0);
      await dialog.getByLabel("名称").fill("Synthetic rule");
      await dialog.getByLabel("Provider 维度映射（JSON）").fill("{");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      const error = dialog.getByRole("alert");
      await expect(error).toHaveText("维度映射必须是有效的 JSON 对象");
      await expect(error).toHaveAttribute("data-ui", "alert");
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(group).toHaveCSS("border-top-style", "solid");
        await expect(group).toHaveCSS("border-top-width", "1px");
        await expect(error).toHaveCSS("border-top-left-radius", "8px");
        await inspectUI(dialog, { formRows: true, dialog: "contained" });
        await capture(page, info, dialog, `consistency-billing-rule-${theme}-${width}`, "对账规则分组和校验提示", "viewport");
        if (width === 390) {
          await error.scrollIntoViewIfNeeded();
          await expect(error).toBeInViewport();
          await capture(page, info, dialog, `consistency-billing-rule-error-${theme}-${width}`, "移动端对账规则校验提示", "viewport");
        }
      }
    });
  }

  test("standard rule and result pagination: billing reconciliation", async ({ api, page }, info) => {
    installBillingReconciliationReads(api);
    await page.goto("/billing/");
    await page.getByRole("tab", { name: "计费管理" }).click();
    const rules = section(page, "成本对账规则");
    const runs = section(page, "最近对账结果");
    for (const list of [rules, runs]) {
      const pagination = list.locator(paginationSelector);
      await pagination.getByRole("combobox").selectOption("10");
      await pagination.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(list.getByText("Consistency Rule 11", { exact: true })).toBeVisible();
      await pagination.getByRole("button", { name: "上一页", exact: true }).click();
      await expectStandardControls(list);
    }
    await runs.getByTitle("查看差异明细", { exact: true }).first().click();
    const detail = section(page, "对账差异明细").locator(paginationSelector);
    await expect(detail).toContainText("显示第 1-50 条，共 51 条");
    await detail.getByRole("button", { name: "下一页", exact: true }).click();
    await expect(detail).toContainText("显示第 51-51 条，共 51 条");
    await expect(detail.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
    await expect(detail.getByRole("combobox")).toHaveCount(0);
    await expectStandardControls(detail);
    const management = page.locator("#billing-panel-management");
    await inspectUI(management, { singleRow: true });
    expect(await inspectTableFrames(management)).toEqual([]);
    await capture(page, info, detail, "consistency-billing-reconciliation", "对账差异明细分页");
    await rules.getByRole("button", { name: "新增对账规则", exact: true }).click();
    const dialog = page.locator(".reconciliation-rule-modal");
    await expect(dialog.locator('select[data-ui="select"]')).toHaveCount(2);
    await dialog.getByLabel("对账粒度", { exact: false }).selectOption("hour");
    await expectStandardControls(dialog);
    await inspectUI(dialog, { dialog: "contained" });
  });

  for (const theme of ["light", "dark"] as const) {
    test(`standard component geometry: ${theme}`, async ({ page }, info) => {
      const errors = collectErrors(page);
      await page.setContent(renderUIPrimitives(theme));
      const [tokens, baseShell, primitives, controls] = await Promise.all([
        "app/styles/tokens.css", "app/styles/base-shell.css", "components/ui/ui.css", "components/ui/controls.css",
      ].map(path => readFile(path, "utf8")));
      await page.addStyleTag({ content: `${tokens}
@layer legacy {
${baseShell}
${primitives}
}
${controls}` });
      const main = page.locator("main");
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await inspectUI(main, { singleRow: true });
        await expect(main.getByRole("alert")).toHaveCount(2);
        await expect(main.getByRole("status")).toHaveCount(2);
        const alerts = main.locator('[data-ui="alert"]');
        expect(await alerts.evaluateAll(banners => banners.every(banner =>
          banner.scrollWidth <= banner.clientWidth + 1,
        ))).toBe(true);
        const contrast = await alerts.evaluateAll(banners => {
          const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
          function luminance(color: string) {
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), channel => {
              const value = channel / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          }
          return banners.map(banner => {
            const style = getComputedStyle(banner);
            const colors = [luminance(style.backgroundColor), luminance(style.color)];
            return (Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05);
          });
        });
        expect(Math.min(...contrast), "Banner text must meet normal-text contrast").toBeGreaterThanOrEqual(4.5);
        for (const banner of await alerts.all()) {
          await expect(banner).toHaveCSS("border-top-width", "1px");
          await expect(banner).toHaveCSS("border-top-left-radius", "8px");
        }
        await expect(main.getByRole("group", { name: "Selection" }).getByRole("checkbox")).toBeEnabled();
        await expect(main.getByRole("group", { name: "Pending changes" }).getByRole("button")).toBeDisabled();
        const table = main.locator('[data-ui="data-table"]');
        await expect(table).toHaveCSS("border-top-left-radius", "12px");
        await expect(table.getByRole("region")).toHaveCSS("overflow-x", "auto");
        await expect(table.getByRole("columnheader").first()).toHaveCSS("font-size", "12px");
        if (width === 390) expect(await table.getByRole("region").evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
        for (const [size, height] of [["sm", 28], ["md", 32]] as const) {
          const selector = `:is([data-ui="button"], [data-ui="select"], [data-ui="input"])[data-size="${size}"]:not([data-ui="input-shell"] *):visible`;
          const heights = await page.locator(selector).evaluateAll(items => items.map(item => item.getBoundingClientRect().height));
          expect(heights.length).toBeGreaterThan(0);
          expect(heights.every(actual => actual === height), `${size} control heights`).toBe(true);
        }
        await capture(page, info, main, `consistency-primitives-${theme}-${width}`, "标准组件", "viewport");
        const dialog = page.locator('dialog[data-ui="modal"]');
        await dialog.evaluate(element => (element as HTMLDialogElement).showModal());
        await expect(page.getByRole("dialog", { name: "Edit model" })).toBeVisible();
        await inspectUI(dialog, { dialog: "contained", singleRow: true });
        await capture(page, info, dialog, `consistency-modal-${theme}-${width}`, "标准弹窗", "viewport");
        await dialog.evaluate(element => (element as HTMLDialogElement).close());
      }
      const summary = page.locator("details > summary");
      const chevron = () => summary.evaluate(element => getComputedStyle(element, "::before").transform);
      const closed = await chevron();
      expect(closed).not.toBe("none");
      await summary.click();
      await expect(summary.locator("..")).toHaveAttribute("open", "");
      await expect.poll(chevron).not.toBe(closed);
      expect(errors, "Unexpected browser errors").toEqual([]);
    });
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`settings navigation and plugin filters follow shared controls in ${theme}`, async ({ api, context, page }, info) => {
    installConsistencyReads(api, ["settings", "plugins"], () => ({ json: { data: [{
      plugin_id: "fixture.settings", slot: "settings.panel", id: "runtime", title: "Synthetic Runtime",
      action: "inspect", schema: { fields: [
        { name: "version", type: "text", label: "Schema", value: "v1" },
        { name: "plugins", type: "metric", label: "Plugins", value: 217 },
        { name: "jobs", type: "metric", label: "Jobs", value: 0 },
      ] },
    }] } }));
    await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
    for (const [path, name] of [["settings", "基础设置"], ["plugins", "已安装插件"]] as const) {
      if (path === "settings") {
        await page.goto("/settings/");
        await expect(page.getByRole("combobox", { name: "系统设置分类" })).toHaveCount(0);
      } else {
        await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/plugin-ui-manifest" && response.ok()),
          page.goto("/plugins/"),
        ]);
        await expect(page.getByRole("table", { name: "已安装插件" })).toBeVisible();
        await expect(page.getByLabel("插件管理模块")).toHaveValue("installed");
      }
      await expect(page.locator(".page-context-header").getByText("记录", { exact: true })).toHaveCount(0);
      const trail = page.getByRole("navigation", { name: "当前位置" });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const gaps = await trail.evaluate(element => Array.from(element.children).slice(1).map(
          node => node.getBoundingClientRect().left - node.previousElementSibling!.getBoundingClientRect().right,
        ));
        expect(gaps.length).toBeGreaterThan(1);
        expect(Math.max(...gaps)).toBeLessThan(48);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);
        await expect(page.getByText("插件运行时状态", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Synthetic Runtime", { exact: true })).toHaveCount(0);
        if (path === "plugins") {
          const registry = page.getByRole("table", { name: "已安装插件", exact: true }).locator('xpath=ancestor::*[@data-ui="data-list"][1]');
          const toolbar = registry.locator(':scope > [data-ui="filter-bar"]');
          await inspectUI(toolbar);
          if (width === 1440) {
            const [mode, search] = await Promise.all([toolbar.getByLabel("插件管理模块").boundingBox(), toolbar.getByLabel("搜索插件").boundingBox()]);
            expect(Math.abs(mode!.y - search!.y)).toBeLessThanOrEqual(1);
          }
        }
        await capture(page, info, page.locator(".content-panel"), `task12-tabs-${path}-${theme}-${width}`, name, "viewport");
      }
      if (path === "plugins") {
        const pluginView = page.locator(".plugins-view");
        await pluginView.getByLabel("插件类型").selectOption("provider");
        await expect(pluginView.getByLabel("插件类型")).toHaveValue("provider");
        await pluginView.getByRole("combobox", { name: "插件管理模块" }).selectOption("install");
        await expect(pluginView.getByLabel("插件管理模块")).toHaveValue("install");
        await pluginView.getByRole("button", { name: "安装本地插件", exact: true }).click();
        const dialog = pluginView.getByRole("dialog", { name: "安装插件包" });
        await expect(dialog).toBeFocused();
        await expect(dialog).toBeInViewport();
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 844 });
          const installMethod = dialog.getByRole("combobox", { name: "安装方式" });
          await expect(installMethod).toHaveAttribute("data-ui", "select");
          for (const [value, source] of [["url", "URL 安装"], ["upload", "上传 ZIP"]] as const) {
            await installMethod.selectOption({ label: source });
            await expect(installMethod).toHaveValue(value);
            await inspectUI(dialog, { formRows: true, dialog: "contained" });
            const sourceField = source === "URL 安装" ? dialog.getByLabel(/^下载 URL/) : dialog.locator(".plugin-install-upload-row");
            if (source === "上传 ZIP") {
              const fileInput = dialog.getByLabel("插件 ZIP 包", { exact: true });
              await expect(fileInput).toHaveCSS("position", "absolute");
              await expect(fileInput).toHaveCSS("width", "1px");
              expect(await sourceField.evaluate(row => row.scrollWidth - row.clientWidth)).toBeLessThanOrEqual(1);
            }
            expect(await dialog.evaluate(form => form.scrollWidth - form.clientWidth)).toBeLessThanOrEqual(1);
            const checksum = dialog.getByLabel(/^SHA-256 校验/);
            await expect(checksum).toHaveAttribute("placeholder", "64 位十六进制字符（0–9、a–f）");
            await expect(checksum).toHaveJSProperty("required", source === "URL 安装");
            const [first, second, checkbox, preview, submit] = await Promise.all([
              sourceField.boundingBox(), checksum.boundingBox(), dialog.getByLabel("安装后启用").boundingBox(),
              dialog.getByRole("button", { name: "预览权限", exact: true }).boundingBox(),
              dialog.getByRole("button", { name: "安装插件", exact: true }).boundingBox(),
            ]);
            expect([first!.height, second!.height, preview!.height, submit!.height]).toEqual([32, 32, 32, 32]);
            expect(Math.abs(first!.x - second!.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(first!.x - checkbox!.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(first!.width - second!.width)).toBeLessThanOrEqual(1);
            expect(Math.abs(preview!.y - submit!.y)).toBeLessThanOrEqual(1);
            expect(first!.y + first!.height).toBeLessThan(second!.y);
            await capture(page, info, dialog,
              `plugin-install-${source === "URL 安装" ? "url" : "zip"}-${theme}-${width}`, "插件安装表单", "viewport");
          }
        }
      }
    }
  });

  test(`task 12 database status fits desktop and mobile in ${theme}`, async ({ api, context, page }, info) => {
    installConsistencyReads(api, "database-status");
    api.replaceResponse("GET", "/api/admin/system/db-status", {
      database_type: "postgres", is_docker: true, connection_ok: true,
      postgres_version: "PostgreSQL 17.5\nSynthetic build",
      database_url: `postgres://fixture:%2A%2A%2A@${"synthetic-host-".repeat(14)}.example.test/tokenstation?sslmode=disable`,
      pools: { primary: {
        open_connections: 6, max_open_connections: 20, in_use: 2, idle: 4, wait_count: 3, wait_duration_ms: 50,
      } },
    });
    const schema = {
      ready: true, schema_version: 17,
      compatibility: { target: 17, min_compatible: 16, max_compatible: 18 },
      pending_expand: [{ version: 18, name: "fixture migration" }],
      backfills: [],
      instances: [{ instance_id: "synthetic-database-instance", release: "fixture-v1", last_seen: "2026-08-01T00:00:00Z" }],
    };
    api.replaceResponse("GET", "/api/admin/system/schema-status", schema);
    await context.addInitScript(value => localStorage.setItem("tokenhub.theme", value), theme);
    await page.goto("/database-status/");
    const panel = page.getByRole("region", { name: "数据库状态", exact: true });
    const overview = panel.getByRole("region", { name: "数据库概览" });
    await expect(panel.getByRole("heading", { name: "数据库状态", exact: true })).toHaveCount(0);
    await expect(panel.getByText("synthetic-database-instance")).toBeVisible();
    await expect(panel.getByRole("table", { name: "待执行迁移详情" }).getByText("fixture migration")).toBeVisible();
    await expect(panel.getByRole("table", { name: "连接池" }).getByText("primary")).toBeVisible();
    await expect(panel.getByRole("table", { name: "回填记录" })).toHaveCount(0);
    await expect(panel.getByText(/^postgres:\/\/fixture:\*\*\*@/)).toBeVisible();
    await expect(panel.getByText(/当前连接未启用 TLS/)).toBeVisible();
    await expect(panel.locator('[data-variant="warning"][data-compact="true"]')).toHaveCount(1);
    await expect(panel.getByText("数据库状态版本", { exact: true })).toHaveCount(1);
    await expect(panel.getByText("无待执行回填")).toBeVisible();
    await expect(panel.getByText(/^上次检测：\d{2}:\d{2}:\d{2}$/)).toBeVisible();
    const refresh = panel.getByRole("button", { name: "刷新" });
    await expect(refresh).toHaveCSS("height", "32px");
    for (const width of [1440, 1093, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const cards = await overview.locator('[data-ui="metric-card"]').evaluateAll(items => items.map(item => {
        const { top, height } = item.getBoundingClientRect();
        return { top, height };
      }));
      expect(cards).toHaveLength(4);
      expect(new Set(cards.map(card => card.top)).size).toBe(width <= 390 ? 2 : 1);
      expect(Math.max(...cards.map(card => card.height)), `Metric card height at ${width}px`).toBeLessThanOrEqual(80);
      if (width === 390) {
        const versions = panel.getByRole("region", { name: "数据库演进与兼容状态" });
        const positions = await versions.locator("dl > div").evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
        expect(positions).toHaveLength(6);
        expect(new Set(positions).size).toBe(3);
      }
      const [buttonBox, timeBox] = await Promise.all([refresh.boundingBox(), panel.locator("time").boundingBox()]);
      expect(timeBox!.x - buttonBox!.x - buttonBox!.width).toBeCloseTo(8, 0);
      expect(timeBox!.y + timeBox!.height / 2).toBeCloseTo(buttonBox!.y + buttonBox!.height / 2, 0);
      await expect.poll(() => panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await inspectUI(panel);
      await capture(page, info, panel, `task12-database-${theme}-${width}`, "数据库状态与脱敏连接信息", "viewport");
    }
    api.replaceResponse("GET", "/api/admin/system/schema-status", { ...schema, ready: false, reason_code: "expand_pending" });
    await refresh.click();
    await expect(panel.locator('[data-ui="alert"][data-variant="warning"]')).toHaveCount(2);
    await expect(panel.getByText("未就绪", { exact: true })).toBeVisible();
  });
}

test("task 12 billing project combobox bounds a large catalog", async ({ api, page }, info) => {
  api.replaceResponse("GET", "/api/admin/projects", {
    data: Array.from({ length: 520 }, (_, index) => ({ ...project, id: `billing-project-${index}`, name: `Synthetic Project ${index}` })),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/billing/");
  const search = page.getByRole("combobox", { name: /^搜索(?:客户)?项目$/ });
  const list = page.getByRole("listbox");
  const picker = page.locator(".billing-project-picker");
  await expect(list).toHaveCount(0);
  await expect(search).toHaveAttribute("aria-expanded", "false");
  const collapsed = await picker.boundingBox();
  await search.click();
  await expect(list.getByRole("option")).toHaveCount(50);
  await expect.poll(async () => (await list.boundingBox())?.height ?? 0).toBeLessThanOrEqual(260);
  expect((await picker.boundingBox())!.height - collapsed!.height).toBeLessThanOrEqual(320);
  await picker.getByRole("button", { name: "加载更多" }).click();
  await expect(list.getByRole("option")).toHaveCount(100);
  expect((await picker.boundingBox())!.height - collapsed!.height).toBeLessThanOrEqual(320);
  await search.fill("Project 51");
  await expect(list.getByRole("option")).toHaveCount(11);
  await picker.getByRole("button", { name: "全选当前结果" }).click();
  await expect(picker.getByText("已选 11 项")).toBeVisible();
  await expect(picker.getByText("+8 项")).toBeVisible();
  await picker.getByRole("button", { name: "移除项目 Synthetic Project 51", exact: true }).click();
  await expect(picker.getByText("已选 10 项")).toBeVisible();
  await search.press("Escape");
  await expect(list).toHaveCount(0);
  await capture(page, info, picker, "task12-project-picker-selected", "客户项目标签与已选数量", "viewport");
  await search.click();
  await search.fill("Project 51");
  await expect(list.getByRole("option", { selected: true })).toHaveCount(10);
  await list.scrollIntoViewIfNeeded();
  await capture(page, info, picker, "task12-project-picker-large", "大批量客户项目检索与选项列表", "viewport");
  await search.press("Escape");
  await expect(list).toHaveCount(0);
  await picker.getByRole("button", { name: "清空", exact: true }).click();
  await expect(picker.getByText("已选 0 项")).toBeVisible();
});

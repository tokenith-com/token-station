import { switchTheme } from "./shared-layout";
import type { BrowserContext, Page } from "@playwright/test";
import { maasSessionStorageKey, oauthBaseURLStorageKey, type AdminUser } from "../../features/admin/core/types";
import configuration from "./config.cjs";
import { test, expect, capture } from "./harness";
import type { MockAPI } from "./network";

const verifier = "ui-oauth-verifier-".padEnd(43, "x");
const callbackCode = "ui-oauth-exchange-code";
const exchangePath = "/api/admin/auth/oauth/exchange";
const oauthUser: AdminUser = {
  id: "usr_ui_oidc", username: "ui-oidc-user", name: "UI OIDC User",
  email: "ui-oidc-user@example.test", role: "user", status: "active",
};

test.use({ sessionUser: null });

test.beforeEach(async ({ api }) => {
  api.respond("GET", "/api/admin/auth/identity-providers", { data: [{
    id: "idp_ui_keycloak", name: "UI Keycloak", display_name: "UI Keycloak",
    provider_type: "oidc", icon_key: "keycloak",
  }] });
});

test("login-home shows eight model brands and usage examples across themes and viewports", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByText("设计预览", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "切回原版" })).toHaveCount(0);
  await expect(page.locator(".tc-login-preview")).toBeVisible();
  await expect(page.getByLabel("密码", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "使用 UI Keycloak 登录" })).toBeVisible();
  const expectHeaderAlignment = async () => {
    const language = page.locator(".tc-login-preview-language button");
    const theme = page.locator(".tc-login-preview-theme");
    const themeBounds = await theme.boundingBox();
    expect(themeBounds).not.toBeNull();
    const centerY = themeBounds!.y + themeBounds!.height / 2;
    await expect(language).toHaveCSS("height", "36px");
    for (const icon of [language.locator("svg").first(), language.locator("svg").last(), theme.locator("svg")]) {
      const bounds = await icon.boundingBox();
      expect(bounds).not.toBeNull();
      expect(Math.abs(bounds!.y + bounds!.height / 2 - centerY)).toBeLessThanOrEqual(1);
    }
  };
  await expectHeaderAlignment();
  const footer = page.locator(".tc-login-preview-footer");
  await expect(page.locator(".tc-login-preview-panel .login-account-footer")).toHaveCount(0);
  await expect(footer.getByRole("link", { name: "世纪利通官网" })).toHaveAttribute("href", "https://www.century-lt.com/cn/");
  await expect(footer.getByText("沪ICP备2023030709号", { exact: true })).toHaveCount(1);
  const footerBounds = await footer.boundingBox();
  const contentBounds = await page.locator(".tc-login-preview-content").boundingBox();
  expect(footerBounds!.y).toBeGreaterThanOrEqual(contentBounds!.y + contentBounds!.height);
  await footer.scrollIntoViewIfNeeded();
  await capture(page, info, footer, "login-page-footer", "Login page legal footer");
  // Previous design: eyebrow + two-line headline + routing diagram, then the
  // scrolling brand wall of provider names.
  await expect(page.locator(".tc-login-preview-eyebrow").first()).toHaveText("AI 的统一入口");
  const headline = page.locator("#tc-login-preview-title");
  await expect(headline).toContainText("多样化模型统一接入");
  await expect(headline).toContainText("释放每一枚 Token 的价值");
  await expect(page.locator(".login-hero-description")).toHaveText("一个入口连接多种模型，让团队专注创造，让用量与成本清晰可见。");
  await expect(page.locator(".brand-display > .brand-wordmark").first()).toHaveText("TokenStation");
  await expect(page.locator(".brand-reflection")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".login-hero-rails")).toHaveCount(0);
  const description = page.locator(".login-hero-description");
  expect(await description.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size;
  })).toBe(1);
  const lanes = page.locator(".tc-login-preview-brand-lane");
  await expect(lanes).toHaveCount(2);
  await expect(lanes.nth(1).locator(".tc-login-preview-brand-track")).toHaveCSS("animation-direction", "reverse");
  const brands = page.locator(".tc-login-preview-model-brand");
  await expect(brands).toHaveCount(28);
  await expect(page.locator(".tc-login-preview-brand-wall")).toBeVisible();
  for (const family of ["GPT", "Claude", "Gemini", "Grok", "Kimi", "DeepSeek", "GLM", "Qwen", "MiniMax", "Step", "MiMo", "Mistral", "Embed · Rerank", "Doubao · Seed"]) {
    await expect(brands.filter({ hasText: family }).first()).toBeVisible();
  }
  await page.locator(".tc-login-preview-brands").scrollIntoViewIfNeeded();
  await capture(page, info, page.locator(".tc-login-preview-brands"), "login-double-brand-wall", "登录页：双层模型墙", "viewport");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(lanes.first().locator(".tc-login-preview-brand-track")).toHaveCSS("animation-direction", "normal");
  // Verify the motion controls with animation enabled, then restore the fixture.
  const toggle = page.locator(".tc-login-preview-brand-toggle");
  if (await toggle.isVisible()) {
    await toggle.click();
    await expect(page.locator(".tc-login-preview-brand-wall")).toHaveAttribute("data-paused", "true");
    await toggle.click();
    await expect(page.locator(".tc-login-preview-brand-wall")).toHaveAttribute("data-paused", "false");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["深色", "浅色"] as const) {
    await switchTheme(page, theme);
    await capture(page, info, page.locator(".tc-login-preview-hero"), `login-hero-${theme}`, `登录页：标题与路由示意（${theme}）`, "viewport");
  }
  const overview = page.locator(".tc-login-preview-overview");
  await expect(overview).toBeVisible();
  await expect(page.locator(".brand-route-labels span")).toHaveText(["API", "TokenStation", "Claude · GPT · DeepSeek"]);
  await expect(overview.getByText("从接入到洞察", { exact: true })).toBeVisible();
  await expect(overview.getByRole("heading", { name: "用量，一目了然", exact: true })).toBeVisible();
  await expect(overview.getByText("示例数据 · 非真实业务用量", { exact: true })).toBeVisible();
  const sizes = await overview.locator(".tc-login-preview-chart").evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height), overflow: node.scrollHeight > node.clientHeight + 1 };
  }));
  expect(sizes).toHaveLength(4);
  expect(new Set(sizes.map(card => card.width)).size, "Showcase cards must share one width").toBe(1);
  expect(new Set(sizes.map(card => card.height)).size, "Showcase cards must share one height").toBe(1);
  expect(sizes.some(card => card.overflow), "Showcase content must not overflow").toBe(false);
  for (const title of ["请求趋势", "模型调用排行", "Token 用量结构", "请求健康时间线"]) {
    await expect(overview.getByRole("heading", { name: title })).toBeVisible();
  }
  await expect(overview.getByText("估算成本", { exact: true })).toBeVisible();
  const rows = page.locator(".tc-login-preview-insight");
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "洞察模型使用分布" })).toBeVisible();
  await expect(page.locator(".tc-login-preview-health > span")).toHaveCount(100);
  await expect(page.locator(".tc-login-preview-health > .success")).toHaveCount(96);
  await expect(page.locator(".tc-login-preview-health > .warning")).toHaveCount(3);
  await expect(page.locator(".tc-login-preview-health > .failure")).toHaveCount(1);
  await expect(page.locator(".tc-login-preview-health-legend")).toHaveText("成功较慢失败");
  await expect(rows.nth(3).locator(".tc-login-preview-metric")).toContainText("99%");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const trend = rows.first();
    const deltas = await trend.evaluate(node => {
      const dots = Array.from(node.querySelectorAll("circle"));
      const dates = Array.from(node.querySelectorAll(".tc-login-preview-date-axis span"));
      return dots.map((dot, index) => {
        const point = dot.getBoundingClientRect();
        const label = dates[index].getBoundingClientRect();
        return Math.abs(point.x + point.width / 2 - label.x - label.width / 2);
      });
    });
    expect(Math.max(...deltas), `Trend dots must align with dates at ${width}px`).toBeLessThanOrEqual(1);
    await expect.poll(async () => trend.locator("circle").evaluateAll(nodes => Math.max(...nodes.map(node => {
      const box = node.getBoundingClientRect();
      return Math.abs(box.width - box.height);
    }))), `Trend markers must remain circular at ${width}px`).toBeLessThanOrEqual(.1);
    const tokenDeltas = await rows.nth(2).evaluate(node => {
      const columns = Array.from(node.querySelectorAll(".tc-login-preview-stack-column"));
      const dates = Array.from(node.querySelectorAll(".tc-login-preview-date-axis span"));
      return columns.map((column, index) => {
        const bar = column.getBoundingClientRect();
        const label = dates[index].getBoundingClientRect();
        return Math.abs(bar.x + bar.width / 2 - label.x - label.width / 2);
      });
    });
    expect(Math.max(...tokenDeltas), `Token bars must align with dates at ${width}px`).toBeLessThanOrEqual(1);
    const slowColor = await page.locator(".tc-login-preview-health-legend .warning").evaluate(node => getComputedStyle(node).backgroundColor);
    expect(slowColor).not.toBe("rgba(0, 0, 0, 0)");
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (let index = 0; index < 4; index++) {
    await expect(rows.nth(index).locator(".tc-login-preview-insight-copy p")).not.toBeEmpty();
    const bounds = await rows.nth(index).boundingBox();
    const nextBounds = index < 3 ? await rows.nth(index + 1).boundingBox() : null;
    if (nextBounds) expect(nextBounds.y).toBeGreaterThanOrEqual(bounds!.y + bounds!.height);
    await rows.nth(index).scrollIntoViewIfNeeded();
    await capture(page, info, rows.nth(index), `login-design-insight-${index + 1}`, `登录页图文展示 ${index + 1}`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture(page, info, page.locator(".tc-login-preview"), "login-design-preview-desktop", "正式登录页：桌面布局", "viewport");
  await switchTheme(page, "深色");
  await expect(page.locator(".tc-login-preview")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".tc-login-preview")).toHaveCSS("--accent", "#a37fd2");
  await expect(page.locator(".tc-login-submit")).toHaveCSS("background-image", /linear-gradient/);
  await expectHeaderAlignment();
  await capture(page, info, page.locator(".tc-login-preview"), "login-design-preview-dark", "正式登录页：深色模式", "viewport");
  await switchTheme(page, "浅色");
  await page.locator(".tc-login-preview-language button").click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect(page.locator(".tc-login-preview").getByText("AI, unified entry", { exact: true })).toBeVisible();
  await expect(page.locator("#tc-login-preview-title")).toContainText("Every model through one integration");
  await expect(page.locator("#tc-login-preview-title")).toContainText("Make every token count.");
  await expect(page.locator(".tc-login-preview")).toHaveAttribute("lang", "en");
  await expectHeaderAlignment();
  await page.locator(".tc-login-preview-language button").click();
  await page.getByRole("option", { name: "简体中文", exact: true }).click();
  await expect(page.locator(".tc-login-preview")).toHaveCSS("--accent", "#8a5fc4");
  for (const theme of ["light", "dark"] as const) {
    if (theme === "dark") await switchTheme(page, "深色");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expectHeaderAlignment();
      await expect(page.locator(".tc-login-preview-model-brand")).toHaveCount(28);
      await expect(page.getByLabel("密码", { exact: true })).toBeVisible();
      await expect(overview).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(page, info, page.locator(".tc-login-preview"), `login-design-preview-mobile-${theme}`, "正式登录页：移动端登录", "viewport");
  }
  await page.goto("/?loginDesign=preview&auth=login");
  await expect(page.locator(".tc-login-preview")).toBeVisible();
  await expect(page.locator(".tc-home-drawer")).toHaveCount(0);
  await expect(page.getByLabel("密码", { exact: true })).toBeVisible();
});

async function seedPendingLogin(context: BrowserContext) {
  await context.addInitScript(({ key, pending }) => {
    window.sessionStorage.setItem(key, JSON.stringify(pending));
  }, { key: oauthBaseURLStorageKey, pending: { baseURL: configuration.apiOrigin, codeVerifier: verifier } });
}

async function expectCallbackCleared(page: Page) {
  await expect(page).toHaveURL(`${configuration.frontendOrigin}/overview`);
  expect(await page.evaluate(key => sessionStorage.getItem(key), oauthBaseURLStorageKey)).toBeNull();
}

function installOverviewFixtures(api: MockAPI) {
  api.respond("GET", "/api/admin/usage/timeseries", { data: [] });
  api.respond("GET", "/api/admin/plugins", { data: [] });
  api.respond("GET", "/api/admin/plugin-marketplace", { data: { available: true, plugins: [] } });
  api.respond("GET", "/api/admin/plugin-chain", { data: { hooks: [] } });
  api.respond("GET", "/api/admin/plugin-ui-manifest", { data: [] });
  api.respond("GET", "/api/admin/plugin-actions", { data: [] });
  api.respond("GET", "/api/admin/plugin-background-jobs", { data: [], runs: [] });
  api.respond("GET", "/api/admin/resources/announcements", { data: [] });
  api.define("GET", "/api/admin/audit/requests", () => ({
    json: { data: [], pagination: { page: 1, page_size: 100, total: 0, total_pages: 0 } },
  }), query => {
    expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "100", status: "all", q: "" });
  });
}

test("oauth-login provider error remains visible after callback cleanup", async ({ context, page, api }, info) => {
  await seedPendingLogin(context);
  await page.goto("/overview#oauth_error=provider_error");
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(page.locator(".tc-login-card").getByRole("alert")).toHaveText("OAuth 登录失败（provider_error），请重试或联系管理员。");
  await expectCallbackCleared(page);
  await expect(page.getByRole("link", { name: "使用 UI Keycloak 登录" })).toBeVisible();
  expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(0);
  await capture(page, info, page.locator(".tc-login-card"), "oauth-provider-error", "SSO 登录失败：回调清理后仍显示错误");
});

for (const locale of [
  { language: "en" as const, message: "OAuth sign-in failed (provider_error). Try again or contact your administrator." },
  { language: "ja" as const, message: "OAuth ログインに失敗しました（provider_error）。再試行するか、管理者にお問い合わせください。" },
  { language: "ru" as const, message: "Ошибка входа через OAuth (provider_error). Повторите попытку или обратитесь к администратору." },
]) {
  test.describe(`oauth-login provider error in ${locale.language}`, () => {
    test.use({ sessionLanguage: locale.language });
    test("uses the selected language for the persisted failure", async ({ context, page, api }, info) => {
      await seedPendingLogin(context);
      await page.goto("/overview#oauth_error=provider_error");
      await expect(page.locator("html")).toHaveAttribute("lang", locale.language);
      await expect(page.locator(".tc-login-card").getByRole("alert")).toHaveText(locale.message);
      await expectCallbackCleared(page);
      expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(0);
      await capture(page, info, page.locator(".tc-login-card"), `oauth-provider-error-${locale.language}`, "SSO 登录失败：多语言提示");
    });
  });
}

test("oauth-login unknown provider error uses a safe fallback without reflecting callback text", async ({ context, page, api }) => {
  await seedPendingLogin(context);
  const callbackError = "Untrusted callback text <img src=x onerror=alert(1)>";
  await page.goto(`/overview#oauth_error=${encodeURIComponent(callbackError)}`);
  await expect(page.locator(".tc-login-card").getByRole("alert")).toHaveText("OAuth 登录失败（unknown_error），请重试或联系管理员。");
  await expect(page.locator("body")).not.toContainText(callbackError);
  await expectCallbackCleared(page);
  expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(0);
});

test("oauth-login successful exchange opens the personal console without a provider dialog", async ({ context, page, api }, info) => {
  await seedPendingLogin(context);
  installOverviewFixtures(api);
  api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), query => { expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "1000", limit: "1000" }); });
  api.define("POST", exchangePath, request => {
    expect(request.body).toEqual({ code: callbackCode, code_verifier: verifier });
    return { json: { token: "ui-oidc-session", user: oauthUser, expires_at: "2099-01-01T00:00:00Z" } };
  });
  await page.goto(`/overview#oauth_code=${callbackCode}`);
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.getByText(oauthUser.name, { exact: true })).toBeVisible();
  await expect(page.locator(".sidebar").getByRole("button", { name: "平台账号", exact: true })).toHaveCount(0);
  await expectCallbackCleared(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".login-card")).toHaveCount(0);
  expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(1);
  expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), maasSessionStorageKey)).toEqual({
    baseURL: configuration.apiOrigin, token: "ui-oidc-session", user: oauthUser, expiresAt: "2099-01-01T00:00:00Z",
  });
  await capture(page, info, page.locator(".app-shell"), "oauth-personal-console", "SSO 登录成功：进入个人控制台", "viewport");
});

test("oauth-login unexpected callback stays visible and does not exchange a code", async ({ page, api }) => {
  await page.goto(`/overview#oauth_code=${callbackCode}`);
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(page.locator(".tc-login-card").getByRole("alert")).toHaveText("OAuth 登录失败");
  await expectCallbackCleared(page);
  expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(0);
  expect(await page.evaluate(key => sessionStorage.getItem(key), maasSessionStorageKey)).toBeNull();
});

test("oauth-login rejected exchange displays its error without opening the console", async ({ context, page, api }) => {
  await seedPendingLogin(context);
  api.define("POST", exchangePath, request => {
    expect(request.body).toEqual({ code: callbackCode, code_verifier: verifier });
    return { status: 400, json: { error: { code: "invalid_oauth_code", message: "Synthetic OAuth exchange expired" } } };
  });
  await page.goto(`/overview#oauth_code=${callbackCode}`);
  await expect(page.locator(".tc-login-card").getByRole("alert")).toHaveText("Synthetic OAuth exchange expired");
  await expectCallbackCleared(page);
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(api.calls.filter(call => call.path === exchangePath)).toHaveLength(1);
  expect(await page.evaluate(key => sessionStorage.getItem(key), maasSessionStorageKey)).toBeNull();
});

import { capture, expect, test } from "./harness";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { user } from "./fixtures/shell";
import type { MockAPI } from "./network";

// Appearance is synced to the account, so every write must reach the backend and
// the console must apply the attribute the tokens.css preset blocks key on.
const appearancePath = "/api/admin/auth/appearance";

// The shared shell fixture already answers the appearance read; tests override
// only what they need.
function installAppearanceWrites(api: MockAPI) {
  installMenuPatrolReads(api, { ...user, role: "admin" });
  api.replaceResponse("GET", appearancePath, { appearance: {} });
  const saved: Array<{ theme?: string; preset?: string; content_width?: string }> = [];
  api.replaceHandler("PUT", appearancePath, ({ body }) => {
    saved.push(body as { theme?: string; preset?: string; content_width?: string });
    return { json: { appearance: saved.at(-1) } };
  }, () => {});
  return saved;
}

test.describe("appearance settings", () => {
  test.use({ sessionUser: { ...user, role: "admin" } });

  test("theme, preset and width are applied and synced to the account", async ({ page, api }, info) => {
    const saved = installAppearanceWrites(api);
    await page.goto("/overview/");
    const shell = page.locator(".app-shell");
    await expect(shell).toHaveAttribute("data-theme", "light");

    await page.getByRole("button", { name: "外观设置" }).click();
    const drawer = page.getByRole("dialog", { name: "外观设置" });
    await expect(drawer).toBeVisible();

    // Preset: the swatch writes the account and re-keys the token block.
    await drawer.getByRole("radio", { name: "海洋蓝" }).click();
    await expect(shell).toHaveAttribute("data-accent", "ocean-breeze");
    await expect.poll(() => saved.at(-1)?.preset).toBe("ocean-breeze");

    // Theme: dark is a literal value and flips the resolved attribute.
    await drawer.getByRole("radiogroup", { name: "主题" }).getByRole("radio", { name: "深色" }).click();
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await expect.poll(() => saved.at(-1)?.theme).toBe("dark");

    // Width: compact narrows the content column.
    await drawer.getByRole("radiogroup", { name: "内容宽度" }).getByRole("radio", { name: "紧凑" }).click();
    await expect(shell).toHaveAttribute("data-content-width", "compact");
    await expect.poll(() => saved.at(-1)?.content_width).toBe("compact");
    const width = await page.locator(".content-panel").first().evaluate(node => getComputedStyle(node).maxWidth);
    expect(width).toBe("1200px");
    // Let the menu settle on the dark palette before capturing it.
    await expect(drawer.getByRole("radio", { name: "海洋蓝" })).toHaveAttribute("aria-checked", "true");
    await capture(page, info, drawer, "appearance-drawer", "外观设置：右侧抽屉", "viewport");

    // The top bar entry reopens the same drawer.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await page.getByRole("button", { name: "外观设置" }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("radio", { name: "深色" })).toHaveAttribute("aria-checked", "true");
  });

  test("follow-system tracks the OS preference", async ({ page, api }) => {
    installAppearanceWrites(api);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/overview/");
    const shell = page.locator(".app-shell");
    await page.getByRole("button", { name: "外观设置" }).click();
    await page.getByRole("radiogroup", { name: "主题" }).getByRole("radio", { name: "跟随系统" }).click();
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(shell).toHaveAttribute("data-theme", "light");
  });

  test("a saved account choice wins after the account is read", async ({ page, api }) => {
    installMenuPatrolReads(api, { ...user, role: "admin" });
    api.replaceResponse("GET", appearancePath, { appearance: { theme: "dark", preset: "rose-garden", content_width: "full" } });
    await page.goto("/overview/");
    const shell = page.locator(".app-shell");
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await expect(shell).toHaveAttribute("data-accent", "rose-garden");
    await expect(shell).toHaveAttribute("data-content-width", "full");
  });
});

test.describe("signed-out appearance", () => {
  test.use({ sessionUser: { ...user, role: "admin" } });
  test("the sign-in page uses the last local choice", async ({ context, page, api }, info) => {
    api.respond("GET", "/api/admin/auth/identity-providers", { data: [] });
    await context.addInitScript(() => {
      window.sessionStorage.clear();
      window.localStorage.setItem("tokenhub.admin.appearance", JSON.stringify({ theme: "dark", preset: "lake-view", contentWidth: "compact" }));
    });
    await page.goto("/");
    const preview = page.locator(".tc-login-preview");
    await expect(preview).toHaveAttribute("data-theme", "dark");
    await expect(preview).toHaveAttribute("data-accent", "lake-view");
    await capture(page, info, preview, "appearance-signed-out", "登录页：沿用本地外观偏好", "viewport");
  });
});

test.describe("appearance persistence", () => {
  // The snapshot saved in the session at sign-in carries the old preset.
  test.use({ sessionUser: { ...user, role: "admin", appearance: { theme: "light", preset: "rose-garden", content_width: "standard" } } });

  test("a preset changed after sign-in survives a reload", async ({ page, api }) => {
    installMenuPatrolReads(api, { ...user, role: "admin", appearance: { theme: "light", preset: "rose-garden", content_width: "standard" } });
    let accountAppearance: Record<string, string> = { theme: "light", preset: "rose-garden", content_width: "standard" };
    api.replaceHandler("GET", appearancePath, () => ({ json: { appearance: accountAppearance } }), () => {});
    api.replaceHandler("PUT", appearancePath, ({ body }) => {
      accountAppearance = body as Record<string, string>;
      return { json: { appearance: accountAppearance } };
    }, () => {});
    await page.goto("/overview/");
    const shell = page.locator(".app-shell");
    await expect(shell).toHaveAttribute("data-accent", "rose-garden");
    await page.getByRole("button", { name: "外观设置" }).click();
    await page.getByRole("dialog", { name: "外观设置" }).getByRole("radio", { name: "海洋蓝" }).click();
    await expect(shell).toHaveAttribute("data-accent", "ocean-breeze");
    await expect.poll(() => accountAppearance.preset).toBe("ocean-breeze");
    await page.reload();
    await expect(shell).toHaveAttribute("data-accent", "ocean-breeze");
  });
});

test.describe("appearance after re-login", () => {
  test.use({ sessionUser: null });

  test("the login page keeps the local choice and the account takes over after sign-in", async ({ context, page, api }) => {
    const account = { ...user, role: "admin", appearance: { theme: "light", preset: "ocean-breeze", content_width: "standard" } };
    installMenuPatrolReads(api, account);
    api.respond("GET", "/api/admin/auth/identity-providers", { data: [] });
    api.respond("POST", "/api/admin/auth/login", { token: "ui-fixture-login", user: account, expires_at: "2099-01-01T00:00:00Z" });
    api.replaceHandler("GET", appearancePath, () => ({ json: { appearance: account.appearance } }), () => {});
    await context.addInitScript(() => {
      window.sessionStorage.clear();
      window.localStorage.setItem("tokenhub.admin.appearance", JSON.stringify({ theme: "light", preset: "rose-garden", contentWidth: "standard" }));
    });
    await page.goto("/");
    const preview = page.locator(".tc-login-preview");
    await expect(preview).toHaveAttribute("data-accent", "rose-garden");
    await page.getByRole("textbox", { name: "账号", exact: true }).fill(user.email);
    await page.getByLabel("密码", { exact: true }).fill("fixture-password");
    await page.locator(".tc-login-form").getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.locator(".app-shell")).toHaveAttribute("data-accent", "ocean-breeze");
  });
});

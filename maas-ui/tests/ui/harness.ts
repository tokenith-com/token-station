import { test as base, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { languageStorageKey, maasSessionStorageKey, type AdminUser } from "../../features/admin/core/types";
import type { AppLanguage } from "../../features/admin/i18n/runtime";
import configuration from "./config.cjs";
import { fixedTime, shellResponses, user } from "./fixtures/shell";
import { MockAPI } from "./network";
const { apiOrigin, frontendOrigin } = configuration;

export const browserTest = process.env.TOKENHUB_UI_STATIC === "1" && process.platform === "darwin"
  ? base.extend<{ context: BrowserContext }>({
    context: async ({ playwright, launchOptions }, runWithContext) => {
      // Single-process Chromium cannot create another context after the first one closes.
      const browser = await playwright.chromium.launch({ ...launchOptions, headless: true });
      try {
        await runWithContext(await browser.newContext());
      } finally {
        await browser.close();
      }
    },
  }) : base;

export const test = browserTest.extend<{ api: MockAPI; sessionUser: AdminUser | null; sessionLanguage: AppLanguage }>({
  sessionUser: [user, { option: true }],
  sessionLanguage: ["zh-CN", { option: true }],
  api: [async ({ context, page, sessionUser, sessionLanguage }, runScenario) => {
    const api = new MockAPI();
    for (const [key, json] of shellResponses()) {
      const [method, pathname] = key.split(" ");
      api.respond(method, pathname, json);
    }
    if (sessionUser) api.respond("GET", "/api/admin/auth/me", { user: sessionUser });
    await api.install(context);
    await page.clock.setFixedTime(new Date(fixedTime));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await context.addInitScript(({ sessionKey, languageKey, session, language, origin }) => {
      if (window.location.origin !== origin) return;
      if (session.user) window.sessionStorage.setItem(sessionKey, JSON.stringify(session));
      else window.sessionStorage.removeItem(sessionKey);
      window.localStorage.setItem(languageKey, language);
      window.localStorage.setItem(`${languageKey}.default-version`, "zh-CN-v1");
    }, { sessionKey: maasSessionStorageKey, languageKey: languageStorageKey, language: sessionLanguage, origin: frontendOrigin, session: { baseURL: apiOrigin, token: "ui-fixture-session", user: sessionUser, expiresAt: "2099-01-01T00:00:00Z" } });
    const pageErrors: string[] = [];
    context.on("page", opened => opened.on("pageerror", error => pageErrors.push(error.message)));
    page.on("pageerror", error => pageErrors.push(error.message));
    try {
      await runScenario(api);
    } finally {
      // Keep interception installed until every page and its requests are closed.
      await context.close();
      api.assertClean();
      expect(pageErrors, "Unexpected application errors").toEqual([]);
    }
  }, { auto: true }],
});
export { expect };

export function section(page: Page, title: string): Locator {
  const sections = page.locator("section.section");
  const labelled = sections.and(page.getByRole("region", { name: title, exact: true }));
  return labelled.or(sections.filter({ has: page.getByRole("heading", { name: title, exact: true }) }));
}
export async function openBilling(page: Page) {
  await page.goto("/billing");
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(section(page, "费用对账单").getByRole("combobox", { name: /^搜索(?:客户)?项目$/ })).toBeAttached();
}
export async function capture(page: Page, testInfo: TestInfo, subject: Locator, id: string, title: string, mode: "section" | "viewport" = "section") {
  testInfo.annotations.push({ type: "ui-capture", description: JSON.stringify({ id, title }) });
  if (process.env.TOKENHUB_UI_CAPTURE !== "1") return;
  await page.evaluate(() => document.fonts.ready);
  const image = testInfo.outputPath(`${id}.png`);
  if (mode === "viewport") {
    await page.screenshot({ path: image, fullPage: false, animations: "disabled", caret: "hide" });
  } else {
    const bounds = await subject.boundingBox();
    if (!bounds || bounds.height > page.viewportSize()!.height) {
      throw new Error("Capture long scrollable sections as named viewport segments instead of a clipped element image.");
    }
    await subject.scrollIntoViewIfNeeded();
    await subject.screenshot({ path: image, animations: "disabled", caret: "hide" });
  }
  await testInfo.attach(id, { path: image, contentType: "image/png" });
}

import type { Locator, Page } from "@playwright/test";
import type { PluginDescriptor } from "../../features/admin/core/types";
import { installConsistencyReads, installPersonalKeyReads } from "./fixtures/ui-consistency";
import { fixedTime, user } from "./fixtures/shell";
import { expect, test } from "./harness";
import { expectRowAction, expectSharedTable, expectTokenCss } from "./shared-layout";

const sizes = [
  { width: 1440, height: 1000 },
  { width: 1093, height: 650 },
  { width: 390, height: 844 },
];

async function verifyList(page: Page, row: Locator) {
  const list = row.locator('xpath=ancestor::*[@data-ui="data-list"][1]');
  const table = list.getByRole("table");
  const toolbar = list.locator(':scope > [data-ui="filter-bar"]');
  const actions = row.locator('td[data-column="actions"]');
  await expectSharedTable(table);
  await expect(table.getByRole("columnheader").last()).toHaveText("操作");
  await expect(actions.locator(":scope > [data-row-actions]")).toHaveCount(1);
  for (const viewport of sizes) {
    await page.setViewportSize(viewport);
    await expectTokenCss(toolbar, "column-gap", "--space-2");
    await expectTokenCss(toolbar, "padding-inline-start", "--space-4");
    await expectTokenCss(actions, "padding-inline-end", "--space-3");
    await expect(actions).toHaveCSS("text-align", "end");
    const controls = toolbar.locator('[data-ui="button"], select[data-ui="select"], input[data-ui="input"]');
    for (const control of await controls.all()) {
      const shell = control.locator('xpath=ancestor::*[@data-ui="input-shell"][1]');
      await expect(await shell.count() ? shell : control).toHaveCSS("height", "32px");
    }
    const buttons = actions.getByRole("button");
    expect(await buttons.count()).toBeGreaterThan(0);
    for (const button of await buttons.all()) {
      await expectRowAction(button);
      await expect(button).toHaveCSS("height", "28px");
    }
    const positions = await buttons.evaluateAll(elements => elements.map(button => button.getBoundingClientRect().top));
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(1);
    const [bounds, filters, scroller] = await Promise.all([
      list.boundingBox(), toolbar.boundingBox(), list.locator(".ui-table-scroll").boundingBox(),
    ]);
    expect(bounds!.width).toBeGreaterThan(viewport.width / 2);
    expect(filters!.width).toBeCloseTo(scroller!.width, 0);
    expect(Math.abs(scroller!.x - filters!.x)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
}

test("managed lists share a layout across admin screens and widths", async ({ api, page }) => {
  installConsistencyReads(api, ["api-keys", "plugins", "routes", "customer-reconciliation"]);
  const plugin = {
    id: "fixture.layout", name: "Fixture Layout Provider", version: "built-in", source: "built_in",
    status: "enabled", kinds: ["provider"], placements: [], capabilities: [],
  } satisfies PluginDescriptor;
  api.replaceResponse("GET", "/api/admin/plugins", { data: [plugin] });
  const job = { id: "layout-job", team_id: "consistency-customer", kind: "snapshot", status: "completed", created_at: fixedTime };
  api.replaceResponse("GET", "/api/admin/customer-reconciliation/jobs", { data: [job] });
  api.respond("GET", "/api/admin/customer-reconciliation/jobs/layout-job", {
    job, query: { from: "2026-08-01", to: "2026-09-01", timezone: "UTC" },
  });

  for (const [path, name] of [
    ["/api-keys/", "Synthetic Consistency Key"],
    ["/plugins/", plugin.name],
    ["/routes/", "ui-review-model"],
    ["/customer-reconciliation/", "Consistency Customer"],
  ]) {
    await test.step(path, async () => {
      await page.goto(path);
      const row = page.locator('[data-ui="data-list"] tbody tr').filter({ hasText: name });
      await verifyList(page, row);
    });
  }
});

for (const role of ["user", "consumer"] as const) {
  test.describe(`shared Key list for ${role}`, () => {
    test.use({ sessionUser: { ...user, role } });
    test("uses the same toolbar, table and action column at all widths", async ({ api, page }) => {
      installPersonalKeyReads(api);
      if (role === "consumer") api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0 });
      await page.goto("/api-keys/");
      await verifyList(page, page.getByRole("row").filter({ has: page.getByRole("cell", { name: "Personal Key 1", exact: true }) }));
    });
  });
}

test("managed Key list visual baseline on desktop and mobile", async ({ api, page }) => {
  test.skip(process.platform !== "linux" && process.platform !== "darwin", "Visual baselines are maintained on Linux and macOS.");
  installConsistencyReads(api, "api-keys");
  await page.goto("/api-keys/");
  if (process.platform === "linux") {
    // Playwright installs both fonts. Use the same faces on Ubuntu runners and in its container.
    await page.addStyleTag({
      content: '[data-ui="data-list"], [data-ui="data-list"] * { font-family: "Liberation Sans", "WenQuanYi Zen Hei", sans-serif !important; }',
    });
  }
  const list = page.getByRole("row").filter({ hasText: "Synthetic Consistency Key" }).locator('xpath=ancestor::*[@data-ui="data-list"][1]');
  for (const viewport of [sizes[0], sizes[2]]) {
    await page.setViewportSize(viewport);
    if (viewport.width === 390) {
      await list.locator(".ui-table-scroll").evaluate(scroller => { scroller.scrollLeft = scroller.scrollWidth; });
      await expect(list.getByRole("button", { name: "删除", exact: true })).toBeInViewport();
    }
    await expect(list).toHaveScreenshot(`key-list-${viewport.width}.png`, { maxDiffPixelRatio: 0.01 });
  }
});

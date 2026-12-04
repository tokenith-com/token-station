import { expect, test } from "./harness";
import { installConsistencyReads } from "./fixtures/ui-consistency";
import { inspectLayout } from "./ui-inspection";

const views = [
  "providers", "routing-policies", "projects", "api-keys", "teams", "user-model-access",
  "approvals", "quota-policies", "cost-centers", "monitors", "alerts", "alert-events",
  "alert-deliveries", "sqlite-backups", "announcements", "identity-providers",
] as const;

for (const view of views) {
  test(`resource list toolbar spacing for ${view}`, async ({ api, page }) => {
    installConsistencyReads(api, ["overview", "providers", "projects", "api-keys", "identity-providers"]);
    for (const path of [
      "resources/routing-policies", "resources/user-model-access", "resources/monitors",
      "resources/alert-rules", "alerts", "alert-deliveries", "sqlite/backups",
    ]) {
      api.respond("GET", `/api/admin/${path}`, { data: [] });
    }

    await page.goto(`/${view}/`);
    const toolbar = page.locator('.resource-table-pane > [data-ui="filter-bar"]');
    await expect(toolbar.getByRole("searchbox", { name: "搜索名称、ID、状态" })).toBeVisible();
    await expect(toolbar.locator(':scope > [data-ui="action-bar"]')).toBeVisible();

    for (const width of [1440, 1093, 390]) {
      await test.step(`${width}px viewport`, async () => {
        await page.setViewportSize({ width, height: 900 });
        expect(await inspectLayout(toolbar, width === 1440)).toEqual([]);
      });
    }
  });
}

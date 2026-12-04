import { filterNavItemByAccess, isNavParentItem, navGroupsForUser, navGroupsByRole } from "../../features/admin/core/navigation";
import { viewRoutes, type AppRole } from "../../features/admin/core/types";
import { expect, test } from "./harness";
import { user } from "./fixtures/shell";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { consumerOperator, ordinaryOperator, securityOperator, teamOperator } from "./fixtures/role-accounts";
import { inspectLayout, inspectSelectGeometry, inspectSummaryLayout, inspectTableFrames, inspectUI } from "./ui-inspection";
import { expectRefreshButton } from "./shared-layout";

const patrolAccounts = { admin: user, security: securityOperator, team_leader: teamOperator, user: ordinaryOperator, consumer: consumerOperator };
const resourceToolbarViews = new Set<keyof typeof viewRoutes>([
  "providers", "routing-policies", "projects", "api-keys", "teams", "user-model-access",
  "approvals", "quota-policies", "cost-centers", "monitors", "alerts", "alert-events",
  "alert-deliveries", "sqlite-backups", "announcements", "identity-providers",
]);

for (const role of Object.keys(navGroupsByRole) as AppRole[]) {
  const sessionUser = patrolAccounts[role];
  const groups = navGroupsForUser(sessionUser).map(group => ({
    title: group.title,
    leaves: group.items.flatMap(item => {
      const visible = filterNavItemByAccess(item, sessionUser);
      return visible ? (isNavParentItem(visible) ? visible.children : [visible]) : [];
    }),
  })).filter(group => group.leaves.length);
  const allViews = groups.flatMap(group => group.leaves.map(leaf => leaf.view)).sort();

  test.describe(`menu patrol for ${role}`, () => {
    test.use({ sessionUser });

    for (const group of groups) {
      test(group.title, async ({ page, api }) => {
        installMenuPatrolReads(api, sessionUser);
        await page.goto("/overview/");
        const sidebar = page.locator(".sidebar");
        await expect(sidebar).toBeVisible();
        for (const toggle of await sidebar.locator(".nav-title[aria-expanded='false']").all()) await toggle.click();
        for (const toggle of await sidebar.locator(".nav-parent[aria-expanded='false']").all()) await toggle.click();

        const entries = sidebar.locator("[data-console-view]");
        await expect.poll(() => entries.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-console-view")).sort()))
          .toEqual(allViews);
        if (role === "admin" && group === groups[0]) {
          expect(allViews).toEqual(expect.arrayContaining([...resourceToolbarViews]));
        }

        const panel = page.locator(".content-panel");
        const body = panel.locator(":scope > :not(.page-header)");
        const desktop = page.viewportSize()!;
        for (const leaf of group.leaves) {
          await test.step(leaf.view, async () => {
            const entry = sidebar.locator(`button[data-console-view="${leaf.view}"]`);
            await entry.click();
            await expect.poll(() => new URL(page.url()).pathname.replace(/\/$/, "")).toBe(viewRoutes[leaf.view]);
            await expect(entry).toHaveAttribute("aria-current", "page");
            await expect(body.locator(":is(table, h2, h3, [data-ui='button'], [data-ui='filter-bar'], [data-ui='empty-state']):visible").first()).toBeVisible();
            await page.waitForLoadState("networkidle");
            await expect(panel.locator('[aria-busy="true"]:visible')).toHaveCount(0);
            await expect(panel.locator('[data-ui="alert"][data-variant="error"]')).toHaveCount(0);
            const header = panel.locator(".page-context-header");
            if (leaf.view !== "playground") {
              await expect(header.locator(":scope > *")).toHaveCount(1);
              await expect(header.getByRole("navigation", { name: "当前位置" })).toBeVisible();
            }
            for (const refresh of await panel.getByRole("button", { name: "刷新", exact: true }).all()) {
              await expectRefreshButton(refresh);
            }
            await inspectUI(panel);
            expect.soft(await inspectTableFrames(panel, true), "Desktop lists must use one shared table frame").toEqual([]);
            if (role === "admin" && resourceToolbarViews.has(leaf.view)) {
              await test.step("Check the resource toolbar at desktop and laptop widths", async () => {
                const toolbar = panel.locator('.resource-table-pane > [data-ui="filter-bar"]');
                await expect(toolbar.getByRole("searchbox", { name: "搜索名称、ID、状态" })).toBeVisible();
                await expect(toolbar.locator(':scope > [data-ui="action-bar"]')).toBeVisible();
                expect.soft(await inspectLayout(toolbar, true), "Desktop resource controls must stay on one row").toEqual([]);
                await page.setViewportSize({ width: 1093, height: 900 });
                expect.soft(await inspectLayout(toolbar), "Laptop resource controls must fit and align").toEqual([]);
              });
            }
            await test.step("Check the same page at 390px", async () => {
              await page.setViewportSize({ width: 390, height: 844 });
              try {
                expect.soft(await inspectLayout(panel), "Mobile controls must fit and align").toEqual([]);
                expect.soft(await inspectSelectGeometry(panel), "Mobile select geometry must use shared styles").toEqual([]);
                expect.soft(await inspectSummaryLayout(panel), "Mobile summary cards must fit and align").toEqual([]);
                expect.soft(await inspectTableFrames(panel, true), "Mobile lists must use one shared table frame").toEqual([]);
              } finally {
                await page.setViewportSize(desktop);
              }
            });
          });
        }
      });
    }
  });
}

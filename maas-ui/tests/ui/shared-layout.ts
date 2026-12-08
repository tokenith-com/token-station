import type { Locator, Page } from "@playwright/test";
import { expect } from "./harness";

async function tokenCss(element: Locator, property: string, token: string) {
  return element.evaluate((target, { property, token }) => {
    // Resolve the theme token independently of the page styles affecting the target.
    const theme = target.closest("[data-theme]") ?? document.documentElement;
    const probe = document.createElement("div");
    probe.hidden = true;
    theme.append(probe);
    probe.style.setProperty(property, `var(${token})`);
    const value = getComputedStyle(probe).getPropertyValue(property);
    probe.remove();
    return value;
  }, { property, token });
}

export async function expectTokenCss(element: Locator, property: string, token: string) {
  await expect(element, `${property} must follow ${token}`).toHaveCSS(property, await tokenCss(element, property, token));
}

export async function expectRefreshButton(button: Locator) {
  await expect(button).toHaveAttribute("data-action", "refresh");
  await expect(button).toHaveAttribute("title", "刷新");
  await expect(button).toHaveText("");
  await expect(button.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  await expectTokenCss(button, "width", "--control-h-md");
  await expectTokenCss(button, "height", "--control-h-md");
}

function sharedParent(control: Locator, name: string) {
  return control.locator(`xpath=ancestor::*[@data-ui='${name}'][1]`);
}

async function expectSameParent(first: Locator, second: Locator, name: string) {
  await expect(sharedParent(first, name).and(sharedParent(second, name))).toHaveCount(1);
}

export async function expectFilterRow(mode: Locator, search: Locator, sameRow = true) {
  await expect(mode).toHaveAttribute("data-ui", "select");
  await expect(search).toHaveAttribute("data-ui", "input");
  await expectSameParent(mode, search, "filter-bar");
  if (!sameRow) return;
  const [select, input] = await Promise.all([mode.boundingBox(), search.boundingBox()]);
  expect(Math.abs(select!.y + select!.height / 2 - input!.y - input!.height / 2)).toBeLessThanOrEqual(1);
}

export async function expectCompactFilterGaps(toolbar: Locator, count: number) {
  const gap = parseFloat(await tokenCss(toolbar, "column-gap", "--space-2"));
  const fields = toolbar.locator(':scope > .ui-select, :scope > [data-ui="input-shell"], :scope > input[type="search"]');
  await expect(fields).toHaveCount(count);
  const bounds = await fields.evaluateAll(elements => elements.map(element => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return { left, right, center: (top + bottom) / 2 };
  }));
  let pairs = 0;
  for (let index = 1; index < bounds.length; index++) {
    const previous = bounds[index - 1];
    const current = bounds[index];
    if (Math.abs(previous.center - current.center) > 1) continue;
    const distance = Math.max(current.left - previous.right, previous.left - current.right);
    expect(Math.abs(distance - gap), `Filter gap between controls ${index} and ${index + 1} is ${distance}px, expected ${gap}px`).toBeLessThanOrEqual(1);
    pairs++;
  }
  expect(pairs, "At least two filters should share a row").toBeGreaterThan(0);
}

export async function expectFormActionRow(field: Locator, button: Locator, sameRow = true) {
  await expect(field).toHaveAttribute("data-ui", /^(input|select)$/);
  await expect(button).toHaveAttribute("data-ui", "button");
  const row = sharedParent(field, "form-action-row");
  await expectSameParent(field, button, "form-action-row");
  const gap = await tokenCss(row, "column-gap", "--space-4");
  await expect(row).toHaveCSS("column-gap", gap);
  if (!sameRow) return;
  const [input, action] = await Promise.all([field.boundingBox(), button.boundingBox()]);
  expect(Math.abs(input!.y + input!.height - action!.y - action!.height)).toBeLessThanOrEqual(1);
  const inlineGap = Math.max(action!.x - input!.x - input!.width, input!.x - action!.x - action!.width);
  expect(Math.abs(inlineGap - parseFloat(gap))).toBeLessThanOrEqual(1);
}

export async function expectMetricCard(card: Locator) {
  await expect(card).toHaveAttribute("data-ui", "metric-card");
  await Promise.all([
    expect(card).toHaveCSS("align-content", "start"),
    expect(card).toHaveCSS("min-block-size", /^(auto|0px)$/),
    expectTokenCss(card, "padding-block-start", "--space-2"),
    expectTokenCss(card, "padding-inline-start", "--space-3"),
    expectTokenCss(card.locator(".ui-metric-value"), "font-size", "--text-metric"),
  ]);
  const excess = await card.evaluate(element => {
    const tallestContent = Math.max(...Array.from(element.parentElement!.querySelectorAll(':scope > [data-ui="metric-card"]'), card => {
      const css = getComputedStyle(card);
      const slots = Array.from(card.children).filter(slot => slot.getBoundingClientRect().height > 0);
      const content = slots.reduce((height, slot) => height + slot.getBoundingClientRect().height, 0);
      const paddingAndBorder = [css.paddingTop, css.paddingBottom, css.borderTopWidth, css.borderBottomWidth]
        .reduce((total, length) => total + parseFloat(length), 0);
      return content + Math.max(0, slots.length - 1) * parseFloat(css.rowGap) + paddingAndBorder;
    }));
    return element.getBoundingClientRect().height - tallestContent;
  });
  expect(excess, "A metric card may stretch to its tallest peer's content").toBeLessThanOrEqual(1);
}

export async function expectRowAction(button: Locator) {
  const group = button.locator("xpath=ancestor::*[@data-row-actions][1]");
  const cell = button.locator("xpath=ancestor::td[@data-column='actions'][1]");
  await expect(group.and(cell.locator("[data-row-actions]"))).toHaveCount(1);
  await expect(button).toHaveAttribute("data-row-action", "");
  await expect(button).toHaveAttribute("data-variant", "ghost");
  await expectTokenCss(button, "height", "--control-h-sm");
  const [action, bounds] = await Promise.all([button.boundingBox(), cell.boundingBox()]);
  expect(action!.x).toBeGreaterThanOrEqual(bounds!.x - 1);
  expect(action!.x + action!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
}

export async function expectSharedTable(table: Locator) {
  await expect(table).toBeVisible();
  const frame = sharedParent(table, "data-table");
  await expect(frame.getByRole("region")).toBeVisible();
  const heading = table.getByRole("columnheader").first();
  await expect(heading).toHaveAttribute("scope", "col");
  await expectTokenCss(heading, "font-size", "--text-xs");
  await expectTokenCss(heading, "padding-block-start", "--space-2");
  const cell = table.locator("tbody td:not(.ui-table-empty)").first();
  if (await cell.count()) await expectTokenCss(cell, "padding-inline-start", "--space-3");
  const rows = await table.locator("tbody tr").evaluateAll(rows => rows.map(row => ({
    row: getComputedStyle(row).display,
    cells: Array.from(row.children, cell => getComputedStyle(cell).display),
  })));
  for (const row of rows) {
    expect(row.row).toBe("table-row");
    expect(row.cells.every(cell => cell === "table-cell")).toBe(true);
  }
}

export async function expectTableEmpty(table: Locator, title: string) {
  await expectSharedTable(table);
  const empty = table.locator("tbody td.ui-table-empty");
  await expect(empty.locator(".ui-empty-state")).toContainText(title);
  await expect(empty).toHaveAttribute("colspan", String(await table.getByRole("columnheader").count()));
  await expect(empty).toHaveCSS("text-align", "center");
}

// Theme switching lives in the appearance drawer now; keep one helper so the
// specs do not repeat the open/choose/close sequence.
export async function switchTheme(page: Page, theme: "浅色" | "深色" | "跟随系统") {
  const appearance = page.getByRole("button", { name: "外观设置", exact: true });
  if (!(await appearance.count())) {
    // Signed-out pages keep their own light/dark button; its label names the
    // theme it switches to, so read the current state instead of assuming.
    const isDark = await page.locator("[data-theme]").first().evaluate(node => node.getAttribute("data-theme") === "dark");
    const wantDark = theme === "深色";
    if (isDark === wantDark) return;
    await page.getByRole("button", { name: wantDark ? "切换到深色模式" : "切换到浅色模式", exact: true }).click();
    return;
  }
  await appearance.click();
  const drawer = page.getByRole("dialog", { name: "外观设置", exact: true });
  await drawer.getByRole("radiogroup", { name: "主题", exact: true }).getByRole("radio", { name: theme, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
}

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./harness";
import { inspectControlStyles, inspectFocus, inspectHover } from "./control-styles";

export const standardToolbars = '[data-ui="filter-bar"], [data-ui="action-bar"], [data-ui="modal-footer"]';
const legacyToolbars = [
  ".model-directory-toolbar",
  ".route-configuration-toolbar", ".provider-management-tabs", ".api-key-access-toolbar",
  ".personal-api-keys-toolbar", ".platform-accounts-toolbar", ".settings-tabs",
  ".billing-list-toolbar", ".billing-form-actions", ".billing-connector-toolbar",
  ".request-history-toolbar", ".request-filter-tabs", ".payment-actions",
  ".modal-actions", ".platform-account-dialog-actions",
].join(", ");

type LayoutRule = "control-height" | "control-center" | "control-too-tall" | "control-wrap" |
  "control-overflow" | "button-overflow" | "button-vertical" | "control-gap";

export async function inspectLayout(scope: Locator, requireDesktopSingleRow = false) {
  await scope.page().evaluate(() => document.fonts.ready);
  return scope.evaluate((root, { standardToolbars, legacyToolbars, requireDesktopSingleRow }) => {
    const controls = 'button, input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"]), select, [role="button"], [data-ui="input-shell"], [data-ui="tabs"]';
    const violations: string[] = [];
    const visible = (element: HTMLElement) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0;
    const describe = (element: HTMLElement) => {
      const selector = [element.localName, ...Array.from(element.classList, token => "." + token)].join("");
      const label = element.getAttribute("aria-label") ?? element.getAttribute("title") ?? element.textContent?.trim();
      return label ? selector + ' "' + label.replace(/\s+/g, " ").slice(0, 60) + '"' : selector;
    };
    const report = (rule: LayoutRule, detail: string, toolbar: HTMLElement | undefined, ...items: HTMLElement[]) => {
      violations.push(`${rule}: ${detail}${toolbar ? " in " + describe(toolbar) : ""} (${items.map(describe).join(" vs ")})`);
    };

    const textRects = (element: HTMLElement) => {
      const rects: DOMRect[][] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim() || !node.parentElement || !visible(node.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(Array.from(range.getClientRects()).filter(rect => rect.width > 0));
      }
      return rects;
    };
    const overlapsVertically = (a: DOMRect, b: DOMRect) => Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
    const wraps = (rects: DOMRect[]) => rects.some((a, index) => rects.slice(index + 1).some(b => !overlapsVertically(a, b)));

    const pageWidth = document.documentElement.scrollWidth;
    if (pageWidth > window.innerWidth + 1) violations.push(`page-overflow: ${pageWidth}px in a ${window.innerWidth}px viewport`);

    for (const button of root.querySelectorAll<HTMLElement>('button, [role="button"]')) {
      if (!visible(button)) continue;
      if (button.scrollWidth > button.clientWidth + 2) {
        report("button-overflow", `scrollWidth ${button.scrollWidth}px, clientWidth ${button.clientWidth}px`, undefined, button);
      }
      const computed = getComputedStyle(button);
      const glyphWidth = parseFloat(computed.fontSize) * 1.5;
      if (computed.writingMode !== "horizontal-tb" || textRects(button).some(rects =>
        wraps(rects) && rects.every(rect => rect.width <= glyphWidth))) {
        report("button-vertical", "text breaks into vertical fragments", undefined, button);
      }
    }

    const canvas = document.createElement("canvas").getContext("2d")!;
    const toolbarSelector = `${standardToolbars}, ${legacyToolbars}`;
    const toolbars = root.matches(toolbarSelector)
      ? [root as HTMLElement, ...root.querySelectorAll<HTMLElement>(toolbarSelector)]
      : root.querySelectorAll<HTMLElement>(toolbarSelector);
    for (const toolbar of toolbars) {
      if (!visible(toolbar)) continue;
      const toolbarBounds = toolbar.getBoundingClientRect();
      const singleRow = requireDesktopSingleRow && innerWidth >= 1280;
      if (toolbar.matches('.resource-table-pane > [data-ui="filter-bar"]')) {
        const gap = parseFloat(getComputedStyle(toolbar).getPropertyValue("--space-2"));
        const items = Array.from(toolbar.children).filter((item): item is HTMLElement => item instanceof HTMLElement && visible(item));
        const rows: Array<{ top: number; bottom: number; first: HTMLElement; last: HTMLElement }> = [];
        for (const item of items) {
          const bounds = item.getBoundingClientRect();
          const row = rows.at(-1);
          if (!row || bounds.top >= row.bottom) {
            rows.push({ top: bounds.top, bottom: bounds.bottom, first: item, last: item });
            continue;
          }
          const previous = row.last.getBoundingClientRect();
          const distance = Math.max(bounds.left - previous.right, previous.left - bounds.right);
          if (Math.abs(distance - gap) > 1) {
            report("control-gap", `${distance.toFixed(2)}px inline gap, expected ${gap}px`, toolbar, row.last, item);
          }
          row.top = Math.min(row.top, bounds.top);
          row.bottom = Math.max(row.bottom, bounds.bottom);
          row.last = item;
        }
        for (let index = 1; index < rows.length; index++) {
          const previous = rows[index - 1];
          const row = rows[index];
          const distance = row.top - previous.bottom;
          if (Math.abs(distance - gap) > 1) {
            report("control-gap", `${distance.toFixed(2)}px row gap, expected ${gap}px`, toolbar, previous.last, row.first);
          }
        }
      }
      const members = Array.from(toolbar.querySelectorAll<HTMLElement>(controls)).filter(element => {
        const composite = element.parentElement?.closest('[data-ui="input-shell"], [data-ui="tabs"]');
        return visible(element) && (!composite || composite === toolbar || !toolbar.contains(composite));
      });
      for (const [index, element] of members.entries()) {
        const bounds = element.getBoundingClientRect();
        const css = getComputedStyle(element);
        const rects = element instanceof HTMLButtonElement || element.getAttribute("role") === "button" ? textRects(element).flat() : [];
        if (bounds.height > 44) report("control-too-tall", `${bounds.height}px high`, toolbar, element);
        if (wraps(rects)) report("control-wrap", "multiline text", toolbar, element);
        let textOverflows = rects.some(rect => rect.right > bounds.right + 2 || rect.left < bounds.left - 2);
        if (element instanceof HTMLSelectElement) {
          canvas.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
          const width = canvas.measureText(element.selectedOptions[0]?.text ?? "").width;
          textOverflows = width > element.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) + 2;
        }
        const outsideToolbar = bounds.left < toolbarBounds.left - 2 || bounds.right > toolbarBounds.right + 2;
        if (outsideToolbar || textOverflows || (element instanceof HTMLButtonElement && element.scrollWidth > element.clientWidth + 2)) {
          report("control-overflow", "horizontal content overflow", toolbar, element);
        }
        for (const peer of members.slice(index + 1)) {
          const other = peer.getBoundingClientRect();
          // Wrapped rows have disjoint vertical bounds. Check every pair on the same row.
          if ((!singleRow && !overlapsVertically(bounds, other)) || element.contains(peer) || peer.contains(element)) continue;
          const heightDifference = Math.abs(bounds.height - other.height);
          const centerDifference = Math.abs((bounds.top + bounds.bottom - other.top - other.bottom) / 2);
          if (heightDifference > 1) report("control-height", `${heightDifference.toFixed(2)}px difference`, toolbar, element, peer);
          if (centerDifference > 1) report("control-center", `${centerDifference.toFixed(2)}px difference`, toolbar, element, peer);
        }
      }
    }
    return violations;
  }, { standardToolbars, legacyToolbars, requireDesktopSingleRow });
}

export async function inspectSelectGeometry(scope: Locator) {
  return scope.locator(".ui-select:visible").evaluateAll(wrappers => wrappers.flatMap(wrapper => {
    const select = wrapper.querySelector("select");
    const arrow = wrapper.querySelector(".ui-select-arrow");
    if (!select || !arrow) return ["Select wrapper must contain a select and arrow"];
    const box = select.getBoundingClientRect();
    const frame = wrapper.getBoundingClientRect();
    const icon = arrow.getBoundingClientRect();
    const endGap = getComputedStyle(select).direction === "rtl" ? icon.left - box.left : box.right - icon.right;
    const style = getComputedStyle(wrapper);
    const wrapperFits = Math.abs(box.left - frame.left) <= 1 && Math.abs(box.width - frame.width) <= 1 &&
      Math.abs(box.top - frame.top) <= 1 && Math.abs(box.height - frame.height) <= 1 &&
      style.backgroundColor === "rgba(0, 0, 0, 0)" && style.borderTopWidth === "0px" && style.padding === "0px";
    const arrowFits = icon.left > box.left && icon.right < box.right && icon.top > box.top && icon.bottom < box.bottom &&
      Math.abs(endGap - parseFloat(style.getPropertyValue("--space-2"))) <= 1 && Math.abs(icon.top + icon.height / 2 - box.top - box.height / 2) <= 1;
    return wrapperFits && arrowFits ? [] : [select.labels?.[0]?.textContent ?? select.getAttribute("aria-label") ?? select.outerHTML];
  }));
}

export async function inspectFormRows(scope: Locator) {
  return scope.evaluate(root => {
    const grids = new Map<Element, { control: HTMLElement; item: Element; bounds: DOMRect }[]>();
    const selector = "input:not([type=hidden], [type=checkbox], [type=radio], [type=file], [type=range]), select, textarea";
    for (const control of root.querySelectorAll<HTMLElement>(selector)) {
      const bounds = control.getBoundingClientRect();
      if (!control.checkVisibility() || bounds.height === 0 || bounds.width === 0) continue;
      for (let item: Element = control; item.parentElement && root.contains(item.parentElement); item = item.parentElement) {
        const grid = item.parentElement;
        const css = getComputedStyle(grid);
        if (!css.display.includes("grid") || css.gridTemplateColumns.split(" ").length < 2) continue;
        const fields = grids.get(grid) ?? [];
        fields.push({ control, item, bounds });
        grids.set(grid, fields);
        break;
      }
    }

    const violations: string[] = [];
    const label = (control: HTMLElement) => control.getAttribute("aria-label") ??
      control.closest("label")?.textContent?.trim() ?? control.getAttribute("name") ?? control.localName;
    for (const fields of grids.values()) {
      for (const [index, left] of fields.entries()) {
        for (const right of fields.slice(index + 1)) {
          if (left.item === right.item) continue;
          const [a, b] = [left.bounds, right.bounds];
          if (Math.min(a.right, b.right) > Math.max(a.left, b.left) ||
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 1) continue;
          const difference = Math.abs(a.height - b.height);
          if (difference > 1) {
            violations.push(`${label(left.control)} / ${label(right.control)}: ${difference.toFixed(2)}px height difference`);
          }
        }
      }
    }
    return violations;
  });
}

export async function inspectDialogScroll(page: Page) {
  return page.locator('[role="dialog"]:visible').evaluateAll(dialogs => {
    const violations: string[] = [];
    for (const dialog of dialogs) {
      const scrollable = new Set([dialog, ...dialog.querySelectorAll("*")].filter(element =>
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        element.clientHeight > 0 && element.getBoundingClientRect().width > 0 &&
        /^(auto|scroll)$/.test(getComputedStyle(element).overflowY) &&
        element.scrollHeight > element.clientHeight + 2));
      const describe = (element: Element) => element.tagName.toLowerCase() +
        [...element.classList].map(name => "." + name).join("");
      for (const scroller of scrollable) {
        for (let ancestor = scroller.parentElement; ancestor && dialog.contains(ancestor); ancestor = ancestor.parentElement) {
          if (scrollable.has(ancestor)) violations.push(`${describe(dialog)}: ${describe(scroller)} scrolls inside ${describe(ancestor)}`);
        }
      }
    }
    return violations;
  });
}

export async function inspectTableFrames(scope: Locator, listCardsOnly = false) {
  const selector = listCardsOnly ? '.list-card [data-ui="data-table"]:visible' : '[data-ui="data-table"]:visible';
  return scope.locator(selector).evaluateAll(tables => {
    const issues: string[] = [];
    for (const table of tables) {
      const label = table.querySelector("[aria-label]")?.getAttribute("aria-label");
      const frames: Element[] = [];
      for (let ancestor: Element | null = table; ancestor && !ancestor.matches(".content-panel"); ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if ([style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].every(width => width === "1px")) {
          frames.push(ancestor);
        }
      }
      if (frames.length !== 1) issues.push(`${label}: expected one 1px card frame, found ${frames.length}`);
      if (frames[0] !== table) {
        const style = getComputedStyle(table);
        if (style.borderTopWidth !== "0px" || style.borderRadius !== "0px" || style.boxShadow !== "none") {
          issues.push(`${label}: a table inside a card must be flush with its frame`);
        }
      }
      const list = table.parentElement;
      if (!list?.matches('[data-ui="data-list"]')) continue;
      const toolbar = list.querySelector(':scope > [data-ui="filter-bar"]');
      if (toolbar) {
        const style = getComputedStyle(toolbar);
        if (style.columnGap !== style.getPropertyValue("--space-2").trim()) {
          issues.push(`${label}: list filter spacing must use --space-2`);
        }
      }
      for (const cell of table.querySelectorAll('tbody td[data-column="actions"]')) {
        const bounds = cell.getBoundingClientRect();
        const group = cell.querySelector(':scope > [data-row-actions]');
        if (!group) {
          issues.push(`${label}: action cell must use the shared action group`);
          continue;
        }
        for (const action of group.querySelectorAll("[data-row-action]")) {
          const box = action.getBoundingClientRect();
          if (box.width > 0 && (box.left < bounds.left - 1 || box.right > bounds.right + 1)) {
            issues.push(`${label}: ${action.getAttribute("aria-label") || action.textContent?.trim()} extends outside its action cell`);
          }
        }
      }
    }
    return issues;
  });
}

export async function inspectDialogSections(dialog: Locator) {
  return dialog.evaluate(root => {
    const candidates = root.querySelectorAll("section, details, article, fieldset, dl, ul, ol, div[class]");
    const interactive = 'button, .tag-select, [role="button"], [role="listbox"], [role="radiogroup"], [data-ui="select"], [data-ui="input-shell"], [data-ui="alert"], [data-ui="tabs"], [data-ui="segmented-tabs"]';
    return [...candidates].flatMap(element => {
      if (!element.checkVisibility({ visibilityProperty: true }) || element.closest(interactive)) return [];
      const style = getComputedStyle(element);
      const framed = parseFloat(style.borderLeftWidth) > 0 && parseFloat(style.borderRightWidth) > 0;
      const filled = style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.backgroundImage !== "none";
      if (framed || style.boxShadow !== "none" || (filled && parseFloat(style.borderTopLeftRadius) > 0)) {
        return [`${element.localName}.${[...element.classList].join(".")}`];
      }
      return [];
    });
  });
}

async function expectDialogLayout(dialog: Locator, mustScroll: boolean) {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const result = await dialog.evaluate(element => {
    const shell = element.getBoundingClientRect();
    const header = element.querySelector<HTMLElement>(":scope > :is(header, .modal-header)")!;
    const body = element.querySelector<HTMLElement>(":scope > :is(.modal-body, .modal-scroll-body, .ui-modal-content)")!;
    const footer = element.querySelector<HTMLElement>(':scope > :is(footer, .modal-actions, [data-ui="modal-footer"])')!;
    const buttons = [...footer.querySelectorAll("button")].filter(button => button.checkVisibility());
    const positions = buttons.map(button => button.getBoundingClientRect());
    const gaps = positions.flatMap((rect, index) => positions.slice(index + 1)
      .filter(peer => Math.min(rect.bottom, peer.bottom) > Math.max(rect.top, peer.top))
      .map(peer => Math.max(Math.abs(rect.top - peer.top), Math.abs(rect.bottom - peer.bottom))));
    const headerTop = header.getBoundingClientRect().top;
    const footerBottom = footer.getBoundingClientRect().bottom;
    const initialScroll = body.scrollTop;
    body.scrollTop = 0;
    body.scrollTop = body.scrollHeight;
    const scrollDistance = body.scrollTop;
    const frameMovement = Math.max(Math.abs(headerTop - header.getBoundingClientRect().top),
      Math.abs(footerBottom - footer.getBoundingClientRect().bottom));
    body.scrollTop = initialScroll;
    return {
      controls: positions.length,
      maxButtonGap: Math.max(0, ...gaps),
      frameMovement, scrollDistance,
      shellOverflow: getComputedStyle(element).overflowY,
      bodyOverflow: getComputedStyle(body).overflowY,
      containment: getComputedStyle(body).overscrollBehaviorY,
      inViewport: shell.top >= -1 && shell.bottom <= innerHeight + 1 &&
        headerTop >= shell.top - 1 && footerBottom <= shell.bottom + 1 &&
        positions.every(rect => rect.top >= shell.top - 1 && rect.bottom <= shell.bottom + 1),
    };
  });
  expect(result).toMatchObject({ shellOverflow: "hidden", bodyOverflow: "auto", containment: "contain", inViewport: true });
  expect(result.controls).toBeGreaterThan(0);
  expect(result.frameMovement, "Header and footer must stay fixed while the body scrolls").toBeLessThanOrEqual(1);
  expect(result.maxButtonGap, "Footer buttons on the same row must align within 1px").toBeLessThanOrEqual(1);
  if (mustScroll) expect(result.scrollDistance, "Long fixture content must scroll").toBeGreaterThan(2);
}

export async function inspectSummaryLayout(scope: Locator) {
  return scope.evaluate(root => {
    const issues: string[] = [];
    const visible = (element: Element) => element.getBoundingClientRect().width > 0 &&
      element.checkVisibility({ visibilityProperty: true });
    const size = (value: string) => Number.parseFloat(value) || 0;
    const near = (actual: number, expected: number) => Math.abs(actual - expected) <= 1;
    const markers = '[data-ui="summary-grid"], [data-ui="metric-grid"], [data-ui="summary-panel"], [data-ui="workspace-panel"][data-stack]';
    for (const section of root.querySelectorAll<HTMLElement>(markers)) {
      if (!visible(section)) continue;
      const name = section.getAttribute("aria-label") ?? section.dataset.ui;
      if (section.scrollWidth > section.clientWidth + 1) issues.push(`${name}: content overflows the section`);
      const css = getComputedStyle(section);
      const token = section.dataset.ui === "summary-panel" || section.dataset.ui === "metric-grid" ? "--space-3" : "--space-4";
      if (!near(size(css.rowGap), size(css.getPropertyValue(token)))) issues.push(`${name}: row gap must follow ${token}`);
      const heading = section.querySelector(":scope > header h2, :scope > header h3");
      if (heading && !near(size(getComputedStyle(heading).fontSize), size(css.getPropertyValue("--text-md")))) {
        // Font tokens may be calc() expressions. Compare against the inherited
        // token as resolved by the browser for the same heading.
        const probe = document.createElement("span");
        probe.style.fontSize = "var(--text-md)";
        heading.append(probe);
        const matches = near(size(getComputedStyle(heading).fontSize), size(getComputedStyle(probe).fontSize));
        probe.remove();
        if (!matches) issues.push(`${name}: section title must use --text-md`);
      }
      if (section.dataset.ui === "summary-grid" && section.dataset.layout === "cards") {
        const rows = new Map<number, { bounds: DOMRect; wide: boolean }[]>();
        for (const card of section.querySelectorAll<HTMLElement>(':scope > [data-ui="summary-panel"]:not([data-align-start])')) {
          if (!visible(card)) continue;
          const bounds = card.getBoundingClientRect();
          const rowTop = bounds.top - size(getComputedStyle(card).marginTop);
          const row = rows.get(rowTop) ?? [];
          row.push({ bounds, wide: card.hasAttribute("data-wide") });
          rows.set(rowTop, row);
        }
        for (const row of rows.values()) {
          const first = row[0].bounds;
          if (row.some(({ bounds }) => !near(bounds.top, first.top) || !near(bounds.bottom, first.bottom))) {
            issues.push(`${name}: summary panels in the same row must align at the top and bottom`);
          }
          const regular = row.filter(card => !card.wide);
          if (regular.some(({ bounds }) => !near(bounds.width, regular[0].bounds.width))) {
            issues.push(`${name}: summary panels in the same row must use equal-width columns`);
          }
        }
      }
      if (section.dataset.ui !== "metric-grid") continue;
      const rows = new Map<number, { height: number; content: number }[]>();
      for (const card of section.querySelectorAll<HTMLElement>(':scope > [data-ui="metric-card"]')) {
        if (!visible(card)) continue;
        const { top, height } = card.getBoundingClientRect();
        const style = getComputedStyle(card);
        const slots = [...card.children].filter(visible);
        const content = slots.reduce((sum, slot) => sum + slot.getBoundingClientRect().height, 0)
          + Math.max(0, slots.length - 1) * size(style.rowGap)
          + size(style.paddingTop) + size(style.paddingBottom) + size(style.borderTopWidth) + size(style.borderBottomWidth);
        const row = rows.get(top) ?? [];
        row.push({ height, content });
        rows.set(top, row);
      }
      for (const row of rows.values()) {
        const tallestContent = Math.max(...row.map(card => card.content));
        if (row.some(card => !near(card.height, tallestContent))) issues.push(`${name}: metric card heights must follow the row content`);
      }
    }
    return issues;
  });
}

export async function inspectUI(scope: Locator, options: { singleRow?: boolean; formRows?: boolean; dialog?: "contained" | "scrolling" } = {}) {
  const page = scope.page();
  await expect(scope).toBeVisible();
  await test.step("Inspect layout, controls, scrolling, focus, and hover", async () => {
    expect.soft(await inspectLayout(scope, options.singleRow ?? false), "Visible controls must fit and align").toEqual([]);
    expect.soft(await inspectSummaryLayout(scope), "Summary sections must fit and follow shared spacing and typography").toEqual([]);
    expect.soft(await inspectSelectGeometry(scope), "Select arrows must stay centered inside the right edge").toEqual([]);
    expect.soft(await inspectControlStyles(scope), "Visible controls and form typography must use shared styles").toEqual([]);
    expect.soft(await inspectDialogScroll(page), "Dialogs must not have nested vertical scroll containers").toEqual([]);
    if (options.dialog || options.formRows) {
      expect(await inspectFormRows(scope), "Controls on the same form row must match heights within 1px").toEqual([]);
    }
    if (options.dialog) {
      expect.soft(await inspectDialogSections(scope), "Dialog sections must have no nested card frames").toEqual([]);
      await expectDialogLayout(scope, options.dialog === "scrolling");
    }
    await test.step("Focus representative plain and composite fields", async () => {
      expect.soft(await inspectFocus(scope), "Focused fields must have exactly one focus frame").toEqual([]);
    });
    await test.step("Hover representative button variants", async () => {
      expect.soft(await inspectHover(scope), "Hovered buttons must keep visible text and the correct surface").toEqual([]);
    });
  });
}

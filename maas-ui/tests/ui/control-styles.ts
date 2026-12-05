import type { Locator } from "@playwright/test";

const singleLineInput = 'input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="image"], [type="button"], [type="submit"], [type="reset"])';
const inputShell = '[data-ui="input-shell"], .tag-select__control';
const focusableField = `:is(${singleLineInput}, textarea):enabled:visible`;
const variantSelectors = {
  primary: '[data-variant="primary"], .button, .primary-button',
  secondary: '[data-variant="secondary"], .secondary-button',
  ghost: '[data-variant="ghost"], .text-button, .quick-access-text-button',
  danger: '[data-variant="danger"], .danger-button, .danger-confirm',
};

export async function inspectControlStyles(scope: Locator) {
  return scope.evaluate(async (root, { singleLineInput, inputShell }) => {
    const transitions = root.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map(animation => animation.finished));
    const violations: string[] = [];
    const visible = (element: HTMLElement) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0;
    const tokens = getComputedStyle(root.closest("[data-theme]") ?? document.documentElement);
    const length = (token: string) => tokens.getPropertyValue(token).trim();
    const name = (element: HTMLElement) => `${element.tagName} ${element.getAttribute("aria-label") || element.className || element.textContent?.trim().slice(0, 50) || ""}`;
    const palette = document.createElement("span");
    palette.hidden = true;
    root.append(palette);
    const tokenColor = (token: string) => {
      palette.style.color = `var(${token})`;
      return getComputedStyle(palette).color;
    };
    const surface = tokenColor("--surface");
    const ink = tokenColor("--ink");
    const placeholderColor = tokenColor("--placeholder");
    const accentFill = tokenColor("--accent-fill");
    const accentFillInk = tokenColor("--accent-fill-ink");
    const infoText = tokenColor("--status-info-text");
    palette.remove();

    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const brightness = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
      return (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255;
    };
    const inkBrightness = brightness(ink);
    const surfaceBrightness = brightness(surface);
    const muted = (color: string, difference: number) => {
      const foreground = brightness(color);
      return Math.abs(foreground - inkBrightness) >= difference &&
        Math.abs(foreground - surfaceBrightness) < Math.abs(inkBrightness - surfaceBrightness);
    };
    const checkHeight = (control: HTMLElement, kind: string, expected: number[]) => {
      const height = control.getBoundingClientRect().height;
      if (!expected.some(option => Math.abs(height - option) <= 1)) {
        violations.push(`${name(control)} ${kind} height: ${height}px, expected ${expected.join(" or ")}px`);
      }
    };

    const inputs = root.querySelectorAll<HTMLElement>(`${singleLineInput}, select, textarea`);
    for (const input of inputs) {
      if (!visible(input)) continue;
      const control = input.closest<HTMLElement>(inputShell) ?? input;
      const css = getComputedStyle(control);
      if (css.backgroundColor !== surface) {
        violations.push(`${name(control)} input surface: ${css.backgroundColor}, expected --surface (${surface})`);
      }
      if (!input.matches("textarea")) {
        const compact = control.closest('[data-ui="pagination"]') || input.dataset.size === "sm";
        checkHeight(control, "field", [parseFloat(css.getPropertyValue(compact ? "--control-h-sm" : "--control-h-md"))]);
      }
      if (input.hasAttribute("placeholder")) {
        const placeholder = getComputedStyle(input, "::placeholder");
        if (placeholder.color !== placeholderColor || placeholder.opacity !== "1" || !muted(placeholder.color, 0.2)) {
          violations.push(`${name(input)} placeholder must use a visibly muted token, got ${placeholder.color}`);
        }
      }
    }

    for (const button of root.querySelectorAll<HTMLElement>('button:not(.global-usage-bar), a.button, a.secondary-button')) {
      if (!visible(button)) continue;
      const css = getComputedStyle(button);
      const radius = [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius];
      const roundIcon = button.clientHeight === button.clientWidth &&
        (button.querySelector(".console-topbar-avatar") || (!button.textContent?.trim() && button.matches('[role="switch"], [aria-pressed]')));
      if ((!roundIcon && radius.includes(length("--radius-pill"))) || parseFloat(css.fontSize) < parseFloat(length("--text-xs"))) {
        violations.push(`${name(button)} button style: radius ${css.borderRadius}, size ${css.fontSize}`);
      }
      const selectedTabColor = css.backgroundColor === accentFill ? accentFillInk : infoText;
      if (button.matches('[data-ui="tab"]:is([aria-selected="true"], [aria-pressed="true"])') &&
          (css.color !== selectedTabColor || css.borderRadius !== length("--radius-sm"))) {
        violations.push(`${name(button)} selected tab: color ${css.color}, radius ${css.borderRadius}`);
      }
      if (button.matches('[data-ui="tab"], [data-ui="button"], .button, .primary-button, .secondary-button, .text-button, .quick-access-text-button, .danger-button, .danger-confirm, .icon-button')) {
        const compact = button.dataset.size === "sm" || button.closest('td, [data-ui="pagination"]') ||
          button.matches(".button.compact, .icon-button, .danger-button");
        const heightToken = button.matches('[data-ui="tab"]') || !compact ? "--control-h-md" : "--control-h-sm";
        checkHeight(button, "button", [parseFloat(css.getPropertyValue(heightToken))]);
      }
    }

    for (const tabs of root.querySelectorAll<HTMLElement>('[data-ui="tabs"]:not([aria-orientation="vertical"], [data-variant="workspace"])')) {
      if (visible(tabs)) checkHeight(tabs, "tab list", [parseFloat(getComputedStyle(tabs).getPropertyValue("--control-h-md"))]);
    }

    for (const summary of root.querySelectorAll<HTMLElement>("details > summary")) {
      if (!visible(summary)) continue;
      if (getComputedStyle(summary).listStyleType !== "none" ||
          getComputedStyle(summary, "::marker").content !== '""' ||
          getComputedStyle(summary, "::before").content === "none") {
        violations.push(`${name(summary)} still uses the native disclosure marker`);
      }
    }

    if (root.closest('[role="dialog"], dialog, form, [data-ui="form-field"]')) {
      const typography = [
        { role: "section title", selector: "h3, details > summary:not(.ui-summary-help), legend", size: "--text-md" },
        { role: "field label", selector: 'label:not([data-ui="input-shell"]), .field > span:first-child:not([data-ui="input-shell"])', size: "--text-sm" },
        { role: "field help", selector: "small, .field-help, .ui-field-help, details > summary.ui-summary-help", size: "--text-xs", mutedText: true },
      ];
      for (const { role, selector, size, mutedText } of typography) {
        for (const element of root.querySelectorAll<HTMLElement>(selector)) {
          if (!visible(element) || !element.textContent?.trim() || element.closest('button, [role="switch"]')) continue;
          const css = getComputedStyle(element);
          if (css.fontSize !== length(size) || (mutedText && !muted(css.color, 0.1))) {
            violations.push(`${name(element)} ${role}: expected ${size}${mutedText ? " and muted color" : ""}, got ${css.fontSize} / ${css.color}`);
          }
        }
      }
    }
    return violations;
  }, { singleLineInput, inputShell });
}

export async function inspectFocus(scope: Locator) {
  const violations: string[] = [];
  const ordinary = scope.locator(`${focusableField}:not(:is(${inputShell}) *)`).first();
  const shellFields = scope.locator(`[data-ui="input-shell"] ${focusableField}`);
  const search = shellFields.and(scope.locator('input[type="search"]')).first();
  const tagPicker = scope.locator(`.tag-select__control ${focusableField}`).first();
  for (const field of [ordinary, await search.count() ? search : shellFields.first(), tagPicker]) {
    if (await field.count() === 0) continue;
    await field.focus();
    const failed = await field.evaluate((element, inputShell) => {
      const label = element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.outerHTML.slice(0, 100);
      const outer = element.closest(inputShell);
      const inner = getComputedStyle(element);
      const frame = getComputedStyle(outer ?? element);
      const violations = [];
      if (!element.matches(":focus")) violations.push(`${label}: could not focus the field`);
      if (frame.outlineStyle === "none" || parseFloat(frame.outlineWidth) < 1 || frame.borderRadius !== "8px") {
        violations.push(`${label}: expected an 8px radius and a visible outer focus ring, got ${frame.borderRadius} / ${frame.outlineStyle} ${frame.outlineWidth}`);
      }
      if (outer && (!outer.matches(":focus-within") || inner.borderWidth !== "0px" || inner.outlineStyle !== "none" ||
          inner.boxShadow !== "none" || inner.backgroundColor !== "rgba(0, 0, 0, 0)" || inner.borderRadius !== "0px")) {
        violations.push(`${label}: focused input draws a second frame (border ${inner.borderWidth}, outline ${inner.outlineStyle})`);
      }
      return violations;
    }, inputShell);
    violations.push(...failed);
    await field.blur();
  }
  return violations;
}

export async function inspectHover(scope: Locator) {
  const violations: string[] = [];
  const tokens = {
    primary: "--accent-fill-hover", secondary: "--surface-3", ghost: "--accent-weak", danger: "--danger-solid-hover",
  };
  for (const variant of Object.keys(variantSelectors) as (keyof typeof variantSelectors)[]) {
    const button = scope.locator(`:is(button:enabled, a):not([aria-disabled="true"]):is(${variantSelectors[variant]}):visible`).first();
    if (await button.count() === 0) continue;
    await scope.page().mouse.move(0, 0);
    await button.evaluate(element => {
      element.addEventListener("pointerenter", event => {
        if (event.isTrusted) element.setAttribute("data-test-pointer-entered", "");
      }, { once: true });
    });
    await button.hover();
    const colors = await button.evaluate(async (element, token) => {
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgba = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return { rgb: [r, g, b], alpha: a / 255 };
      };
      const composite = (foreground: ReturnType<typeof rgba>, background: number[]) =>
        foreground.rgb.map((value, channel) => value * foreground.alpha + background[channel] * (1 - foreground.alpha));
      const luminance = (rgb: number[]) => rgb.map(value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, channel) => sum + value * [0.2126, 0.7152, 0.0722][channel], 0);

      const css = getComputedStyle(element);
      // Reading the style starts any CSS transition from the real pointer movement.
      void css.backgroundColor;
      await Promise.allSettled(element.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished));
      const background = rgba(css.backgroundColor);
      const layers = [];
      let opacity = 1;
      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        opacity *= Number(style.opacity);
        if (ancestor === element) continue;
        layers.unshift(rgba(style.backgroundColor));
      }
      const backdrop = layers.reduce((behind, layer) => composite(layer, behind), [255, 255, 255]);
      const fill = composite({ ...background, alpha: background.alpha * opacity }, backdrop);
      const contrastWith = (foreground: string, behind = fill, textOpacity = opacity) => {
        const text = rgba(foreground);
        const painted = composite({ ...text, alpha: text.alpha * textOpacity }, behind);
        const levels = [luminance(behind), luminance(painted)].sort((a, b) => b - a);
        return (levels[0] + 0.05) / (levels[1] + 0.05);
      };
      const contrasts = [];
      const textWalker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
        const parent = node.parentElement;
        if (!node.textContent?.trim() || !parent?.checkVisibility()) continue;
        const textLayers = [];
        for (let ancestor: HTMLElement | null = parent; ancestor && ancestor !== element; ancestor = ancestor.parentElement) {
          textLayers.unshift(getComputedStyle(ancestor));
        }
        let behind = fill;
        let textOpacity = opacity;
        for (const style of textLayers) {
          textOpacity *= Number(style.opacity);
          const layer = rgba(style.backgroundColor);
          behind = composite({ ...layer, alpha: layer.alpha * textOpacity }, behind);
        }
        contrasts.push(contrastWith(getComputedStyle(parent).color, behind, textOpacity));
      }
      const sample = document.createElement("span");
      sample.hidden = true;
      const destructiveGhost = element.matches('.text-button.danger, [data-row-action][data-tone="danger"]');
      sample.style.backgroundColor = `var(${destructiveGhost ? "--danger-weak" : token})`;
      element.parentElement!.append(sample);
      const expected = getComputedStyle(sample).backgroundColor;
      sample.remove();
      const hovered = element.hasAttribute("data-test-pointer-entered");
      element.removeAttribute("data-test-pointer-entered");
      return {
        label: element.getAttribute("aria-label") || element.textContent?.trim().slice(0, 60) || element.className,
        hovered, actual: css.backgroundColor, expected,
        opaque: background.alpha * opacity === 1, white: background.rgb.every(channel => channel === 255),
        contrast: contrasts.length ? Math.min(...contrasts) : contrastWith(css.color),
      };
    }, tokens[variant]);
    if (!colors.hovered || colors.contrast < 4.5 || (variant === "primary" && (!colors.opaque || colors.white)) ||
        colors.actual !== colors.expected) {
      violations.push(`${variant} button "${colors.label}" hover: contrast ${colors.contrast.toFixed(2)}:1, background ${colors.actual}, expected ${colors.expected}, pointer hover ${colors.hovered}`);
    }
  }
  await scope.page().mouse.move(0, 0);
  return violations;
}

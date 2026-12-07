import { readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
const sourceRoots = ["app", "components", "features", "lib"];
const globalStyles = "app/globals.css";
const tokenStyles = "app/styles/tokens.css";
const sharedUiRoot = "components/ui/";
const stylesheet = /\.(?:css|less|sass|scss|styl)$/i;
const sourceFile = /\.[cm]?[jt]sx?$/i;
const nativeInputTypes = new Set(["checkbox", "radio", "file", "hidden", "range"]);
const buttonSelector = /(?:^|[,(]\s*)button\b|\.(?:[\w-]*[-_])?(?:button|btn)(?![\w])|\[(?:role|data-ui)\s*=\s*["']?(?:button|tab)["'\]\s]/i;
const inputSelector = /(?:^|[,(]\s*)(?:input|textarea|select)\b|\.(?:[\w-]*[-_])?(?:input|textarea|select|search-box)(?:-shell|__control)?(?![\w-])|\[data-ui\s*=\s*["']?(?:input|textarea|select)\b/i;
const rawColor = /(?<![\w#])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![\w-])|\b(?:rgba?|hsla?)\(/gi;
const paginationClass = /(?:^|[\s_-])(?:pagination|paging|pager|page-(?:size|buttons|controls|numbers|links))(?=$|[\s_-])/i;
const tableWrapClass = /(?<![\w-])(?:[\w-]+-)?table-wrap(?![\w-])/;
const paginationComponent = /^(?:[A-Z]\w*)?(?:Pagination|Paging|Pager)\w*$/;
const sharedLayoutMarker = /^(?:form-action-row|list-heading|metric-card|metric-grid|settings-panel|summary-grid|summary-panel|workspace|workspace-panel)$/;
const sharedControlMarker = /^(?:action-bar|alert|button|data-list|data-table|empty-state|filter-bar|form-section|input|input-shell|modal|modal-footer|pagination|segment|segmented-tabs|select|status-badge|tab|tabs|textarea|unstyled-button)$/;
const sharedLayoutClass = /(?<![\w-])ui-(?:metric|panel|settings|workspace)-[\w-]+/;
const sharedLayoutSelector = /\[\s*data-ui\s*=\s*["']?(?:form-action-row|list-heading|metric-card|metric-grid|settings-panel|summary-grid|summary-panel|workspace|workspace-panel)["']?\s*\]/;
const workspaceTabsSelector = /\[\s*data-variant\s*=\s*["']?workspace["']?\s*\]/;
const managedStructure = /\[\s*data-ui\s*=\s*["']?(?:data-list|filter-bar|modal-footer)["']?\s*\]|\[\s*data-(?:column\s*=\s*["']?actions["']?|row-actions|row-action)(?:\s*\]|\s*[~^$*|]?=)|\.(?:list-card-toolbar|ui-data-list-heading|ui-table-scroll)(?![\w-])/i;
const managedControl = /\[\s*data-ui\s*=\s*["']?(?:button|input|select|checkbox|textarea)["']?\s*\]/i;
const controlPresentation = /^(?:(?:min-|max-)?(?:height|block-size)|padding(?:-.+)?|font(?:-.+)?|line-height|letter-spacing|text-align|align-items|justify-content|gap|(?:row|column)-gap|border(?:-.+)?|background(?:-.+)?|color)$/;
const managedAttributes = new Set(["data-row-actions", "data-row-action"]);
const outerLayout = /^(?:margin(?:-[a-z]+)*|(?:min-|max-)?(?:width|inline-size)|align-self|justify-self|order|grid-area)$/;
const designToken = /^--(?:space-[1-6]|text-(?:xs|sm|md|lg|metric)|control-h-(?:sm|md|lg)|radius-(?:sm|md|lg|pill)|content-font-unit|surface(?:-[\w-]+)?|ink(?:-[1-4])?|border(?:-[\w-]+)?|accent(?:-[\w-]+)?|placeholder)$/;
const chartIndigo = /\bvar\(\s*--chart-indigo(?:-text)?(?=\s*[,)]|\s*$)/g;
const chartIndigoSeries = {
  "app/styles/overview-usage.css": [
    ".usage-monitor-legend .calls",
    ".token-mix-row .input",
    ".usage-traffic-line",
    ".usage-traffic-tooltip > span i.requests",
    '[data-theme="dark"] .usage-traffic-tooltip > span i.requests',
    ".department-comparison-panel .executive-legend .input",
    ".department-token-track .is-input",
    ".global-usage-legend .input",
    ".global-usage-bar-input",
    ".global-usage-tooltip i.input",
  ],
};
const dynamicPercentProperties = new Set(["width", "height", "left", "top", "bottom"]);

async function filesIn(directory, relativePath) {
  const entries = await readdir(join(directory, relativePath), { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = await Promise.all(entries.map(entry => {
    const path = posix.join(relativePath, entry.name);
    if (entry.isDirectory()) return filesIn(directory, path);
    if (entry.isFile()) return [path];
    return [];
  }));
  return files.flat().sort();
}

function withoutUrls(value) {
  // URL fragments such as url(#abc) and encoded image data are not CSS color values.
  return value.replace(/\burl\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\)/gi, "");
}

function countColors(value) {
  return [...withoutUrls(value).matchAll(rawColor)].length;
}

function unwrap(node) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) {
    node = node.expression;
  }
  return node;
}

function percentValue(node, allowLiteral = false) {
  node = unwrap(node);
  if (ts.isConditionalExpression(node)) return percentValue(node.whenTrue, true) && percentValue(node.whenFalse, true);
  const percent = /^-?\d+(?:\.\d+)?%$/;
  if (ts.isStringLiteralLike(node)) return allowLiteral && percent.test(node.text);
  if (!ts.isTemplateExpression(node)) return false;
  if (node.templateSpans.length !== 1) return false;
  const suffix = node.templateSpans[0].literal.text;
  return (node.head.text === "" && suffix === "%")
    || (node.head.text === "calc(" && /^%\s+[+-]\s+\d+(?:\.\d+)?px\)$/.test(suffix));
}

function allowedStyleProperty(property) {
  if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return false;
  const name = property.name;
  if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return false;
  const value = ts.isShorthandPropertyAssignment(property) ? name : unwrap(property.initializer);
  if (dynamicPercentProperties.has(name.text)) return percentValue(value);
  if (name.text === "flexGrow" || name.text === "gridTemplateColumns") return !ts.isLiteralExpression(value);
  return false;
}

function countInlineLayout(node) {
  node = unwrap(node);
  if (!node || node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword) return 0;
  if (ts.isConditionalExpression(node)) return countInlineLayout(node.whenTrue) + countInlineLayout(node.whenFalse);
  if (ts.isObjectLiteralExpression(node)) return node.properties.filter(property => !allowedStyleProperty(property)).length;
  return 1;
}

function containsLiteral(node, pattern) {
  if (!node) return false;
  if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && pattern.test(node.text)) return true;
  return ts.forEachChild(node, child => containsLiteral(child, pattern) || undefined) === true;
}

function standardPaginationAliases(file) {
  const names = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const from = statement.moduleSpecifier.text;
    const named = statement.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const library = /^@\/components\/ui(?:\/pagination)?$/.test(from);
    const compatibility = /(?:^|\/)(?:settings-table|shared\/pagination)$/.test(from) || from === "./pagination";
    for (const entry of named.elements) {
      const original = (entry.propertyName ?? entry.name).text;
      if ((library && original === "Pagination") || (compatibility && original === "PaginationControls")) names.add(entry.name.text);
    }
  }
  return names;
}

function tableFrameAliases(file) {
  const names = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!/^@\/components\/ui(?:\/data-table)?$/.test(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const entry of bindings.elements) {
      if ((entry.propertyName ?? entry.name).text === "DataTableFrame") names.add(entry.name.text);
    }
  }
  return names;
}

function hasTableFrame(node, aliases, file) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && aliases.has(parent.openingElement.tagName.getText(file))) return true;
  }
  return false;
}

function hasNativeInputType(attributes) {
  for (const attribute of [...attributes].reverse()) {
    if (ts.isJsxSpreadAttribute(attribute)) return false;
    if (!ts.isIdentifier(attribute.name) || attribute.name.text !== "type") continue;
    const initializer = attribute.initializer;
    const value = initializer && ts.isJsxExpression(initializer) ? unwrap(initializer.expression) : initializer;
    return Boolean(value && ts.isStringLiteralLike(value) && nativeInputTypes.has(value.text.toLowerCase()));
  }
  return false;
}

function inspectBusiness(path, source, report) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const allowedPagination = standardPaginationAliases(file);
  const tableFrames = tableFrameAliases(file);
  const counts = {};
  const count = (rule, amount = 1) => {
    if (amount) counts[rule] = (counts[rule] ?? 0) + amount;
  };
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(file).split(".").at(-1);
      if (ts.isIdentifier(node.tagName)) {
        if (name === "select") count("raw-select");
        if (name === "fieldset" || name === "legend") count("raw-form-section");
        if (name === "button") count("raw-button");
        if (name === "input" && !hasNativeInputType(node.attributes.properties)) count("raw-input");
        if (name === "table" && !hasTableFrame(node, tableFrames, file)) count("raw-table");
      }
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const reportMarkup = () => {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        report?.(`private-ui-list-structure: ${path}:${line + 1} uses a reserved list attribute`);
        count("private-ui-list-structure");
      };
      const className = attributes.find(attribute => attribute.name.getText(file) === "className");
      const role = attributes.find(attribute => attribute.name.getText(file) === "role");
      const marker = attributes.find(attribute => attribute.name.getText(file) === "data-ui");
      const variant = attributes.find(attribute => attribute.name.getText(file) === "data-variant");
      const column = attributes.find(attribute => attribute.name.getText(file) === "data-column");
      if (attributes.some(attribute => managedAttributes.has(attribute.name.getText(file))) ||
          containsLiteral(column?.initializer, /^actions$/)) {
        reportMarkup();
      }
      if (/^(?:DataList|RowActionButton|RowActionLink)$/.test(name) &&
          attributes.some(attribute => /^(?:className|style)$/.test(attribute.name.getText(file)))) {
        reportMarkup();
      }
      if (containsLiteral(marker?.initializer, sharedLayoutMarker) || containsLiteral(className?.initializer, sharedLayoutClass) ||
          containsLiteral(variant?.initializer, /^workspace$/)) {
        count("private-ui-layout-markup");
      }
      if (containsLiteral(marker?.initializer, sharedControlMarker)) count("private-ui-control-markup");
      if (ts.isIdentifier(node.tagName) && /^[a-z]/.test(name) && containsLiteral(role?.initializer, /^alert$/)) count("raw-alert");
      if (containsLiteral(className?.initializer, tableWrapClass)) count("custom-table-wrap");
      if (containsLiteral(className?.initializer, paginationClass) || (paginationComponent.test(name) && !allowedPagination.has(name))) count("custom-pagination");
    }
    if (ts.isCallExpression(node) && node.expression.getText(file) === "tx" &&
        node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text === "刷新") {
      count("private-refresh-action");
    }
    if (ts.isJsxAttribute(node) && node.name.getText(file) === "style" && node.initializer) {
      count("inline-layout-style", ts.isJsxExpression(node.initializer) ? countInlineLayout(node.initializer.expression) : 1);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      // A link to a hex-shaped document ID is still a fragment.
      if (!ts.isJsxAttribute(node.parent) || !/^(?:href|id)$/.test(node.parent.name.getText(file))) {
        count("hardcoded-color", countColors(node.text));
        count("chart-indigo-outside-series", [...node.text.matchAll(chartIndigo)].length);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

function isAccessibilityOverride(declaration) {
  for (let parent = declaration.parent; parent; parent = parent.parent) {
    if (parent.type !== "atrule" || parent.name.toLowerCase() !== "media") continue;
    const query = parent.params.toLowerCase();
    if (/^\(\s*(?:forced-colors\s*:\s*active|prefers-reduced-motion\s*:\s*reduce)\s*\)$/.test(query)) return true;
  }
  return false;
}

function targetsControl(rule, control) {
  return rule.selectors?.some(selector => {
    const compounds = postcss.list.split(selector, [" ", "\n", "\t", ">", "+", "~"]);
    const target = compounds.at(-1)?.replace(/:(?:not|has)\([^()]*\)/g, "") ?? "";
    if (target.includes("::")) return false;
    return control.test(target) || (target.includes("&") && targetsControl(rule.parent, control));
  });
}

function hasProhibitedControlStyle(declaration) {
  const prop = declaration.prop.toLowerCase();
  const value = declaration.value.replace(/\/\*[\s\S]*?\*\//g, " ");
  const pill = /^border(?:-[\w-]+)?-radius$/.test(prop) && /\b999(?:\.0+)?px\b|var\(\s*--radius-pill\b/i.test(value);
  const tinted = /^background(?:-color)?$/.test(prop) && /var\(\s*--(?:surface-[23]|surface-soft)\b/i.test(value);
  return (pill && targetsControl(declaration.parent, buttonSelector)) || (tinted && targetsControl(declaration.parent, inputSelector));
}

function overridesSharedLayout(declaration) {
  for (let rule = declaration.parent; rule; rule = rule.parent) {
    if (rule.type !== "rule") continue;
    for (const selector of rule.selectors) {
      if (sharedLayoutClass.test(selector) || workspaceTabsSelector.test(selector)) return true;
      if (!sharedLayoutSelector.test(selector)) continue;
      const target = postcss.list.split(selector, [" ", "\n", "\t", ">", "+", "~"]).at(-1) ?? "";
      if (rule !== declaration.parent || !sharedLayoutSelector.test(target) || !outerLayout.test(declaration.prop.toLowerCase())) return true;
    }
  }
  return false;
}

function overridesManagedUi(declaration) {
  const property = declaration.prop.toLowerCase();
  for (let rule = declaration.parent; rule; rule = rule.parent) {
    if (rule.type !== "rule") continue;
    for (const selector of rule.selectors) {
      const positive = selector.replace(/:(?:not|has)\([^()]*\)/g, "");
      const target = postcss.list.split(positive, [" ", "\n", "\t", ">", "+", "~"]).at(-1) ?? "";
      if (managedStructure.test(target)) {
        const outerList = /\[\s*data-ui\s*=\s*["']?data-list["']?\s*\]/i.test(target);
        if (!outerList || !outerLayout.test(property)) return true;
      }
      if (managedControl.test(target) && controlPresentation.test(property)) return true;
      if (managedStructure.test(positive) && /^(?:table|th|td|tr|button|input|select)(?:$|[:.[])/i.test(target) &&
          (controlPresentation.test(property) || /^(?:display|grid(?:-.+)?|vertical-align)$/.test(property))) return true;
    }
  }
  return false;
}

function inspectCss(path, source, report) {
  const counts = {};
  const count = (rule, amount = 1) => {
    if (amount) counts[rule] = (counts[rule] ?? 0) + amount;
  };
  const css = postcss.parse(source, { from: path });
  css.walkRules(rule => {
    if (rule.selectors.some(selector => tableWrapClass.test(selector))) count("custom-table-wrap");
  });
  css.walkDecls(declaration => {
    if (path !== tokenStyles) count("hardcoded-color", countColors(declaration.value));
    if (path !== tokenStyles && designToken.test(declaration.prop)) count("local-design-token");
    if (!path.startsWith(sharedUiRoot) && overridesManagedUi(declaration)) {
      report?.(`private-ui-list-style: ${path}:${declaration.source.start.line} ${declaration.parent.selector} changes ${declaration.prop}`);
      count("private-ui-list-style");
    }
    if (!path.startsWith(sharedUiRoot) && (declaration.prop === "--workspace-inset" || overridesSharedLayout(declaration))) {
      count("private-ui-layout-style");
    }
    if (!path.startsWith(sharedUiRoot) && path !== tokenStyles && hasProhibitedControlStyle(declaration)) {
      count("pill-button-or-tinted-input-css");
    }
    const indigo = [...declaration.value.matchAll(chartIndigo)].length;
    const series = chartIndigoSeries[path];
    if (indigo && !declaration.parent.selectors?.every(selector => series?.includes(selector))) {
      count("chart-indigo-outside-series", indigo);
    }
    if (declaration.important && !isAccessibilityOverride(declaration)) count("important-override");
    if (declaration.prop.toLowerCase() === "z-index") {
      const value = declaration.value.replace(/\/\*[\s\S]*?\*\//g, " ");
      const numbers = value.matchAll(/(?<![\w.-])[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?![\w.-])/gi);
      if ([...numbers].some(([number]) => Number(number) > 10)) count("raw-z-index");
    }
  });
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export async function scanUiRules(directory, report) {
  const files = (await Promise.all(sourceRoots.map(path => filesIn(directory, path)))).flat().sort();
  const cssFiles = files.filter(path => stylesheet.test(path) && path !== globalStyles && !path.startsWith(sharedUiRoot));
  const stylesheets = files.filter(path => path.endsWith(".css"));
  const sources = files.filter(path => sourceFile.test(path) && !path.startsWith(sharedUiRoot) && !/\.(?:test|spec)\./.test(path));
  const scanned = await Promise.all([...stylesheets, ...sources].sort().map(async path => {
    const source = await readFile(join(directory, path), "utf8");
    const counts = path.endsWith(".css") ? inspectCss(path, source, report) : inspectBusiness(path, source, report);
    return [path, counts];
  }));
  return { cssFiles, violations: Object.fromEntries(scanned.filter(([, counts]) => Object.keys(counts).length)) };
}

export function compareUiRules(baseline, current) {
  const regressions = [];
  const reductions = [];
  const previousCss = new Set(baseline.cssFiles);
  const currentCss = new Set(current.cssFiles);
  for (const path of currentCss) {
    if (!previousCss.has(path)) regressions.push("new-page-css: " + path);
  }
  for (const path of previousCss) {
    if (!currentCss.has(path)) reductions.push("new-page-css: removed " + path);
  }
  for (const path of new Set([...Object.keys(baseline.violations), ...Object.keys(current.violations)])) {
    const previousRules = baseline.violations[path] ?? {};
    const currentRules = current.violations[path] ?? {};
    for (const rule of new Set([...Object.keys(previousRules), ...Object.keys(currentRules)])) {
      const previous = previousRules[rule] ?? 0;
      const now = currentRules[rule] ?? 0;
      const message = rule + ": " + path + " (" + previous + " → " + now + ")";
      if (now > previous) regressions.push(message);
      if (now < previous) reductions.push(message);
    }
  }
  return { regressions, reductions };
}

async function run() {
  const baselinePath = join(root, "ui-rules-baseline.json");
  const update = process.argv.includes("--update-baseline");
  const managedUiDetails = [];
  const current = await scanUiRules(root, detail => managedUiDetails.push(detail));
  const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
  const rules = ["raw-select", "custom-pagination", "inline-layout-style", "raw-z-index", "important-override", "hardcoded-color", "chart-indigo-outside-series", "raw-button", "raw-input", "raw-table", "pill-button-or-tinted-input-css", "raw-alert", "raw-form-section", "custom-table-wrap", "private-ui-control-markup", "private-refresh-action", "private-ui-layout-markup", "private-ui-layout-style", "local-design-token", "private-ui-list-structure", "private-ui-list-style"];
  const totals = rules.map(rule => rule + " " + Object.values(current.violations)
    .reduce((total, counts) => total + (counts[rule] ?? 0), 0));
  const { regressions, reductions } = compareUiRules(baseline, current);
  const previousIndex = process.argv.indexOf("--previous-baseline");
  if (previousIndex !== -1) {
    const previous = JSON.parse(await readFile(process.argv[previousIndex + 1], "utf8"));
    regressions.push(...compareUiRules(previous, baseline).regressions.map(message => "baseline increased: " + message));
  }
  if (regressions.length) {
    console.error("UI rules failed. Fix these regressions before updating the baseline:\n" + [...regressions, ...managedUiDetails.sort()].join("\n"));
    process.exitCode = 1;
    return;
  }
  if (update && reductions.length) {
    await writeFile(baselinePath, JSON.stringify(current, null, 2) + "\n");
    console.log("UI rules baseline tightened (" + reductions.length + " reductions).");
  } else if (!update && reductions.length) {
    console.log("UI rules improved. Run npm run check:ui-rules:update to tighten the baseline:\n" + reductions.join("\n"));
  }
  console.log("UI rules passed (" + current.cssFiles.length + " stylesheets checked, " + totals.join(", ") + ").");
}

const entry = process.argv[1] && await realpath(process.argv[1]).catch(() => undefined);
if (entry === fileURLToPath(import.meta.url)) await run();

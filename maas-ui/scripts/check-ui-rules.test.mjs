import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { compareUiRules, scanUiRules } from "./check-ui-rules.mjs";

test("scans business JSX and stylesheet declarations without counting comments or approved chart styles", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-rules-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "features/admin/shell/demo.tsx": [
      'import { Pagination as StandardPagination } from "@/components/ui";',
      'const view = <><StandardPagination /><select /><AccountPagination />',
      '  <div className={active ? "demo-pagination" : ""} style={{ paddingTop: 2, backgroundColor: "rgb(1 2 3)", width: "44px", height: "100%" }} />',
      '  <i style={{ height: positive ? `${amount}%` : "0%", bottom: `calc(${offset}% + 4px)`, flexGrow: amount, gridTemplateColumns: `repeat(${amount}, minmax(0, 1fr))` }} />',
      '  <a href="#abc" />{/* <select style={{ display: "grid" }} /> #abc */}</>;',
    ].join("\n"),
    "features/admin/shared/demo.test.tsx": 'const view = <select />;',
    "features/admin/legacy-source/views/live.tsx": 'const view = <select />;',
    "features/admin/legacy-source/views/banners.tsx": `
      const view = <>
        <p role="alert">Failed</p><div role={failed ? "alert" : "status"} />
        <div className={active ? "demo-table-wrap" : ""} />
        <fieldset disabled><legend>Settings</legend></fieldset>
        <Alert /><DataTableFrame /><FormSection /><div role="status" />
        {/* <p role="alert" /><fieldset /> */}
      </>;
    `,
    "app/globals.css": '@layer legacy { .demo { color: #fff; } }',
    "app/styles/tokens.css": ":root { --test: #000 }",
    "app/styles/overview-usage.css": [
      ".global-usage-bar-input { background: var(--chart-indigo); }",
      ".global-usage-tooltip i.input, .filter-button:hover { color: var(--chart-indigo-text); }",
    ].join("\n"),
    "components/ui/controls.css": '[data-ui="tabs"] { color: var(--chart-indigo); }',
    "features/admin/shared/indigo.tsx": 'const color = "var(--chart-indigo-text)";',
    "app/styles/demo.css": [
      ".demo-table-wrap { overflow: auto; }",
      "/* rgba(0,0,0,1) !important z-index: 100 */ #abc { background: url(#abc); color: #fff; border-color: hsl(0 0% 5%); }",
      ".panel { display: grid !important; z-index: 100; } .local { z-index: 10; } .overlay { z-index: var(--z-dropdown); }",
      ".fallback { z-index: var(--z-dropdown, 80); } .computed { z-index: calc(var(--z-modal) + 1); } .behind { z-index: -30; }",
      "@media (forced-colors: active) { .panel { outline: none !important; } }",
      "@media (prefers-reduced-motion: reduce) { @supports (display: grid) { .panel { animation: none !important; z-index: +011; } } }",
      "@media (forced-colors: active), (min-width: 600px) { .panel { opacity: 1 !important; } }",
    ].join("\n"),
  };
  await Promise.all(Object.entries(files).map(async ([relativePath, source]) => {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }));
  assert.deepEqual(await scanUiRules(root), {
    cssFiles: ["app/styles/demo.css", "app/styles/overview-usage.css", "app/styles/tokens.css"],
    violations: {
      "app/globals.css": { "hardcoded-color": 1 },
      "app/styles/demo.css": { "custom-table-wrap": 1, "hardcoded-color": 2, "important-override": 2, "raw-z-index": 3 },
      "app/styles/overview-usage.css": { "chart-indigo-outside-series": 1 },
      "components/ui/controls.css": { "chart-indigo-outside-series": 1 },
      "features/admin/legacy-source/views/banners.tsx": { "custom-table-wrap": 1, "raw-alert": 2, "raw-form-section": 2 },
      "features/admin/legacy-source/views/live.tsx": { "raw-select": 1 },
      "features/admin/shared/indigo.tsx": { "chart-indigo-outside-series": 1 },
      "features/admin/shell/demo.tsx": { "custom-pagination": 2, "hardcoded-color": 1, "inline-layout-style": 4, "raw-select": 1 },
    },
  });
});

test("detects raw control markup and prohibited CSS on the targeted element", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-controls-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "features/admin/views/dialog.tsx": `
      const controls = <><button>Save</button><button /><Input /><Button /><UI.button />
        <input /><input type="search" /><input type={mode} /><input type="checkbox" {...props} />
        <input type="checkbox" /><input type="radio" /><input type="file" />
        <input type={"hidden"} /><input {...props} type="range" />
        {/* <button /><input /> */}
      </>;
    `,
    "features/admin/extra/internal.tsx": "const element = <button><input /></button>;",
    "features/admin/legacy-source/views/existing.tsx": "const element = <button><input /></button>;",
    "features/admin/legacy-source/shell/nested/demo.tsx": "const element = <button />;",
    "features/admin/legacy-source/shared/demo.tsx": "const element = <input />;",
    "features/admin/legacy-source/shared/demo.test.utils.tsx": "const element = <select />;",
    "features/admin/shared/dialog.test.tsx": "const element = <button><input /></button>;",
    "features/admin/shared/dialog.test.helpers.tsx": "const element = <button><input /></button>;",
    "app/styles/tokens.css": ".demo-button { border-radius: 999px; }",
    "app/styles/deep/dialog.css": `
      button, .action { border-radius: 999px; }
      .save-btn:hover { border-radius: var(--radius-pill); }
      [data-ui="button"] { border-start-start-radius: 999px; }
      input[type="search"], .card { background: var(--surface-2); }
      .scope :is(textarea, input) { background-color: var(--surface-soft, var(--surface)); }
      [data-ui="input-shell"] { background: var(--surface-3); }
      .input { &:focus { background: var(--surface-soft); } }
      .wrapper:has(input), button strong { background: var(--surface-2); border-radius: 999px; }
      .badge, button::before { border-radius: 999px; }
      input { background: var(--surface); }
    `,
  };
  await Promise.all(Object.entries(files).map(async ([relativePath, source]) => {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }));
  assert.deepEqual((await scanUiRules(root)).violations, {
    "app/styles/deep/dialog.css": { "pill-button-or-tinted-input-css": 7, "private-ui-list-style": 1 },
    "features/admin/extra/internal.tsx": { "raw-button": 1, "raw-input": 1 },
    "features/admin/legacy-source/shared/demo.tsx": { "raw-input": 1 },
    "features/admin/legacy-source/shell/nested/demo.tsx": { "raw-button": 1 },
    "features/admin/legacy-source/views/existing.tsx": { "raw-button": 1, "raw-input": 1 },
    "features/admin/views/dialog.tsx": { "raw-button": 2, "raw-input": 4 },
  });
});

test("shared layout markup, styling and tokens stay with their owners", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-layout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "components/ui/ui.css": '[data-ui="metric-card"] { padding: var(--space-2); }',
    "components/ui/workspace.tsx": 'const shell = <div data-ui="workspace" />;',
    "features/admin/views/layout.tsx": `
      const view = <><Workspace><WorkspacePanel /></Workspace>
        <section data-ui="metric-card" />
        <section data-ui="summary-panel" />
        <SummaryGrid><SummaryPanel heading="Trends" /></SummaryGrid>
        <Tabs data-variant="workspace" />
        <div className={open ? "screen ui-workspace-tabs" : "screen"} />
        <FormActionRow className="export-actions" />
      </>;
    `,
    "app/styles/tokens.css": ":root { --text-sm: 13px; --space-4: 16px; }",
    "app/styles/layout.css": `
      .page > [data-ui="form-action-row"] { margin-block-start: var(--space-4); max-inline-size: 28rem; }
      .page [data-ui="form-action-row"] { gap: var(--space-1); }
      .page [data-ui="metric-card"] strong { inline-size: 10px; }
      .page :is(.ui-metric-value, .heading) { font-size: var(--text-sm); }
      .page [data-ui="summary-grid"] { gap: 20px; }
      .page .ui-panel-heading { padding: 20px; }
      .page [data-ui=workspace] { & > div { padding: 0; } }
      .page { --text-sm: 20px; --surface: var(--surface-2); --page-summary-columns: 3; }
      .page [data-variant="workspace"] { padding: 0; }
      .page { --workspace-inset: 0; }
    `,
  };
  await Promise.all(Object.entries(files).map(async ([relativePath, source]) => {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }));
  assert.deepEqual((await scanUiRules(root)).violations, {
    "app/styles/layout.css": { "local-design-token": 2, "private-ui-layout-style": 8 },
    "features/admin/views/layout.tsx": { "private-ui-layout-markup": 4 },
  });
});

test("rejects private UI across production folders and accepts the shared table frame", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-boundary-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "app/report/page.tsx": `
      import { DataTableFrame as Frame, RefreshButton } from "@/components/ui";
      const approved = <><Frame label="Reports">{ready && <table />}</Frame><RefreshButton onClick={reload} /></>;
      const privateTable = <div data-ui="data-table"><table /></div>;
    `,
    "components/local-toolbar.jsx": `
      const toolbar = <div data-ui="filter-bar"><button>{tx("刷新")}</button></div>;
    `,
    "lib/local-table.tsx": 'const table = <DataTableFrame><table /></DataTableFrame>;',
    "features/report/report.module.css": ".report { color: #fff; }",
    "components/local-theme.scss": ".report { gap: 5px; }",
  };
  await Promise.all(Object.entries(files).map(async ([relativePath, source]) => {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }));
  const result = await scanUiRules(root);
  assert.deepEqual(result.violations, {
    "app/report/page.tsx": { "private-ui-control-markup": 1, "raw-table": 1 },
    "components/local-toolbar.jsx": { "private-refresh-action": 1, "private-ui-control-markup": 1, "raw-button": 1 },
    "features/report/report.module.css": { "hardcoded-color": 1 },
    "lib/local-table.tsx": { "raw-table": 1 },
  });
  assert.deepEqual(compareUiRules({ cssFiles: [], violations: {} }, result).regressions.filter(item => item.startsWith("new-page-css:")), [
    "new-page-css: components/local-theme.scss",
    "new-page-css: features/report/report.module.css",
  ]);
});

test("requires each rule and CSS path to stay within the baseline", () => {
  const baseline = {
    cssFiles: ["app/styles/kept.css", "app/styles/removed.css"],
    violations: { "old.tsx": { "raw-select": 2, "inline-layout-style": 1 }, "removed.tsx": { "raw-select": 1 } },
  };
  const current = {
    cssFiles: ["app/styles/kept.css", "app/styles/new.css"],
    violations: { "old.tsx": { "raw-select": 1, "inline-layout-style": 2 }, "new.tsx": { "raw-select": 1 } },
  };
  assert.deepEqual(compareUiRules(baseline, current), {
    regressions: [
      "new-page-css: app/styles/new.css",
      "inline-layout-style: old.tsx (1 → 2)",
      "raw-select: new.tsx (0 → 1)",
    ],
    reductions: [
      "new-page-css: removed app/styles/removed.css",
      "raw-select: old.tsx (2 → 1)",
      "raw-select: removed.tsx (1 → 0)",
    ],
  });
});


test("blocks page-owned list internals and reports the exact source locations", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-list-ownership-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const css = "app/styles/base-shell.css";
  const view = "features/admin/views/list.tsx";
  const files = {
    [css]: [
      '.feature [data-ui="button"] { height: 48px; }',
      '.feature [data-ui=filter-bar] { gap: 24px; }',
      '.feature td[data-column="actions"] { padding-inline: 32px; text-align: start; }',
      '.feature [data-ui="data-list"] { margin-block-start: var(--space-4); }',
      '.feature .list-card-toolbar { align-items: start; }',
      '.feature [data-ui=filter-bar]:not(.stack) > .hint { font-size: var(--text-xs); }',
      '.feature .hint { font-size: var(--text-xs); }',
    ].join("\n"),
    [view]: '<><DataList className="private-list" /><RowActionButton className="tall" /><div data-row-actions="" /><div data-column="actions" /></>',
    "components/ui/ui.css": '[data-ui="filter-bar"] { gap: var(--space-2); }',
  };
  for (const [path, source] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), source);
  }
  const locations = [];
  const result = await scanUiRules(root, location => locations.push(location));
  assert.deepEqual(result.violations, {
    [css]: { "private-ui-list-style": 5 },
    [view]: { "private-ui-list-structure": 4 },
  });
  for (const line of [1, 2, 3, 5]) {
    assert.ok(locations.some(location => location.includes(`${css}:${line} `)));
  }
  const { regressions } = compareUiRules({ cssFiles: [css], violations: {} }, result);
  assert.deepEqual(regressions, [
    `private-ui-list-style: ${css} (0 → 5)`,
    `private-ui-list-structure: ${view} (0 → 4)`,
  ]);
});

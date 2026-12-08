<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI 规范

- 新建或改造页面时，从 `@/components/ui` 使用标准控件、工具栏和表格。按钮统一用 `Button`，下拉框统一用 `Select`，分页统一用 `Pagination`。页面页签用 `Tabs` / `Tab`，同组筛选或视图切换用 `SegmentedTabs` / `Segment`。禁止在业务页面裸写 `<select>` 或自造分页。
- 新增页面或功能禁止裸写 `<button>` 和常规 `<input>`。文本、数字、搜索及密码输入使用 `Input`。复选框、单选框、文件、隐藏和滑块可使用原生输入。业务按钮禁用胶囊圆角，输入框背景统一用 `--surface`。
- 颜色使用 `app/styles/tokens.css` 的语义变量。禁止硬编码色值、在 `app/styles/` 新增页面级补丁 CSS，或为页面布局手写内联 `style`。图表和进度条的动态几何值按静态检查允许的属性传入。
- 常规输入框、下拉框、按钮和页签使用 `--control-h-md`（32px）。表格行内操作、分页和紧凑辅助控件使用 `--control-h-sm`（28px）。按钮用 `--radius-md`（8px）和 `--text-sm`（13px）。页签选中项用 `--radius-sm`。状态徽标可以使用胶囊圆角。
- 表单控件使用 `--surface`，随主题切换表面色。占位文字使用 `--placeholder`。带图标或附加操作的输入框用 `InputShell`，由外壳的 `:focus-within` 绘制单层焦点环。
- 使用 `tokens.css` 的 历史紫色 / 中性灰配色。
  - 交互强调色使用 `--accent`（浅色 `#8a5fc4`，深色 `#a37fd2`）。链接与浅底激活项使用 `--status-info-text`。
  - 实心主按钮使用 `--accent-fill` 和 `--accent-fill-ink`，悬停使用 `--accent-fill-hover` 和 `--accent-fill-hover-ink`，登录主按钮使用登录渐变。次按钮悬停使用 `--surface-3`，文字按钮悬停使用 `--accent-weak`。
  - 图表使用紫色主系列与可区分的辅助色板。图表专用的 `--chart-indigo` 仅用于数据序列及其图例。
- 表单区块标题、标签和说明依次使用 `--text-md` / 600、`--text-sm` / 500、`--text-xs` / 400。说明文字用 `--ink-3` 和 1.5 倍行高。原生 `details > summary` 统一使用共享样式的细线箭头，展开时旋转向下。
- 弹窗外壳使用纵向 flex 并裁剪溢出，头部和底部操作栏固定。仅内容区可纵向滚动，列表、配置面板和预览随内容区滚动。禁止嵌套纵向滚动区。
- 新增弹窗和表单必须在 `tests/ui/ui-consistency.spec.ts` 调用共享的 `inspectUI`。用真实交互进入每个步骤和展开状态，检查布局、控件与表单排版、弹窗滚动、焦点和悬停。
- `app/styles/` 禁止新增 `!important`，无障碍媒体查询 `forced-colors: active` 和 `prefers-reduced-motion: reduce` 除外。大于 10 的 `z-index` 使用 `--z-sticky`、`--z-dropdown`、`--z-modal`、`--z-toast` 对应层级的令牌，禁止硬编码数值。
- 减少历史违规后运行 `npm run check:ui-rules:update` 收紧基线。基线只能减少，CI 会与目标提交的基线比较。
- 提交前运行 `npm run gate`，确保 `check:lines`、`lint`、`typecheck`、`check:ui-rules`、`test` 和 `test:ui` 全部通过。无法监听本地端口时，用 `npm run test:ui -- --static ui-consistency.spec.ts` 通过请求拦截在 Chromium 中加载静态导出。

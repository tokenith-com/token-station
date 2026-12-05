import { capture, expect, test } from "./harness";
import { consistencyProvider, installConsistencyReads } from "./fixtures/ui-consistency";
import { model, user } from "./fixtures/shell";
import { expectRowAction, expectTokenCss } from "./shared-layout";

test("model directory separates its card grid and Escape closes the open picker before the dialog", async ({ api, page }, info) => {
  installConsistencyReads(api, "models");
  const template = { ...model, id: "picker-template", name: "Picker Model", metadata: { source: "tokenhub-standard-catalog" } };
  api.replaceResponse("GET", "/api/admin/models", { data: [model, template] });
  await page.goto("/models/");
  const directory = page.locator(".model-directory");
  const grid = directory.locator(".model-directory-grid");
  const toolbar = directory.locator(".model-directory-toolbar");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectTokenCss(grid, "margin-block-start", "--space-4");
    const [cards, filters] = await Promise.all([grid.boundingBox(), toolbar.boundingBox()]);
    expect(cards!.y - filters!.y - filters!.height).toBeGreaterThanOrEqual(15);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const trigger = directory.getByRole("button", { name: "新建对外模型", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "新建对外模型" });
  const category = dialog.getByRole("combobox", { name: "模型分类" });
  await expect(category).toHaveCSS("appearance", "base-select");
  await category.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => category.evaluate(element => element.matches(":open"))).toBe(true);
  const picker = await category.evaluate(element => {
    const style = getComputedStyle(element, "::picker(select)");
    return { radius: style.borderRadius, background: style.backgroundColor, shadow: style.boxShadow };
  });
  expect(picker.radius).not.toBe("0px");
  expect(picker.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(picker.shadow).not.toBe("none");
  await capture(page, info, dialog, "catalog-picker-open", "模型分类下拉菜单", "viewport");
  await page.keyboard.press("Escape");
  await expect.poll(() => category.evaluate(element => element.matches(":open"))).toBe(false);
  await expect(dialog).toBeVisible();

  const options = category.getByRole("option");
  await expect(options).toHaveCount(2);
  const optionValue = await options.nth(1).getAttribute("value");
  await category.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(category).toHaveValue(optionValue!);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("provider editing keeps authentication and header validation in the shared form spacing", async ({ page, api }, info) => {
  installConsistencyReads(api, "providers");
  const provider = { ...consistencyProvider, type: "openai_compatible", header_validation_errors: ["invalid saved header"] };
  api.replaceResponse("GET", "/api/admin/providers", { data: [provider] });
  api.replaceResponse("GET", "/api/admin/provider-adapters", { data: [{ type: provider.type, capabilities: ["chat"],
    provider_policy: { api_key_required: false, supports_custom_headers: true } }] });
  await page.goto("/providers/");
  const edit = page.locator('button[data-action-id="edit"]');
  const more = page.getByLabel(`更多操作：${provider.name}`, { exact: true });
  await expect(edit.filter({ visible: true }).or(more.filter({ visible: true })).first()).toBeVisible();
  if (!(await edit.isVisible())) await more.click();
  await edit.click();
  const dialog = page.getByRole("dialog");
  const checkbox = dialog.getByRole("checkbox", { name: /移除已保存的认证密钥/ });
  await expect(checkbox).toHaveAttribute("data-ui", "checkbox");
  await expectTokenCss(checkbox, "width", "--space-4");
  await expectTokenCss(checkbox, "height", "--space-4");
  await checkbox.check();
  await expect(checkbox).toBeChecked();

  const headers = dialog.locator(".provider-custom-headers");
  await expect(headers.getByText("已保存的请求头配置不合规，修正或删除后才能生效。")).toBeVisible();
  await headers.getByRole("button", { name: "新增请求头" }).click();
  const name = headers.getByLabel("请求头名称", { exact: true });
  await name.fill("Invalid header name");
  const error = headers.getByRole("alert").last();
  await expect(error).toBeVisible();
  const row = name.locator("xpath=ancestor::*[contains(@class,'provider-custom-header-row')][1]");
  const [inputs, feedback] = await Promise.all([row.boundingBox(), error.boundingBox()]);
  expect(feedback!.y - inputs!.y - inputs!.height).toBeGreaterThanOrEqual(11);
  await capture(page, info, dialog, "provider-validation-spacing", "供应商认证与校验提示", "viewport");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("account editing pages and searches other teams and saves the selected team", async ({ api, page }, info) => {
  installConsistencyReads(api, "users");
  const teams = Array.from({ length: 80 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return { id: `team-${number}`, name: `Test team ${number}`, status: "active", fields: {} };
  });
  api.replaceResponse("GET", "/api/admin/resources/teams", { data: teams });
  api.define("PATCH", `/api/admin/users/${user.id}`, ({ body }) => {
    expect(body).toMatchObject({ team_ids: ["team-80"] });
    const saved = { ...user, team_ids: ["team-80"] };
    api.replaceResponse("GET", "/api/admin/users", { data: [saved] });
    return { json: { data: saved } };
  });
  await page.goto("/users/");
  await page.getByRole("row").filter({ hasText: user.name }).getByRole("button", { name: "编辑", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const picker = dialog.locator('[data-field-key="team_ids"]');
  const expand = picker.getByRole("button", { name: /其他(?:客户)?团队/ });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(picker.getByRole("checkbox")).toHaveCount(0);
  await expand.click();
  await expect(picker.getByRole("checkbox")).toHaveCount(8);
  await picker.getByRole("searchbox").fill("Test team 80");
  await expect(picker.getByRole("checkbox")).toHaveCount(1);
  await picker.getByRole("checkbox", { name: "Test team 80" }).check();
  await capture(page, info, dialog, "select-other-teams", "搜索并选择其他客户团队", "viewport");
  await dialog.getByRole("button", { name: /^(保存|确定)$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: user.name })).toContainText("Test team 80");
});

test("Key management starts with the shared filter and contains the destructive action at both widths", async ({ api, page }) => {
  installConsistencyReads(api, "api-keys");
  await page.goto("/api-keys/");
  const row = page.getByRole("row").filter({ hasText: "Synthetic Consistency Key" });
  const card = row.locator("xpath=ancestor::*[contains(@class,'list-card')][1]");
  await expect(card.locator(':scope > [data-ui="filter-bar"]').first()).toBeVisible();
  await expect(card.getByRole("heading", { name: /Key 管理/ })).toHaveCount(0);
  const remove = row.getByRole("button", { name: "删除", exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectRowAction(remove);
    await expect(remove).toHaveAttribute("data-tone", "danger");
  }
});

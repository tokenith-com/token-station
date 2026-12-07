import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import defaults from "./config.cjs";
import { login } from "./session";

const backend = `http://127.0.0.1:${process.env.TOKENHUB_E2E_BACKEND_PORT ?? defaults.backendPort}`;

test("the platform administrator uploads a ZIP and persists plugin enable and disable", async ({ page }, info) => {
  const id = `tokenhub.extension.browser-${randomUUID().slice(0, 8)}`;
  const name = "Browser ZIP Extension";
  const input = info.outputPath("plugin");
  await mkdir(input, { recursive: true });
  const manifest = [
    "schema_version: 1", `id: ${id}`, `name: ${name}`, "version: 1.0.0",
    "tokenhub:", "  plugin_api: v1", "kinds:", "  - extension", "",
  ].join("\n");
  await writeFile(join(input, "plugin.yaml"), manifest);
  const archive = info.outputPath("trace-hook.zip");
  execFileSync("zip", ["-q", archive, "plugin.yaml"], { cwd: input });
  const checksum = createHash("sha256").update(await readFile(archive)).digest("hex");

  await login(page);
  await page.goto("/plugins/");
  await page.getByRole("button", { name: "安装本地插件", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "安装插件包", exact: true });
  await dialog.getByRole("combobox", { name: "安装方式", exact: true }).selectOption("upload");
  await dialog.getByLabel("插件 ZIP 包", { exact: true }).setInputFiles(archive);
  await dialog.getByRole("textbox", { name: /^SHA-256 校验/ }).fill(checksum);
  const install = page.waitForResponse(response => response.url() === `${backend}/api/admin/plugins/install` && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "安装插件", exact: true }).click();
  const installed = await install;
  expect(installed.ok(), await installed.text()).toBe(true);
  expect((await installed.json()).data.plugin.id).toBe(id);
  await expect(dialog.getByText(/安装完成/)).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();

  const row = page.getByRole("table", { name: "已安装插件" }).getByRole("row").filter({ hasText: name });
  for (const [button, status] of [["启用", "enabled"], ["禁用", "disabled"]] as const) {
    await page.getByRole("searchbox", { name: "搜索插件", exact: true }).fill(name);
    const saved = page.waitForResponse(response => response.url() === `${backend}/api/admin/plugins/${id}/state` && response.request().method() === "PATCH");
    await row.getByRole("button", { name: button, exact: true }).click();
    const response = await saved;
    expect(response.ok(), await response.text()).toBe(true);
    expect((await response.json()).data.lifecycle.desired_enabled).toBe(status === "enabled");
    const actionAfterSave = row.getByRole("button", { name: status === "enabled" ? "禁用" : "启用", exact: true });
    await expect(actionAfterSave).toBeEnabled();
    await page.reload();
    await page.getByRole("searchbox", { name: "搜索插件", exact: true }).fill(name);
    await expect(actionAfterSave).toBeEnabled();
  }
});

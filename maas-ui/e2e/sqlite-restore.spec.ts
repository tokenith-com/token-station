import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import defaults from "./config.cjs";
import { login } from "./session";

const backend = `http://127.0.0.1:${process.env.TOKENHUB_E2E_BACKEND_PORT ?? defaults.backendPort}`;

test("a platform administrator downloads and restores a SQLite backup and verifies an earlier record", async ({ page, request }) => {
  await login(page);
  const loginToken = await page.evaluate(() => JSON.parse(sessionStorage.getItem("tokenhub.admin.session.b")!).token as string);
  const headers = { authorization: `Bearer ${loginToken}` };
  const prefix = `restore-${randomUUID().slice(0, 10)}`;
  const records = `${backend}/api/admin/resources/cost-centers`;
  const before = await request.post(records, { headers, data: { name: prefix, status: "active", fields: { code: prefix, monthly_budget_usd: 42 } } });
  expect(before.status()).toBe(201);
  const { id: recordID } = await before.json() as { id: string };
  await page.goto("/sqlite-backups/");
  await page.getByRole("button", { name: "创建备份", exact: true }).click();
  const create = page.waitForResponse(response => response.url() === `${backend}/api/admin/sqlite/backups` && response.request().method() === "POST");
  const form = page.getByRole("dialog");
  await form.getByRole("spinbutton", { name: /^保留天数/ }).fill("7");
  await form.getByRole("button", { name: "保存", exact: true }).click();
  const created = await create;
  expect(created.status(), await created.text()).toBe(201);
  const { id, name, file_name: fileName, checksum_sha256: checksum } = await created.json() as { id: string; name: string; file_name: string; checksum_sha256: string };
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText(checksum.slice(0, 10));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    row.getByRole("button", { name: "下载", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(fileName);
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(0, 16).toString("ascii")).toBe("SQLite format 3\0");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(checksum);

  const change = await request.patch(`${records}/${recordID}`, { headers, data: { name: `${prefix}-after`, fields: { code: prefix, monthly_budget_usd: 99 } } });
  expect(change.ok()).toBe(true);
  expect(await change.json()).toMatchObject({ fields: { monthly_budget_usd: 99 } });
  page.once("dialog", prompt => prompt.accept(`RESTORE ${id}`));
  const restored = page.waitForResponse(response => response.url() === `${backend}/api/admin/sqlite/backups/${id}/restore` && response.request().method() === "POST");
  await row.getByRole("button", { name: "恢复", exact: true }).click();
  const result = await restored;
  expect(result.status(), await result.text()).toBe(200);
  expect(await result.json()).toMatchObject({ status: "restored" });
  const readback = await request.get(records, { headers });
  expect(readback.ok()).toBe(true);
  expect((await readback.json()).data.find((item: { id: string }) => item.id === recordID))
    .toMatchObject({ name: prefix, fields: { monthly_budget_usd: 42 } });
});

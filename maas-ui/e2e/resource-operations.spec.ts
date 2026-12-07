import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import defaults from "./config.cjs";
import { login } from "./session";

const backend = `http://127.0.0.1:${process.env.TOKENHUB_E2E_BACKEND_PORT ?? defaults.backendPort}`;
const collection = `${backend}/api/admin/resources/cost-centers`;

test("cost center operations persist in the database and appear in the real CSV", async ({ page, request }) => {
  await login(page);
  const token = await page.evaluate(() => JSON.parse(sessionStorage.getItem("tokenhub.admin.session.b")!).token as string);
  const headers = { authorization: `Bearer ${token}` };
  const prefix = `cost-patrol-${randomUUID().slice(0, 8)}`;
  for (let index = 1; index <= 21; index++) {
    const code = `${prefix}-${String(index).padStart(2, "0")}`;
    const seed = await request.post(collection, {
      headers, data: { name: code, status: "active", fields: { code, monthly_budget_usd: 13 } },
    });
    expect(seed.status()).toBe(201);
  }

  await page.goto("/cost-centers/");
  const table = page.getByRole("table");
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  await search.fill(prefix);
  const matchingRows = table.getByRole("row").filter({ hasText: prefix });
  await expect(matchingRows).toHaveCount(20);
  const firstPage = await matchingRows.allTextContents();
  const next = page.getByRole("button", { name: "下一页", exact: true });
  await next.click();
  await expect(matchingRows.first()).toBeVisible();
  const secondPage = await matchingRows.allTextContents();
  expect(secondPage.every(row => !firstPage.includes(row))).toBe(true);
  await search.fill(`${prefix}-01`);
  await expect(matchingRows).toHaveCount(1);
  await expect(matchingRows.first()).toContainText(`${prefix}-01`);
  await expect(next).toBeDisabled();
  await search.fill("");

  const name = `${prefix} new`;
  const renamed = `${prefix} renamed`;
  const code = `${prefix}-new`;
  await page.getByRole("button", { name: "新增成本中心", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const nameField = dialog.getByRole("textbox", { name: /^名称/ });
  const budget = dialog.getByLabel(/^月预算/);
  await nameField.fill(name);
  await dialog.getByRole("textbox", { name: /^成本中心编码/ }).fill(code);
  await budget.fill("180");
  const created = page.waitForResponse(response => response.url() === collection && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const createResponse = await created;
  expect(createResponse.status()).toBe(201);
  const { id } = await createResponse.json();
  expect(id).toEqual(expect.any(String));
  const itemURL = `${collection}/${id}`;
  await search.fill(code);
  const item = table.getByRole("row").filter({ hasText: name });
  await expect(item).toContainText(code);
  await item.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(budget).toHaveValue("180");
  await nameField.fill(renamed);
  await budget.fill("240");
  const edited = page.waitForResponse(response => response.url() === itemURL && response.request().method() === "PATCH");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  expect((await edited).ok()).toBe(true);
  await expect(table.getByRole("row").filter({ hasText: renamed })).toBeVisible();
  const saved = await request.get(collection, { headers });
  expect(saved.ok()).toBe(true);
  expect((await saved.json()).data.find((row: { id: string }) => row.id === id)).toMatchObject({
    name: renamed, fields: { code, monthly_budget_usd: 240 },
  });

  await page.goto("/reports/");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTitle("导出 成本中心", { exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("tokenstation-cost-centers.csv");
  const csv = await readFile((await download.path())!, "utf8");
  const rows = csv.trim().split(/\r?\n/);
  expect(rows[0]).toBe("code,name,department,owner,monthly_budget_usd,status,updated_at");
  expect(rows.find(row => row.startsWith(`${code},`))?.split(",").slice(0, 6)).toEqual([code, renamed, "", "", "240", "active"]);
  expect(csv).not.toContain(`${code},${name},`);

  await page.goto("/cost-centers/");
  await search.fill(code);
  const updated = table.getByRole("row").filter({ hasText: renamed });
  await updated.getByRole("button", { name: "删除", exact: true }).click();
  const deleted = page.waitForResponse(response => response.url() === itemURL && response.request().method() === "DELETE");
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  expect((await deleted).ok()).toBe(true);
  await expect(updated).toHaveCount(0);
  const remaining = await request.get(collection, { headers });
  expect(remaining.ok()).toBe(true);
  expect((await remaining.json()).data.some((row: { id: string }) => row.id === id)).toBe(false);
});

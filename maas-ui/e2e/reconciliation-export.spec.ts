import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import defaults from "./config.cjs";
import { login } from "./session";

const backend = `http://127.0.0.1:${process.env.TOKENHUB_E2E_BACKEND_PORT ?? defaults.backendPort}`;

test("an administrator downloads a real reconciliation workbook and a ZIP with the same customer snapshot", async ({ page, request }) => {
  const customer = `Reconciliation E2E ${randomUUID().slice(0, 8)}`;
  const headers = { authorization: "Bearer e2e_admin_token_0000000000000000" };
  const team = await request.post(`${backend}/api/admin/resources/teams`, {
    headers, data: { name: customer, status: "active" },
  });
  expect(team.status()).toBe(201);
  const teamID = (await team.json()).id as string;
  const project = await request.post(`${backend}/api/admin/projects`, {
    headers, data: { name: `${customer} Project`, team_id: teamID, status: "active" },
  });
  expect(project.status()).toBe(201);
  await login(page);
  await page.goto("/customer-reconciliation/");
  const picker = page.getByRole("combobox", { name: "客户", exact: true });
  await picker.fill(customer);
  await page.getByRole("option", { name: customer, exact: true }).click();
  await page.getByRole("button", { name: "预览消费", exact: true }).click();
  await expect(page.getByText("暂无调用明细", { exact: true })).toBeVisible({ timeout: 20_000 });

  for (const format of ["xlsx", "zip"] as const) {
    if (format === "zip") {
      await page.getByRole("combobox", { name: "对账中心", exact: true }).selectOption("consumption");
    }
    await page.getByRole("combobox", { name: "导出格式", exact: true }).selectOption(format);
    const started = page.waitForResponse(response => /\/jobs\/[^/]+\/exports$/.test(new URL(response.url()).pathname) && response.request().method() === "POST");
    await page.getByRole("button", { name: "导出对账包", exact: true }).click();
    const response = await started;
    expect(response.status(), await response.text()).toBe(202);
    const { id } = await response.json() as { id: string };
    const row = page.getByRole("row").filter({ hasText: id });
    await expect(row.getByRole("button", { name: "下载", exact: true })).toBeVisible({ timeout: 20_000 });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      row.getByRole("button", { name: "下载", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`tokenstation-${id}.${format}`);
    const archive = (await download.path())!;
    const entries = archiveEntries(archive);
    if (format === "xlsx") {
      expectWorkbookCustomer(archive, customer);
    } else {
      const workbook = entries.find(entry => entry.endsWith(".xlsx"));
      expect(workbook).toBeDefined();
      const nested = test.info().outputPath("reconciliation-from-zip.xlsx");
      await writeFile(nested, execFileSync("unzip", ["-p", archive, workbook!]));
      expectWorkbookCustomer(nested, customer);
      expect(entries.filter(entry => entry.endsWith(".csv"))).toHaveLength(2);
      // Match inside the ZIP to avoid round-tripping localized filenames through the terminal encoding.
      const headers = execFileSync("unzip", ["-p", archive, "*.csv"], { encoding: "utf8" }).trim().split(/\r?\n/)
        .map(line => line.replace(/^\uFEFF/, ""));
      expect(headers).toHaveLength(2);
      expect(headers).toEqual(expect.arrayContaining([
        expect.stringMatching(/^record_id,request_id,at,time_basis,/),
        "request_id,model,kind,quantity,unit,rate,amount,currency,price_version",
      ]));
    }
  }
});

function archiveEntries(path: string) {
  return execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).trim().split(/\r?\n/);
}

function expectWorkbookCustomer(path: string, customer: string) {
  const entries = archiveEntries(path);
  expect(entries).toContain("xl/workbook.xml");
  const sheets = entries.filter(entry => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry));
  expect(sheets.length).toBeGreaterThan(0);
  expect(execFileSync("unzip", ["-p", path, ...sheets], { encoding: "utf8" })).toContain(customer);
}

import { expect, test } from "./harness";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { installUsageFixtures, usageReport } from "./fixtures/global-usage";
import { allOperators, consumerOperator, personalOperators, securityOperator, teamOperator } from "./fixtures/role-accounts";
import { model, project, shellResponses } from "./fixtures/shell";

const usageDimensions = [
  ["models", "模型用量"], ["api_keys", "API Key 用量"], ["members", "成员用量"],
  ["projects", "客户项目归因"], ["providers", "供应商用量"], ["provider_resources", "资源账号用量"], ["cost_centers", "成本中心用量"],
] as const;

test.describe("security navigation and data", () => {
  test.use({ sessionUser: securityOperator });

  test("security overview changes trend metric and date while keeping cumulative totals", async ({ page, api }) => {
    installMenuPatrolReads(api, securityOperator);
    await page.goto("/overview/");
    await expect(page.getByRole("navigation", { name: "当前位置" })).toContainText("安全总览");
    const totals = page.getByRole("region", { name: "用量概览", exact: true });
    const count = totals.getByRole("group", { name: "请求数", exact: true });
    await expect(count).toContainText("3");
    await page.getByRole("combobox", { name: "趋势指标", exact: true }).selectOption("cost");
    await page.getByRole("combobox", { name: /报表时间范围|趋势时间范围/ }).selectOption("30d");
    await expect(page.getByRole("heading", { name: "成本与用量趋势" })).toBeVisible();
    await expect(page.locator(".overview-trend-value")).toContainText("30");
    await expect(count).toContainText("3");
  });

  test("security documentation searches, opens a topic and changes the language", async ({ page, api }) => {
    installMenuPatrolReads(api, securityOperator);
    await page.goto("/gateway/");
    const docs = page.getByRole("complementary", { name: "文档导航" });
    const search = docs.getByPlaceholder("搜索指南、API 或错误码");
    await search.fill("no-security-document");
    await expect(docs.getByText("没有匹配的文档")).toBeVisible();
    await search.fill("核心概念");
    const topic = docs.getByRole("button");
    await expect(topic).toHaveCount(1);
    await topic.click();
    await expect(page.getByRole("heading", { name: "核心概念", exact: true })).toBeVisible();
    await expect(page.getByRole("table").getByText("Project", { exact: true })).toBeVisible();
    await search.fill("");
    await page.getByRole("combobox", { name: "文档语言" }).selectOption("en");
    await expect(page.getByRole("heading", { name: "Core Concepts", exact: true })).toBeVisible();
  });
});

for (const operator of allOperators) {
  test.describe(`usage records as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("paginates every visible usage dimension and refreshes each one when the time range changes", async ({ page, api }) => {
      installUsageFixtures(api, range => {
        const report = usageReport(range);
        for (const [key] of usageDimensions) {
          report.breakdown[key] = Array.from({ length: range === "all" ? 21 : 1 }, (_, index) => ({
            ...report.summary, id: `patrol-${range}-${key}-${String(index + 1).padStart(2, "0")}`,
          }));
        }
        return { json: report };
      });
      if (operator.team_id) {
        api.respond("GET", `/api/admin/teams/${operator.team_id}/wallet`, {
          wallet: { team_id: operator.team_id, balance_micros: 0 }, currency: "USD", paid_calls_enabled: false,
        });
        api.define("GET", `/api/admin/teams/${operator.team_id}/wallet/ledger`, () => ({
          json: { entries: [], total: 0, limit: 20, offset: 0, currency: "USD" },
        }), query => expect(Object.fromEntries(query)).toEqual({ limit: "20", offset: "0" }));
      }
      if (operator.role === "consumer") api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0 });
      await page.goto("/usage/");
      const range = page.getByRole("combobox", { name: "用量时间范围" });
      await expect(range).toHaveValue(operator.role === "admin" ? "all" : "today");
      await range.selectOption("all");
      const visible = usageDimensions.filter(([key]) => key === "models" || key === "api_keys" ||
        (operator.role === "team_leader" ? key === "members" : operator.role === "admin" && key !== "members"));
      const section = (title: string) => page.getByRole("region", { name: title, exact: true });
      for (const [key, title] of visible) {
        const table = section(title);
        const first = table.getByText(`patrol-all-${key}-01`, { exact: true });
        const last = table.getByText(`patrol-all-${key}-21`, { exact: true });
        await expect(first).toBeVisible();
        await expect(last).toHaveCount(0);
        await table.getByRole("button", { name: "下一页", exact: true }).click();
        await expect(last).toBeVisible();
        await expect(first).toHaveCount(0);
      }
      await page.getByRole("combobox", { name: "用量时间范围" }).selectOption("7d");
      for (const [key, title] of visible) {
        const table = section(title);
        await expect(table.getByText(`patrol-7d-${key}-01`, { exact: true })).toBeVisible();
        await expect(table.getByText(`patrol-all-${key}-21`, { exact: true })).toHaveCount(0);
      }
      for (const dimension of usageDimensions.filter(item => !visible.includes(item))) {
        await expect(section(dimension[1])).toHaveCount(0);
      }
      const totals = page.getByRole("region", { name: "用量概览", exact: true });
      await expect(totals.getByRole("group", { name: "请求数", exact: true })).toContainText("17");
    });
  });
}

for (const operator of [teamOperator, ...personalOperators]) {
  test.describe(`available models as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("searches a permitted model and opens its public details without management controls", async ({ page, api }) => {
      installMenuPatrolReads(api, operator);
      const publicModel = { ...model, id: "visible-patrol-model", name: "visible-patrol-model", metadata: { directory_role: "external" } };
      const other = { ...publicModel, id: "second-patrol-model", name: "second-patrol-model" };
      api.replaceResponse("GET", "/api/admin/models", { data: [publicModel, other] });
      const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
      api.replaceResponse("GET", "/api/admin/overview", { ...overview, models: undefined });
      await page.goto("/models/");
      const search = page.getByPlaceholder("搜索对外模型、Provider 或上游模型");
      const detail = page.getByRole("button", { name: `查看模型详情：${publicModel.name}`, exact: true });
      const second = page.getByRole("button", { name: `查看模型详情：${other.name}`, exact: true });
      await expect(detail).toBeVisible();
      await expect(second).toBeVisible();
      await search.fill(publicModel.name);
      await expect(second).toHaveCount(0);
      await detail.click();
      const dialog = page.getByRole("dialog", { name: "模型详情", exact: true });
      await expect(dialog.getByRole("heading", { name: publicModel.name, exact: true })).toBeVisible();
      await expect(dialog.getByText("对外统一价", { exact: true })).toBeVisible();
      await expect(dialog.getByText("全部上游映射", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "新建对外模型", exact: true })).toHaveCount(0);
      await dialog.getByRole("button", { name: "关闭", exact: true }).click();
      await expect(detail).toBeFocused();
    });
  });

  test.describe(`integration documentation as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("filters models by capability and copies the generated example", async ({ context, page, api }) => {
      const embedding = { ...model, id: "docs-embedding", name: "docs-embedding", modality: "embedding", access_operations: ["embeddings"] };
      const models = [model, embedding];
      installMenuPatrolReads(api, operator, [{ id: "docs-own-key", name: "Docs fixture key", project_id: project.id,
        owner_user_id: operator.id, status: "active", key_prefix: "sk-docs", key_suffix: "test" }]);
      api.replaceResponse("GET", "/api/admin/models", { data: models });
      const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
      api.replaceResponse("GET", "/api/admin/overview", { ...overview, models: undefined });
      await page.goto("/gateway/");
      const filter = page.getByRole("tablist", { name: "模型能力筛选", exact: true });
      await filter.getByRole("tab", { name: "向量", exact: true }).click();
      await expect(filter.getByRole("tab", { name: "向量", exact: true })).toHaveAttribute("aria-selected", "true");
      const choices = page.getByRole("listbox", { name: "可用模型", exact: true }).getByRole("option");
      await expect(choices).toHaveCount(1);
      await expect(choices).toContainText(embedding.name);
      await page.getByRole("button", { name: "选择此模型并继续", exact: true }).click();
      await page.getByRole("combobox", { name: "代码语言", exact: true }).selectOption("python");
      const example = page.locator(".quick-access pre");
      await expect(example).toContainText("/v1/embeddings");
      await expect(example).toContainText(embedding.name);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByRole("button", { name: "复制代码", exact: true }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await example.textContent());
    });
  });
}

test.describe("consumer costs", () => {
  test.use({ sessionUser: consumerOperator });

  test("selects an expense window and displays only its total and model costs", async ({ page, api }) => {
    installUsageFixtures(api);
    api.respond("GET", "/api/admin/wallet", { balance_micros: 7000000, available_micros: 7000000 });
    for (const path of ["/api/admin/recharge/orders", "/api/admin/wallet/usage"]) {
      api.define("GET", path, () => ({ json: { data: [], total: 0 } }), query => {
        expect(Object.fromEntries(query)).toEqual({ limit: "10", offset: "0" });
      });
    }
    await page.goto("/billing/");
    const costs = page.getByRole("region", { name: "费用明细", exact: true });
    await expect(costs.getByText("ui-today-model-with-a-long-enterprise-deployment-name", { exact: true })).toBeVisible();
    await costs.getByRole("combobox", { name: "费用时间范围" }).selectOption("7d");
    await expect(costs.getByText("ui-7d-model-with-a-long-enterprise-deployment-name", { exact: true })).toBeVisible();
    await expect(costs.getByText("ui-today-model-with-a-long-enterprise-deployment-name", { exact: true })).toHaveCount(0);
    await expect(costs.locator(".cost-kpis")).toContainText("8.50");
  });
});

import { readFile } from "node:fs/promises";
import { expect, test } from "./harness";
import { installMenuPatrolReads } from "./fixtures/menu-patrol";
import { allOperators, securityOperator, teamOperator } from "./fixtures/role-accounts";
import { fixedTime, model, project, shellResponses, user } from "./fixtures/shell";

const datasets = [
  ["requests", "请求日志", "request_id,model", "request-ui,fixture-model"],
  ["usage", "用量归因", "model,total_tokens", "fixture-model,248"],
  ["cost-centers", "成本中心", "code,name", "cc-ui,Fixture cost center"],
  ["approvals", "审批记录", "id,status", "approval-ui,approved"],
  ["audit-events", "操作审计", "id,action", "audit-ui,update"],
  ["alert-deliveries", "通知记录", "id,status", "delivery-ui,success"],
] as const;

for (const [dataset, label, header, row] of datasets) {
  test(`report export downloads the requested ${dataset} CSV with its data`, async ({ api, page }) => {
    installMenuPatrolReads(api, user);
    const csv = `${header}\n${row}\n`;
    const period = dataset === "usage" ? "2026-08" : "";
    api.define("GET", `/api/admin/export/${dataset}`, () => ({ body: csv, contentType: "text/csv" }), query => {
      expect(Object.fromEntries(query)).toEqual(period ? { period } : {});
    });
    await page.goto("/reports/");
    if (period) {
      await page.getByLabel("用量导出范围").selectOption("month");
      await page.getByLabel("账期", { exact: true }).fill(period);
    }
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTitle(`导出 ${label}`, { exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`tokenstation-${dataset}${period ? "-" + period : ""}.csv`);
    expect(await readFile((await download.path())!, "utf8")).toBe(csv);
    const history = page.getByRole("row").filter({ hasText: download.suggestedFilename() });
    await expect(history).toBeVisible();
    const [repeat] = await Promise.all([
      page.waitForEvent("download"),
      history.getByRole("button", { name: "重新下载", exact: true }).click(),
    ]);
    expect(repeat.suggestedFilename()).toBe(download.suggestedFilename());
    expect(await readFile((await repeat.path())!, "utf8")).toBe(csv);
    expect(api.calls.filter(call => call.path === `/api/admin/export/${dataset}`)).toHaveLength(1);
  });
}

const historyLists = [
  { view: "approvals", endpoint: "approvals", record: (key: string) => ({ requester: key, trigger: "api_key_create", resource_type: "api_key", status: "pending" }) },
  { view: "alert-events", endpoint: "alerts", record: (key: string) => ({ code: key, severity: "warning", message: "Probe is slow" }) },
  { view: "alert-deliveries", endpoint: "alert-deliveries", record: (key: string) => ({ alert_id: key, channel: "webhook", status: "success" }) },
  { view: "monitors", endpoint: "resources/monitors", record: (key: string) => ({ name: key, status: "active", fields: { target_type: "model", model: "fixture-model" } }) },
  { view: "sqlite-backups", endpoint: "sqlite/backups", record: (key: string) => ({ name: key, file_name: key + ".sqlite3", status: "completed", trigger: "manual", size_bytes: 32 }) },
] as const;

for (const operator of [user, securityOperator]) {
  test.describe(`history navigation as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    for (const { view, endpoint, record } of historyLists.filter(item => operator.role === "admin" || ["approvals", "alert-events", "alert-deliveries"].includes(item.view))) {
      test(`${view} paginates real rows and resets to the first page after a search`, async ({ api, page }) => {
        installMenuPatrolReads(api, operator);
        const key = (index: number) => `patrol-row-${String(index).padStart(2, "0")}`;
        api.replaceResponse("GET", `/api/admin/${endpoint}`, {
          data: Array.from({ length: 21 }, (_, index) => ({ id: `row-${index}`, created_at: fixedTime, ...record(key(index)) })),
        });
        await page.goto(`/${view}/`);
        const table = page.getByRole("table");
        await expect(table.getByText(key(0), { exact: true })).toBeVisible();
        await expect(table.getByText(key(20), { exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await expect(table.getByText(key(20), { exact: true })).toBeVisible();
        const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
        await search.fill(key(0));
        await expect(table.getByText(key(0), { exact: true })).toBeVisible();
        await expect(table.getByText(key(20), { exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
      });
    }
  });
}

for (const operator of [user, securityOperator, teamOperator]) {
  test.describe(`approval decisions as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("approval operators approve and reject different pending requests and see their new states", async ({ api, page }) => {
      installMenuPatrolReads(api, operator);
      const path = "/api/admin/approvals";
      const pending = ["批准此申请", "驳回此申请"].map((requester, index) => ({
        id: `approval-${index}`, requester, trigger: operator.role === "security_admin" ? "budget_change" : "api_key_create",
        resource_type: operator.role === "security_admin" ? "budgets" : "api_key", status: "pending", created_at: fixedTime,
      }));
      api.replaceResponse("GET", path, { data: pending });
      for (const [index, action, status] of [[0, "approve", "approved"], [1, "reject", "rejected"]] as const) {
        api.define("POST", `${path}/${pending[index].id}/${action}`, ({ body }) => {
          expect(body).toEqual({});
          pending[index].status = status;
          api.replaceResponse("GET", path, { data: pending });
          return { json: {} };
        });
      }
      await page.goto("/approvals/");
      for (const [requester, action, result] of [["批准此申请", "批准", "已批准"], ["驳回此申请", "驳回", "已驳回"]]) {
        const row = page.getByRole("row").filter({ hasText: requester });
        await row.getByRole("button", { name: action, exact: true }).click();
        await expect(row.getByRole("cell", { name: result, exact: true })).toBeVisible();
        await expect(row.getByRole("button", { name: action, exact: true })).toHaveCount(0);
      }
    });
  });
}

test("running a health check refreshes the displayed status and latency", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const path = "/api/admin/resources/monitors";
  const monitor = { id: "fixture-monitor", name: "检查模型", status: "active", fields: { target_type: "model", last_status: "unknown" } };
  api.replaceResponse("GET", path, { data: [monitor] });
  api.define("POST", `${path}/${monitor.id}/run`, ({ body }) => {
    expect(body).toEqual({});
    api.replaceResponse("GET", path, { data: [{
      ...monitor, fields: { ...monitor.fields, last_status: "healthy", latency_ms: 43, last_message: "探测已成功" },
    }] });
    return { json: {} };
  });
  await page.goto("/monitors/");
  const row = page.getByRole("row").filter({ hasText: monitor.name });
  await row.getByRole("button", { name: "立即检测", exact: true }).click();
  await expect(row).toContainText("探测已成功");
  await expect(row).toContainText("43ms");
});

for (const operator of [user, securityOperator]) {
  test.describe(`alert delivery as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("sending an alert adds a delivery record the operator can filter", async ({ api, page }) => {
      installMenuPatrolReads(api, operator);
      const alert = { id: "send-fixture", code: "PATROL_ALERT", message: "示例告警", severity: "warning", created_at: fixedTime };
      api.replaceResponse("GET", "/api/admin/alerts", { data: [alert] });
      api.define("POST", `/api/admin/alerts/${alert.id}/deliver`, ({ body }) => {
        expect(body).toEqual({});
        api.replaceResponse("GET", "/api/admin/alert-deliveries", { data: [
          { id: "delivery-fixture", alert_id: alert.id, channel: "webhook", status: "success", created_at: fixedTime },
          { id: "other-fixture", alert_id: "unrelated-alert", channel: "email", status: "failed", created_at: fixedTime },
        ] });
        return { json: {} };
      });
      await page.goto("/alert-events/");
      await page.getByRole("row").filter({ hasText: alert.code }).getByRole("button", { name: "发送", exact: true }).click();
      await expect(page.getByText("PATROL_ALERT 已发送", { exact: true })).toBeVisible();
      await page.locator(".sidebar").getByRole("button", { name: "通知记录", exact: true }).click();
      await expect(page.getByRole("cell", { name: "unrelated-alert", exact: true })).toBeVisible();
      await page.getByRole("searchbox", { name: "搜索名称、ID、状态" }).fill(alert.id);
      await expect(page.getByRole("row").filter({ hasText: alert.id })).toContainText("webhook");
      await expect(page.getByRole("cell", { name: "unrelated-alert", exact: true })).toHaveCount(0);
    });
  });
}

test("backup creation, download, restore confirmation and deletion operate on the same record", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const path = "/api/admin/sqlite/backups";
  const backup = { id: "backup-ui", name: "操作验证备份", file_name: "backup-ui.sqlite3", size_bytes: 26, status: "completed", trigger: "manual", created_at: fixedTime };
  const contents = "synthetic backup contents\n";
  api.define("POST", path, ({ body }) => {
    expect(body).toEqual({ expire_days: 7 });
    api.replaceResponse("GET", path, { data: [backup] });
    return { json: backup };
  });
  api.define("GET", `${path}/${backup.id}/download`, () => ({ body: contents, contentType: "application/octet-stream" }));
  api.define("POST", `${path}/${backup.id}/restore`, ({ body }) => {
    expect(body).toEqual({ confirmation: "RESTORE backup-ui" });
    api.replaceResponse("GET", path, { data: [{ ...backup, size_bytes: 29, restored_at: fixedTime }] });
    return { json: {} };
  });
  api.define("DELETE", `${path}/${backup.id}`, () => {
    api.replaceResponse("GET", path, { data: [] });
    return { json: {} };
  });
  await page.goto("/sqlite-backups/");
  await page.getByRole("button", { name: "创建备份", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("spinbutton", { name: /^保留天数/ }).fill("7");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: backup.name });
  await expect(row).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "下载", exact: true }).click()]);
  expect(download.suggestedFilename()).toBe(backup.file_name);
  expect(await readFile((await download.path())!, "utf8")).toBe(contents);
  page.once("dialog", prompt => prompt.accept("RESTORE backup-ui"));
  await row.getByRole("button", { name: "恢复", exact: true }).click();
  await expect(row).toContainText("29 B");
  await row.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
});

test("project listing filters and pages, and creation and rename persist the main team before deletion", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const team = { id: "operations-team", name: "操作验证团队", status: "active" };
  api.replaceResponse("GET", "/api/admin/resources/teams", { data: [team] });
  const path = "/api/admin/projects";
  const created = { id: "operations-project", name: "客户项目-新增", status: "active", team_id: team.id,
    teams: [{ team_id: team.id, is_primary: true, role: "maintainer" }] };
  const updated = { ...created, name: "客户项目-已修改" };
  const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
  const seed = Array.from({ length: 21 }, (_, index) => ({
    ...created, id: `fixture-project-${index + 1}`, name: `基准项目-${String(index + 1).padStart(2, "0")}`,
  }));
  const reload = (operations: Array<typeof created>) => {
    const data = [...operations, ...seed];
    api.replaceResponse("GET", path, { data });
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, projects: data });
  };
  reload([]);
  api.define("POST", path, ({ body }) => {
    expect(body).toMatchObject({ name: created.name, team_id: team.id, status: "active" });
    reload([{ ...created, teams: [] }]);
    return { status: 201, json: { ...created, teams: [] } };
  });
  api.define("POST", `${path}/${created.id}/teams`, ({ body }) => {
    expect(body).toEqual({ team_id: team.id, role: "maintainer" });
    reload([created]);
    return { status: 201, json: created.teams[0] };
  });
  api.define("PATCH", `${path}/${created.id}`, ({ body }) => {
    expect(body).toMatchObject({ name: updated.name, team_id: team.id, status: "active" });
    reload([updated]);
    return { json: updated };
  });
  api.define("DELETE", `${path}/${created.id}`, () => {
    reload([]);
    return { json: {} };
  });
  await page.goto("/projects/");
  const projectRow = (name: string) => page.getByRole("row").filter({ hasText: name });
  await expect(projectRow(seed[0].name)).toBeVisible();
  await expect(projectRow(seed[20].name)).toHaveCount(0);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(projectRow(seed[20].name)).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  await search.fill(seed[0].name);
  await expect(projectRow(seed[0].name)).toBeVisible();
  await expect(projectRow(seed[20].name)).toHaveCount(0);
  await search.fill("");
  await page.getByRole("button", { name: "新建客户项目并配置客户团队", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("请输入项目名称").fill(created.name);
  await dialog.getByRole("combobox", { name: /^主团队/ }).selectOption(team.id);
  await dialog.getByRole("button", { name: /创建(?:客户)?项目$/, exact: true }).click();
  await expect(page.getByText("项目已创建，团队权限已配置", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭窗口", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: created.name });
  await expect(row).toContainText(team.name);
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(dialog.getByPlaceholder("请输入项目名称")).toHaveValue(created.name);
  await dialog.getByPlaceholder("请输入项目名称").fill(updated.name);
  await dialog.getByRole("button", { name: "保存更改", exact: true }).click();
  await expect(page.getByText("项目设置已保存", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭窗口", exact: true }).click();
  const renamed = page.getByRole("row").filter({ hasText: updated.name });
  await expect(renamed).toContainText(team.name);
  await renamed.getByRole("button", { name: "删除", exact: true }).click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(renamed).toHaveCount(0);
});

test("an administrator filters and pages API keys and can cancel or confirm deletion", async ({ api, page }) => {
  installMenuPatrolReads(api, user);
  const path = "/api/admin/api-keys";
  const key = { id: "remove-key-ui", name: "待删除 Key", key_prefix: "sk_fixture", key_suffix: "1234", project_id: "prj_ui",
    owner_user_id: user.id, status: "active", allowed_models: [], limits: {} };
  const seed = Array.from({ length: 20 }, (_, index) => ({
    ...key, id: `keep-key-${index + 1}`, name: `保留 Key ${String(index + 1).padStart(2, "0")}`,
  }));
  api.replaceResponse("GET", path, { data: [...seed, key] });
  api.define("DELETE", `${path}/${key.id}`, ({ body }) => {
    expect(body).toBeUndefined();
    api.replaceResponse("GET", path, { data: seed });
    return { json: {} };
  });
  await page.goto("/api-keys/");
  const row = page.getByRole("row").filter({ hasText: key.name });
  await expect(page.getByRole("row").filter({ hasText: seed[0].name })).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(row).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索名称、ID、状态" });
  await search.fill(key.name);
  await expect(page.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
  const remove = row.getByRole("button", { name: "删除", exact: true });
  const dialog = page.getByRole("dialog");
  await remove.click();
  await expect(dialog).toContainText(key.name);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(row).toBeVisible();
  expect(api.calls.filter(call => call.method === "DELETE")).toHaveLength(0);
  await remove.click();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
  await search.fill("");
  await expect(page.getByRole("row").filter({ hasText: seed[0].name })).toBeVisible();
});

for (const view of ["models", "providers"] as const) {
  test(`${view} delete the filtered item after navigating to the next page`, async ({ api, page }) => {
    installMenuPatrolReads(api, user);
    const path = `/api/admin/${view}`;
    const records = Array.from({ length: 21 }, (_, index) => {
      const name = `operation-item-${String(index + 1).padStart(2, "0")}`;
      return view === "models"
        ? { ...model, id: name, name, metadata: { directory_role: "external" } }
        : { id: name, name, type: "mock", priority: index + 1, status: "active", healthy: true };
    });
    const [first, last] = [records[0], records[20]];
    const replace = (rows: typeof records) => api.replaceResponse("GET", path, { data: rows });
    replace(records);
    api.define("DELETE", `${path}/${last.id}`, () => {
      replace(records.filter(item => item.id !== last.id));
      return { json: {} };
    });
    await page.goto(`/${view}/`);
    if (view === "models") {
      await page.getByRole("combobox", { name: "展示方式" }).selectOption("table");
      await page.getByRole("combobox", { name: "发布状态" }).selectOption("all");
    }
    const row = (name: string) => page.getByRole("row").filter({ hasText: name });
    await expect(row(first.name)).toBeVisible();
    await expect(row(last.name)).toHaveCount(0);
    await page.getByRole("button", { name: "下一页", exact: true }).click();
    await expect(row(last.name)).toBeVisible();
    const search = page.getByPlaceholder(view === "models" ? "搜索对外模型、Provider 或上游模型" : "搜索名称、ID、状态", { exact: true });
    await search.fill(last.name);
    await expect(row(first.name)).toHaveCount(0);
    await row(last.name).getByRole("button", { name: "删除", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(last.name);
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(row(last.name)).toHaveCount(0);
    await search.fill("");
    await expect(row(first.name)).toBeVisible();
  });
}

test("the platform administrator searches and pages administrative audit records", async ({ page, api }) => {
  installMenuPatrolReads(api, user);
  api.replaceResponse("GET", "/api/admin/audit/events", { data: Array.from({ length: 21 }, (_, index) => ({
    id: `event-${index}`, actor_name: index === 20 ? "Unique Audit Actor" : "Regular Audit Actor",
    action: "update", resource_type: "project", resource_id: `audit-object-${index}`, status: "success", created_at: fixedTime,
  })) });
  await page.goto("/audit/");
  await page.getByRole("combobox", { name: "日志类型", exact: true }).selectOption("admin");
  const audit = page.getByRole("region", { name: "后台操作审计", exact: true });
  const first = audit.getByText("audit-object-0", { exact: true });
  const last = audit.getByText("audit-object-20", { exact: true });
  await expect(first).toBeVisible();
  await expect(last).toHaveCount(0);
  await audit.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(last).toBeVisible();
  await expect(first).toHaveCount(0);
  const search = audit.getByRole("searchbox", { name: "搜索后台操作审计", exact: true });
  await search.fill("regular audit actor");
  await expect(first).toBeVisible();
  await expect(last).toHaveCount(0);
  await search.fill("unique audit actor");
  await expect(audit.getByRole("row")).toHaveCount(2);
  await expect(last).toBeVisible();
});

for (const operator of allOperators) {
  test.describe(`request audit as ${operator.role}`, () => {
    test.use({ sessionUser: operator });

    test("audit paginates and searches on the server, then opens role-scoped detail", async ({ api, page }) => {
      // This endpoint pages on the server, so assert every dispatched page and keyword.
      if (operator.team_id) {
        api.respond("GET", `/api/admin/teams/${operator.team_id}/wallet`, {
          wallet: { team_id: operator.team_id, balance_micros: 0 }, currency: "USD", paid_calls_enabled: false,
        });
      }
      api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [] } }), query => {
        expect(Object.fromEntries(query)).toEqual(
          ["team_leader", "user", "consumer"].includes(operator.role) ? { page: "1", page_size: "1000", limit: "1000" } : {},
        );
      });
      if (operator.role === "consumer") api.respond("GET", "/api/admin/wallet", { balance_micros: 0, available_micros: 0 });
      api.respond("GET", "/api/admin/audit/events", { data: [] });
      // Admins and team leaders load the user directory for the account filter.
      if (["admin", "team_leader"].includes(operator.role)) api.respond("GET", "/api/admin/users", { data: [user] });
      api.define("GET", "/api/admin/audit/requests", ({ query }) => {
        const pageNumber = Number(query.get("page"));
        const search = query.get("q");
        const total = search ? 1 : 21;
        const data = Array.from({ length: search || pageNumber === 2 ? 1 : 20 }, (_, index) => ({
          id: `audit-${pageNumber}-${index}`, request_id: search || `request-${pageNumber}-${index}`,
          created_at: fixedTime, project_id: project.id, model: "patrol-audit-model", status_code: 200, latency_ms: 42,
        }));
        return { json: {
          data, pagination: { page: pageNumber, page_size: 20, total, total_pages: search ? 1 : 2 },
          summary: { all: total, ok: total, error: 0, average_latency_ms: 42 },
        } };
      }, query => {
        expect(query.get("page_size")).toBe("20");
        expect(query.get("status")).toBe("all");
        expect(["1", "2"]).toContain(query.get("page"));
        expect(["", "audit-keyword"]).toContain(query.get("q"));
        if (query.get("q")) expect(query.get("page")).toBe("1");
      });
      api.respond("GET", "/api/admin/audit/requests/audit-keyword", {
        log: { id: "audit-detail", request_id: "audit-keyword", created_at: fixedTime,
          project_id: project.id, model: "patrol-audit-model", status_code: 200, latency_ms: 42 },
        usage: [], attempts: [], payload: { id: "audit-payload", request_id: "audit-keyword",
          request_body: "Synthetic request visible to administrators", response_body: "Synthetic response visible to administrators", created_at: fixedTime },
      });
      await page.goto("/audit/");
      const table = page.getByRole("table");
      await expect(table.getByText("request-1-0", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(table.getByText("request-2-0", { exact: true })).toBeVisible();
      await page.getByPlaceholder("搜索请求历史", { exact: true }).fill("audit-keyword");
      const match = table.getByText("audit-keyword", { exact: true });
      await expect(match).toBeVisible();
      await expect(table.getByText("request-2-0", { exact: true })).toHaveCount(0);
      await match.click();
      const detail = page.locator(".request-detail-panel");
      await expect(detail.locator(".request-id-line")).toContainText("audit-keyword");
      if (operator.role === "admin") {
        await detail.getByText("展开报文内容", { exact: true }).click();
        await expect(detail.getByText("Synthetic request visible to administrators", { exact: true })).toBeVisible();
      } else {
        await expect(detail.getByRole("region", { name: "请求与响应", exact: true })).toHaveCount(0);
      }
    });
  });
}

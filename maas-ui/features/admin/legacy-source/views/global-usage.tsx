import { Alert, Button, RefreshButton, EmptyState, FilterBar, Select, SummaryGrid, SummaryPanel, Workspace, WorkspacePanel } from "@/components/ui";
import { useCustomerTerminology } from "../../i18n/customer-copy";
import { useEffect, useState, type ReactNode } from "react";
import { appRole } from "../../core/navigation";
import type { AdminUser, ApiContext, AppData, UsageBreakdownRow } from "../core/types";
import type { UsageRange, UsageReport } from "../core/usage-report-types";
import { apiKeyAuditLabel, costCenterLabel, findProvider, projectName, providerResourceAuditLabel, usageMemberLabel } from "../domain/entities";
import { compactNumber, formatMoney, formatNumber } from "../domain/formatting";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";
import { DataSection, SimpleTable } from "../shared/ui";
import { UsageReportChart } from "./usage-report-chart";
import { UsageSummaryCards } from "../../views/usage-summary";

const ranges: UsageRange[] = ["all", "today", "7d", "30d"];

function rangeLabel(range: UsageRange) {
  return { today: tx("今日"), "7d": tx("7 天"), "30d": tx("30 天"), all: tx("全部") }[range];
}

type ReportState = { range: UsageRange; api: ApiContext; report?: UsageReport; error?: string };

export function GlobalUsageView({ api, data, user, renderReport }: {
  api: ApiContext;
  data: AppData;
  user: AdminUser;
  renderReport?: (data: AppData, label: string) => ReactNode;
}) {
  const ui = useCustomerTerminology();
  const [range, setRange] = useState<UsageRange>("all");
  const [result, setResult] = useState<ReportState>();
  const [refreshing, setRefreshing] = useState(true);
  const [revision, setRevision] = useState(0);
  const current = result?.range === range && result.api.baseURL === api.baseURL && result.api.adminToken === api.adminToken ? result : undefined;
  const report = current?.report;
  const error = current?.error;

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const controller = new AbortController();
    async function load() {
      if (inFlight) return;
      inFlight = true;
      setRefreshing(true);
      try {
        const response = await adminFetch(api, `/api/admin/usage/report?range=${range}`, { signal: controller.signal });
        if (!response.ok) throw new Error(await readAdminError(response, tx("用量统计加载失败")));
        const payload = await response.json() as UsageReport;
        if (payload.range !== range || !payload.summary || !payload.breakdown || !Array.isArray(payload.timeseries)) throw new Error(tx("用量统计加载失败"));
        if (active) setResult({ range, api, report: payload });
      } catch (reason) {
        if (active && !isAuthExpiredError(reason)) setResult({ range, api, error: reason instanceof Error ? reason.message : tx("用量统计加载失败") });
      } finally {
        inFlight = false;
        if (active) setRefreshing(false);
      }
    }
    void load();
    const interval = window.setInterval(() => void load(), 30_000);
    return () => { active = false; controller.abort(); window.clearInterval(interval); };
  }, [api, range, revision]);

  const scopedData = report ? { ...data, summary: report.summary, breakdown: report.breakdown, timeseries: report.timeseries } : undefined;
  return <Workspace as="section" className="global-usage" aria-label={tx("全局用量")}>
    <WorkspacePanel stack>
      <FilterBar>
        <Select aria-label={tx("用量时间范围")} value={range} onChange={event => setRange(event.target.value as UsageRange)}>
          {ranges.map(value => <option key={value} value={value}>{rangeLabel(value)}</option>)}
        </Select>
        <RefreshButton onClick={() => setRevision(value => value + 1)} refreshing={refreshing} />
      </FilterBar>
      <div className="global-usage-context">
        <span>{report ? usageWindowLabel(report) : rangeLabel(range)}</span>
        <span>{tx("每 30 秒刷新")}</span>
      </div>
      {error ? <Alert title={tx("用量统计加载失败")} actions={<Button variant="secondary" type="button" onClick={() => setRevision(value => value + 1)}>{tx("重试")}</Button>}>{error === tx("用量统计加载失败") ? null : error}</Alert> : null}
      {!error && !report ? <EmptyState compact announce title={tx("正在加载用量…")} /> : null}
      {report && scopedData ? <>
        <SummaryGrid layout="stack" aria-busy={refreshing}>
          <UsageSummaryCards summary={report.summary} scope={{ kind: "period", personal: appRole(user.role) === "user" }} />
          <UsageReportChart report={report} />
          <UsageReportBreakdowns key={range} data={scopedData} user={user} report={report} />
        </SummaryGrid>
        {renderReport ? <details open className="global-usage-details"><summary>{ui("客户团队与成员报告")}</summary><SummaryGrid layout="stack">{renderReport(scopedData, rangeLabel(range))}</SummaryGrid></details> : null}
      </> : null}
    </WorkspacePanel>
  </Workspace>;
}

function UsageReportBreakdowns({ data, user, report }: { data: AppData; user: AdminUser; report: UsageReport }) {
  const ui = useCustomerTerminology();
  const role = appRole(user.role);
  const breakdown = report.breakdown;
  return <>
    <SummaryGrid layout="cards">
      <UsageTable title={tx("模型用量")} label={tx("模型")} rows={breakdown.models ?? []} paginationKey="usage-models" name={row => row.id} />
      {role === "admin" ? <UsageTable title={ui("项目归因")} label={ui("项目")} rows={breakdown.projects ?? []} paginationKey="usage-projects" name={row => projectName(data, row.id)} /> : null}
    </SummaryGrid>
    <details open className="global-usage-details">
      <summary>{tx("更多用量明细")}</summary>
      <SummaryGrid layout="stack">
        <SummaryGrid layout="cards">
          {role === "team_leader" ? <UsageTable title={tx("成员用量")} label={tx("成员")} rows={breakdown.members ?? []} paginationKey="usage-members" name={row => usageMemberLabel(data, row.id)} /> : null}
          <UsageTable title={tx("API Key 用量")} label="API Key" rows={breakdown.api_keys ?? []} paginationKey="usage-api-keys" name={row => apiKeyAuditLabel(data, row.id)} />
          {role === "admin" ? <UsageTable title={tx("供应商用量")} label={tx("供应商")} rows={breakdown.providers ?? []} paginationKey="usage-providers" name={row => findProvider(data, row.id)?.name || row.id} /> : null}
          {role === "admin" ? <UsageTable title={tx("资源账号用量")} label={tx("资源账号")} rows={breakdown.provider_resources ?? []} paginationKey="usage-resources" description={(breakdown.provider_resources ?? []).some(row => row.id === "unknown") ? tx("未关联资源账号：包含使用供应商直接凭证或未记录资源账号归属的用量。") : undefined} name={row => providerResourceAuditLabel(data, row.id)} /> : null}
          {role === "admin" ? <UsageTable title={tx("成本中心用量")} label={tx("成本中心")} rows={breakdown.cost_centers ?? []} paginationKey="usage-cost-centers" name={row => costCenterLabel(data, row.id)} /> : null}
        </SummaryGrid>
        <DataSection title="Token 类型"><SimpleTable columns={["类型", "Token"]} numericColumns={[1]} rows={[
          [tx("输入（不含缓存）"), compactNumber(Math.max(0, report.summary.input_tokens - (report.summary.cached_input_tokens ?? 0) - (report.summary.cache_write_input_tokens ?? 0)))],
          [tx("缓存读"), compactNumber(report.summary.cached_input_tokens ?? 0)],
          [tx("缓存写"), compactNumber(report.summary.cache_write_input_tokens ?? 0)],
          [tx("输出"), compactNumber(report.summary.output_tokens)],
        ]} /></DataSection>
      </SummaryGrid>
    </details>
  </>;
}

function UsageTable({ title, label, rows, name, paginationKey, description }: {
  title: string; label: string; rows: UsageBreakdownRow[]; name: (row: UsageBreakdownRow) => string; paginationKey: string; description?: string;
}) {
  return <SummaryPanel heading={title} aria-label={title} description={description}>
    <SimpleTable tableLayout="scroll" columns={[label, "用量记录", "Token", "缓存读", "成本"]} paginationKey={paginationKey} numericColumns={[1, 2, 3, 4]} rows={rows.map(row => [
      name(row), formatNumber(row.request_count), compactNumber(row.total_tokens), compactNumber(row.cached_input_tokens ?? 0), usageMoney(row.estimated_cost_usd),
    ])} />
  </SummaryPanel>;
}

function usageMoney(value: number) {
  return "$" + formatMoney(value);
}

function usageWindowLabel(report: UsageReport) {
  if (!report.window_start) return formatTranslationTemplate(tx("{range} · {timezone}"), { range: rangeLabel(report.range), timezone: report.timezone });
  const formatter = new Intl.DateTimeFormat(languageLocale(), { dateStyle: "medium", timeStyle: "short", timeZone: report.timezone });
  return formatTranslationTemplate(tx("{start} – {end} · {timezone}"), {
    start: formatter.format(new Date(report.window_start)), end: formatter.format(new Date(report.window_end)), timezone: report.timezone,
  });
}

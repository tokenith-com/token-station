import { OverviewDonut } from "./overview-donut";
import { OverviewUsageSummary, usageTrendDelta } from "./usage-summary";
import { Button, UnstyledButton, FilterBar, MetricCard, MetricGrid, Select, SummaryGrid, SummaryPanel, Workspace, WorkspacePanel } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { Activity, BarChart3, Boxes, Check, CircleDollarSign, Code2, Database, FileText, Gauge, KeyRound, LayoutDashboard, Server, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { appRole, canAccessView } from "../core/navigation";
import { type AdminUser, type ApiContext, type AppData, type AppRole, type RequestLog, type UsageBreakdownRow, type UsagePoint, type ViewKey } from "../core/types";
import { apiKeyAuditLabel, apiKeyAuditParts, findProvider, providerResourceAuditLabel } from "../domain/entities";
import { formatPercentOrDash, compactNumber, countPlaygroundModels, formatDashboardMoney, formatMoney, formatNumber } from "../domain/formatting";
import { countWithUnit, languageLocale, tx } from "../i18n/runtime";
import { hasUsage } from "./usage-billing";

export function OverviewView({
  api: _api,
  data,
  user,
  onSelectView,
}: {
  api: ApiContext;
  data: AppData;
  user: AdminUser;
  onSelectView: (view: ViewKey) => void;
}) {
  const [range, setRange] = useState<OverviewRangeKey>("7d");
  const [chartMetric, setChartMetric] = useState<OverviewMetricKey>("requests");
  const role = appRole(user.role);

  if (role === "team_leader" || role === "user" || role === "consumer") {
    return <RoleOverviewContent data={data} user={user} />;
  }

  const series = overviewRangePoints(data, range);
  const providerRows = overviewProviderShareRows(data);
  const topModels = overviewTopModelRows(data);
  const chartValue = overviewMetricValue(series, chartMetric);

  return (
    <Workspace className="overview-report">
      <WorkspacePanel stack>
        <FilterBar>
          <Select aria-label={tx("报表时间范围")} value={range} onChange={event => setRange(event.target.value as OverviewRangeKey)}>
            {overviewRangeOptions.map(item => <option key={item.key} value={item.key}>{tx(item.label)}</option>)}
          </Select>
          <Select aria-label={tx("趋势指标")} value={chartMetric} onChange={event => setChartMetric(event.target.value as OverviewMetricKey)}>
            {overviewMetricOptions.map(item => <option key={item.key} value={item.key}>{tx(item.label)}</option>)}
          </Select>
        </FilterBar>

        <OverviewRoleWorkbench data={data} user={user} onSelectView={onSelectView} />

        <OverviewUsageSummary data={data} user={user} series={series} providerCaption={overviewProviderCaption(data)} />

        <SummaryGrid layout="split">
          <SummaryPanel
            heading={tx("成本与用量趋势")}
            description={<span className="overview-trend-value">
              <strong>{chartValue.value}</strong>
              <span>{chartValue.delta}</span>
              <em>· {overviewRangeLabel(range)}</em>
            </span>}
          >
            <OverviewTrendChart metric={chartMetric} points={series} />
          </SummaryPanel>

          <SummaryGrid layout="stack">
            <OverviewProviderShare rows={providerRows} />
            <OverviewTopModels rows={topModels} />
          </SummaryGrid>
        </SummaryGrid>
      </WorkspacePanel>
    </Workspace>
  );
}

function RoleOverviewContent({ data, user }: { data: AppData; user: AdminUser }) {
  const stats = roleUsageMonitorStats(data);
  const modelCostRows = usageDashboardCostRows(data.breakdown.models ?? [], (row) => modelDisplayName(data, row.id)).slice(0, 5);
  const apiKeyRows = usageDashboardAPIKeyRows(data, user).slice(0, 5);

  return (
    <Workspace as="section" className="role-overview">
      <WorkspacePanel stack>
        <MetricGrid compact>
          <UsageMonitorKPI icon={BarChart3} label="请求量" value={formatNumber(stats.requests)}
            detail={`${formatNumber(stats.failedRequests)} ${tx("失败")}`} />
          <UsageMonitorKPI icon={Check} label="成功率" value={formatPercentOrDash(stats.successRate, stats.requests)}
            detail={`${formatNumber(stats.successRequests)} / ${formatNumber(stats.requests)}`} />
          <UsageMonitorKPI icon={Gauge} label="平均延时" value={stats.avgLatencyMS > 0 ? `${formatNumber(Math.round(stats.avgLatencyMS))} ms` : "—"}
            detail={tx("最近请求")} />
          <UsageMonitorKPI icon={CircleDollarSign} label="总成本" value={`$${formatDashboardMoney(stats.cost)}`}
            detail={`${tx("总 Token")} ${compactNumber(stats.totalTokens)}`} />
          <UsageMonitorKPI icon={Database} label="Token 消耗" value={compactNumber(stats.totalTokens)}
            detail={`${tx("输入")} ${compactNumber(stats.inputTokens)} / ${tx("输出")} ${compactNumber(stats.outputTokens)}`} />
        </MetricGrid>

        <SummaryGrid layout="stretch">
          <SummaryPanel
            heading={tx("调用趋势")}
            description={tx("请求量与 Token 消耗趋势")}
            actions={<div className="usage-monitor-legend">
              <span><i className="calls" />{tx("请求")}</span>
              <span><i className="tokens" />Token</span>
            </div>}
          >
            <UsageMonitorTrafficChart points={overviewRangePoints(data, "7d")} />
          </SummaryPanel>

          <SummaryPanel
            heading={tx("请求健康时间线")}
            description={tx("按时间顺序展示最近 100 条请求：深绿成功、浅绿偏慢、红色失败，灰色表示无请求")}
            actions={<strong className={stats.requests === 0 ? "health-rate empty" : stats.successRate >= 95 ? "health-rate ok" : "health-rate warn"}>{formatPercentOrDash(stats.successRate, stats.requests, 1)}</strong>}
          >
            <UsageHealthTimeline logs={data.logs} />
          </SummaryPanel>

        </SummaryGrid>

        <SummaryGrid layout="stretch">
          <UsageCostRankPanel title="模型成本排行" empty="暂无模型成本数据" rows={modelCostRows} />
          <UsageCostRankPanel title="API Key 成本排行" empty="暂无 API Key 成本数据" rows={apiKeyRows} />
          <SummaryPanel
            heading={tx("Token 结构")}
            description={tx("输入和输出 Token 占比")}
          >
            <TokenMixPanel input={stats.inputTokens} output={stats.outputTokens} total={stats.totalTokens} />
          </SummaryPanel>
        </SummaryGrid>
      </WorkspacePanel>
    </Workspace>
  );
}

export function RoleUsageMonitorDashboard({
  data,
  user,
  onSelectView,
}: {
  data: AppData;
  user: AdminUser;
  onSelectView: (view: ViewKey) => void;
}) {
  const role = appRole(user.role);
  const stats = roleUsageMonitorStats(data);
  const modelCostRows = usageDashboardCostRows(data.breakdown.models ?? [], (row) => modelDisplayName(data, row.id)).slice(0, 5);
  const apiKeyRows = usageDashboardAPIKeyRows(data, user).slice(0, 5);
  const showFailures = role === "consumer";
  const failures = showFailures ? failureLogs(data) : [];
  const generatedAt = new Intl.DateTimeFormat(languageLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());

  return (
    <section className="usage-monitor-dashboard">
      <header className="usage-monitor-status">
        <div className="usage-monitor-title">
          <span className={stats.requests === 0 ? "usage-monitor-dot empty" : stats.successRate >= 95 ? "usage-monitor-dot ok" : stats.successRate >= 85 ? "usage-monitor-dot warn" : "usage-monitor-dot bad"} />
          <div>
            <span>{tx("统计时间")} {generatedAt}</span>
          </div>
        </div>
        <div className="usage-monitor-actions">
          <Button variant="secondary" onClick={() => onSelectView("usage")} type="button">
            <BarChart3 size={15} />
            {tx(role === "team_leader" ? "团队报表" : "用量统计")}
          </Button>
          <Button variant="secondary" onClick={() => onSelectView("audit")} type="button">
            <FileText size={15} />
            {tx("请求日志")}
          </Button>
        </div>
      </header>

      <MetricGrid compact>
        <UsageMonitorKPI label="请求量" value={formatNumber(stats.requests)} detail={countWithUnit(stats.failedRequests, "次失败", "failed", "件失敗", "failed")} icon={BarChart3} />
        <UsageMonitorKPI label="成功率" value={formatPercentOrDash(stats.successRate, stats.requests)} detail={`${formatNumber(stats.successRequests)} / ${formatNumber(stats.requests)}`} icon={Check} />
        <UsageMonitorKPI label="平均延迟" value={stats.avgLatencyMS > 0 ? latencyDisplay(stats.avgLatencyMS) : "—"} detail={stats.zeroLatencyRequests > 0 ? countWithUnit(stats.zeroLatencyRequests, "次无延迟记录", "zero-latency", "件の遅延なし", "zero-latency") : tx("最近请求")} icon={Gauge} />
        <UsageMonitorKPI label="总成本" value={`$${formatDashboardMoney(stats.cost)}`} detail={`${tx("总 Token")} ${compactNumber(stats.totalTokens)}`} icon={CircleDollarSign} />
        <UsageMonitorKPI label="Token 消耗" value={compactNumber(stats.totalTokens)} detail={`${tx("输入")} ${compactNumber(stats.inputTokens)} / ${tx("输出")} ${compactNumber(stats.outputTokens)}`} icon={Database} />
      </MetricGrid>

      <SummaryGrid>
        <SummaryPanel
          heading={tx("调用趋势")}
          description={tx("请求量与 Token 消耗趋势")}
          actions={<div className="usage-monitor-legend">
            <span><i className="calls" />{tx("请求")}</span>
            <span><i className="tokens" />Token</span>
          </div>}
        >
          <UsageMonitorTrafficChart points={overviewRangePoints(data, "7d")} />
        </SummaryPanel>

        <SummaryPanel
          heading={tx("请求健康时间线")}
          description={tx("按时间顺序展示最近 100 条请求：深绿成功、浅绿偏慢、红色失败，灰色表示无请求")}
          actions={<strong className={stats.requests === 0 ? "health-rate empty" : stats.successRate >= 95 ? "health-rate ok" : "health-rate warn"}>{formatPercentOrDash(stats.successRate, stats.requests, 1)}</strong>}
        >
          <UsageHealthTimeline logs={data.logs} />
        </SummaryPanel>

        <SummaryPanel
          heading={tx("Token 结构")}
          description={tx("输入和输出 Token 占比")}
        >
          <TokenMixPanel input={stats.inputTokens} output={stats.outputTokens} total={stats.totalTokens} />
        </SummaryPanel>
      </SummaryGrid>

      <SummaryGrid>
        <UsageCostRankPanel title="模型成本排行" empty="暂无模型成本数据" rows={modelCostRows} />
        <UsageCostRankPanel title="API Key 成本排行" empty="暂无 API Key 成本数据" rows={apiKeyRows} />
        {showFailures ? <RecentFailurePanel logs={failures} data={data} /> : null}
      </SummaryGrid>
    </section>
  );
}

export function UsageMonitorKPI({ label, value, detail, icon: Icon }: {
  label: string;
  value: string;
  detail: string;
  icon: typeof Activity;
}) {
  const ui = useCustomerTerminology();
  return <MetricCard label={<><Icon size={16} aria-hidden="true" />{ui(label)}</>} value={value} detail={detail} />;
}

export function UsageMonitorTrafficChart({ points }: { points: UsagePoint[] }) {
  const rows = points.slice(-10);
  const maxTokens = Math.max(...rows.map((point) => point.total_tokens), 1);
  const maxRequests = Math.max(...rows.map((point) => point.request_count), 1);
  const line = usageMonitorRequestLine(rows, maxRequests);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const xAt = (index: number) => 58 + index * (rows.length <= 1 ? 0 : 620 / (rows.length - 1));
  const active = activeIndex === null ? undefined : rows[activeIndex];
  return (
    <div className="usage-traffic-chart">
      <svg
        viewBox="0 0 720 260"
        role="img"
        aria-label={tx("调用趋势")}
        onPointerLeave={() => setActiveIndex(null)}
        onPointerMove={(event) => {
          if (!rows.length) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const pointerX = ((event.clientX - bounds.left) / bounds.width) * 720;
          setActiveIndex(rows.reduce((nearest, _, index) => (Math.abs(xAt(index) - pointerX) < Math.abs(xAt(nearest) - pointerX) ? index : nearest), 0));
        }}>
        <g className="usage-traffic-grid">
          {[0.25, 0.5, 0.75].map((tick) => <line key={tick} x1="42" x2="700" y1={220 - 178 * tick} y2={220 - 178 * tick} />)}
        </g>
        {active ? <line className="overview-chart-cursor" x1={xAt(activeIndex!)} x2={xAt(activeIndex!)} y1="30" y2="220" /> : null}
        {rows.map((point, index) => {
          const x = xAt(index);
          const height = Math.max(5, (point.total_tokens / maxTokens) * 168);
          return (
            <g key={`${point.date}-${index}`}>
              <rect className="usage-traffic-bar" x={x - 14} y={220 - height} width="28" height={height} rx="8" />
              <text x={x} y="244">{overviewDateLabel(point.date)}</text>
            </g>
          );
        })}
        <path className="usage-traffic-line" d={line} />
      </svg>
      {active ? (
        <div className="overview-chart-tooltip-anchor" style={{ width: `${(xAt(activeIndex!) / 720) * 100}%` }}>
          <div
            className={xAt(activeIndex!) > 720 * 0.65 ? "overview-chart-tooltip usage-traffic-tooltip align-left" : "overview-chart-tooltip usage-traffic-tooltip"}>
            <strong>{overviewDateLabel(active.date)}</strong>
            <span><i />{tx("Token")} <b>{compactNumber(active.total_tokens)}</b></span>
            <span><i className="requests" />{tx("请求数")} <b>{formatNumber(active.request_count)}</b></span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function UsageHealthTimeline({ logs }: { logs: RequestLog[] }) {
  const buckets = usageHealthBuckets(logs, 100);
  const maxTotal = Math.max(1, ...buckets.map((bucket) => bucket.total));
  return (
    <div className="usage-health-timeline">
      <div className="usage-health-bars">
        {buckets.map((bucket, index) => {
          const succeeded = usageHealthBucketSuccess(bucket);
          const tip = bucket.total
            ? `${bucket.label}\n${tx("请求")} ${bucket.total} · ${tx("成功率")} ${((succeeded / bucket.total) * 100).toFixed(1)}%\n${tx("成功")} ${succeeded} · ${tx("偏慢")} ${bucket.warning} · ${tx("失败")} ${bucket.failure}`
            : `${bucket.label}\n${tx("无请求")}`;
          return (
            <div className="usage-health-bar" key={`health-bar-${index}`} title={tip}>
              <div className="usage-health-bar-fill" style={{ height: bucket.total ? `${Math.max(12, (bucket.total / maxTotal) * 100)}%` : "100%" }}>
                {bucket.total === 0 ? <span className="none" /> : null}
                {bucket.failure ? <span className="failure" style={{ flexGrow: bucket.failure }} /> : null}
                {bucket.warning ? <span className="warning" style={{ flexGrow: bucket.warning }} /> : null}
                {bucket.success ? <span className="success" style={{ flexGrow: bucket.success }} /> : null}
              </div>
            </div>
          );
        })}
      </div>
      {buckets[0]?.label ? (
        <div className="usage-health-axis">
          <span>{buckets[0].label}</span>
          <span>{buckets[buckets.length - 1].label}</span>
        </div>
      ) : null}
      <div className="usage-health-legend">
        <span><i className="none" />{tx("无请求")}</span>
        <span><i className="success" />{tx("成功")}</span>
        <span><i className="warning" />{tx("偏慢")}</span>
        <span><i className="failure" />{tx("失败")}</span>
      </div>
    </div>
  );
}

export function TokenMixPanel({ input, output, total }: { input: number; output: number; total: number }) {
  const safeTotal = Math.max(total, input + output, 1);
  const rows = [
    { label: "输入 Token", value: input, className: "input" },
    { label: "输出 Token", value: output, className: "output" },
  ];
  return (
    <div className="token-mix-list">
      <div className="token-mix-total">
        <span>{tx("总 Token")}</span>
        <strong>{compactNumber(total)}</strong>
      </div>
      <div className="token-mix-rows">
        {rows.map((row) => {
          const percent = (row.value / safeTotal) * 100;
          return (
            <div className="token-mix-row" key={row.label}>
              <div>
                <span><i className={row.className} />{tx(row.label)}</span>
                <strong>{compactNumber(row.value)} <em>{percent.toFixed(percent >= 10 ? 0 : 1)}%</em></strong>
              </div>
              <span className="token-mix-bar"><span className={row.className} style={{ width: `${Math.max(1, percent)}%` }} /></span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const usageRankSlots = 5;

export function UsageCostRankPanel({ title, empty, rows }: { title: string; empty: string; rows: UsageDashboardRankRow[] }) {
  const ui = useCustomerTerminology();
  const max = Math.max(...rows.map((row) => row.cost || row.total_tokens), 1);
  const slots = Math.max(usageRankSlots, rows.length);
  return (
    <SummaryPanel
      heading={ui(title)}
      description={tx("按估算成本降序")}
    >
      <div className="usage-rank-list" data-slots={slots}>
        {rows.length ? rows.map((row, index) => {
          const value = row.cost || row.total_tokens;
          const width = Math.max(4, (value / max) * 100);
          return (
            <div className="usage-rank-row" key={row.id || row.label}>
              <span className="usage-rank-index">{index + 1}</span>
              <div>
                <strong title={row.label}>{row.primaryLabel ?? row.label}</strong>
                {row.secondaryLabel ? <span className="usage-rank-account" title={row.secondaryLabel}>{row.secondaryLabel}</span> : null}
                <small>{formatNumber(row.request_count)} {tx("次请求")} · {tx("输入")} {compactNumber(row.input_tokens)} · {tx("输出")} {compactNumber(row.output_tokens)}</small>
                <span className="usage-rank-progress"><span style={{ width: `${width}%` }} /></span>
              </div>
              <em>${formatMoney(row.cost)}</em>
            </div>
          );
        }) : (
          <div className="compact-empty">{tx(empty)}</div>
        )}
      </div>
    </SummaryPanel>
  );
}

function failureLogs(data: AppData) {
  return data.logs
    .filter((log) => requestLogFailed(log))
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
    .slice(0, 5);
}

export function RecentFailurePanel({ logs, data }: { logs: RequestLog[]; data: AppData }) {
  return (
    <SummaryPanel
      heading={tx("最近失败请求")}
      description={tx("定位错误码、模型和延迟")}
    >
      <div className="usage-failure-list">
        {logs.length ? logs.map((log) => (
          <div className="usage-failure-row" key={log.id || log.request_id}>
            <div>
              <strong>{log.error_code || `HTTP ${log.status_code}`}</strong>
              <span>{log.model || "-"} · {providerFailureLabel(data, log)}</span>
            </div>
            <em>{latencyDisplay(log.latency_ms)}</em>
          </div>
        )) : (
          <div className="compact-empty">{tx("暂无失败请求")}</div>
        )}
      </div>
    </SummaryPanel>
  );
}

export type OverviewWorkbenchItem = {
  title: string;
  description: string;
  status: "ready" | "attention" | "next";
  statusLabel: string;
  target: ViewKey;
  action: string;
  icon: typeof Activity;
};

export function OverviewRoleWorkbench({
  data,
  user,
  onSelectView,
}: {
  data: AppData;
  user: AdminUser;
  onSelectView: (view: ViewKey) => void;
}) {
  const role = appRole(user.role);
  const can = (view: ViewKey) => canAccessView(user, view);
  const guideStorageKey = overviewWorkbenchStorageKey(user, role);
  const projects = data.projects.filter((project) => project.status === "active" || project.status === "");
  const activeProviders = data.providers.filter((provider) => provider.status === "active");
  const healthyProviders = activeProviders.filter((provider) => provider.healthy);
  const activeRoutes = data.summary.active_route_count || data.routes.filter((route) => route.status === "active").length;
  const apiKeys = data.summary.api_key_count || data.keys.length;
  const callableModels = data.summary.playground_model_count ?? data.summary.active_model_count ??
    (countPlaygroundModels(data.models) || data.models.filter((model) => model.status === "active").length);
  const requestCount = data.summary.request_count;
  const setupScore = overviewSetupScore(role, {
    projects: projects.length,
    activeProviders: activeProviders.length,
    healthyProviders: healthyProviders.length,
    activeRoutes,
    apiKeys,
    callableModels,
    requestCount,
  });
  const items = overviewWorkbenchItems(role, {
    projects: projects.length,
    activeProviders: activeProviders.length,
    healthyProviders: healthyProviders.length,
    activeRoutes,
    apiKeys,
    callableModels,
    requestCount,
  }).filter((item) => can(item.target));
  const primary = items.find((item) => item.status !== "ready") ?? items[0];
  const secondaryItems = primary ? items.filter((item) => item.title !== primary.title) : items;
  const setupComplete = setupScore.ready >= setupScore.total;
  const [guidePreference, setGuidePreference] = useState<"show" | "hide">(() => overviewWorkbenchInitialPreference(guideStorageKey, setupComplete));

  useEffect(() => {
    setGuidePreference(overviewWorkbenchInitialPreference(guideStorageKey, setupComplete));
  }, [guideStorageKey, setupComplete]);

  function dismissGuide(reason: "dismissed" | "opened") {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(guideStorageKey, reason);
    }
    setGuidePreference("hide");
  }

  function openGuideTarget(target: ViewKey) {
    dismissGuide("opened");
    onSelectView(target);
  }

  if (setupComplete || guidePreference !== "show" || !primary) return null;

  return (
    <section className={`overview-workbench role-${role}`}>
      <div className="overview-workbench-main">
        <div className="overview-workbench-controls">
          <div className="overview-readiness">
            <span>{tx("就绪度")}</span>
            <strong>{setupScore.ready}/{setupScore.total}</strong>
            <small>{tx(setupScore.label)}</small>
          </div>
          <UnstyledButton className="icon-button workbench-dismiss" onClick={() => dismissGuide("dismissed")} type="button" title={tx("不再提示")}>
            <X size={15} />
          </UnstyledButton>
        </div>
      </div>

      <div className="overview-primary-action">
        <div>
          <span className={`workbench-status ${primary.status}`}>{tx(primary.statusLabel)}</span>
          <strong>{tx(primary.title)}</strong>
          <small>{tx(primary.description)}</small>
        </div>
        <Button variant="primary" onClick={() => openGuideTarget(primary.target)} type="button">
          {tx(primary.action)}
        </Button>
      </div>

      <div className="overview-workbench-grid">
        {secondaryItems.map((item) => {
          const Icon = item.icon;
          return (
            <UnstyledButton className="overview-workbench-item" key={item.title} onClick={() => openGuideTarget(item.target)} type="button">
              <span className={`workbench-icon ${item.status}`}>
                <Icon size={16} />
              </span>
              <span className="workbench-item-body">
                <span className={`workbench-status ${item.status}`}>{tx(item.statusLabel)}</span>
                <strong>{tx(item.title)}</strong>
                <small>{tx(item.description)}</small>
              </span>
            </UnstyledButton>
          );
        })}
      </div>
    </section>
  );
}

export function overviewWorkbenchStorageKey(user: AdminUser, role: AppRole) {
  const userKey = user.id || user.username || user.email || "anonymous";
  return `tokenhub.overview.workbench.v1.${role}.${userKey}`;
}

export function overviewWorkbenchInitialPreference(storageKey: string, setupComplete: boolean): "show" | "hide" {
  if (typeof window === "undefined") return setupComplete ? "hide" : "show";
  if (setupComplete) {
    window.localStorage.setItem(storageKey, "completed");
    return "hide";
  }
  if (window.localStorage.getItem(storageKey)) return "hide";
  window.localStorage.setItem(storageKey, "shown");
  return "show";
}

export function overviewSetupScore(role: AppRole, stats: OverviewWorkbenchStats) {
  const checks = overviewReadinessChecks(role, stats);
  const ready = checks.filter(Boolean).length;
  return {
    ready,
    total: checks.length,
    label: ready === checks.length ? "关键路径已就绪" : "仍有待处理项",
  };
}

export type OverviewWorkbenchStats = {
  projects: number;
  activeProviders: number;
  healthyProviders: number;
  activeRoutes: number;
  apiKeys: number;
  callableModels: number;
  requestCount: number;
};

export function overviewReadinessChecks(role: AppRole, stats: OverviewWorkbenchStats) {
  switch (role) {
    case "admin":
      return [stats.activeProviders > 0, stats.healthyProviders > 0, stats.activeRoutes > 0, stats.projects > 0];
    case "team_leader":
      return [stats.projects > 0, stats.apiKeys > 0, stats.callableModels > 0, stats.requestCount > 0];
    default:
      return [stats.apiKeys > 0, stats.callableModels > 0, stats.requestCount > 0];
  }
}

export function overviewWorkbenchItems(role: AppRole, stats: OverviewWorkbenchStats): OverviewWorkbenchItem[] {
  switch (role) {
    case "admin":
      return [
        {
          title: "接入 Provider",
          description: stats.activeProviders > 0 ? `${formatNumber(stats.healthyProviders)}/${formatNumber(stats.activeProviders)} 个渠道健康` : "还没有可用 Provider",
          status: stats.healthyProviders > 0 ? "ready" : "attention",
          statusLabel: stats.healthyProviders > 0 ? "已就绪" : "待处理",
          target: "providers",
          action: "查看 Provider",
          icon: Server,
        },
        {
          title: "配置模型路由",
          description: stats.activeRoutes > 0 ? `${formatNumber(stats.activeRoutes)} 条启用路由` : "模型需要路由后才能调用",
          status: stats.activeRoutes > 0 ? "ready" : "attention",
          statusLabel: stats.activeRoutes > 0 ? "已就绪" : "待处理",
          target: "routes",
          action: "配置路由",
          icon: Boxes,
        },
        {
          title: "组织接入",
          description: "身份源、角色和默认授权集中在系统设置",
          status: "next",
          statusLabel: "建议",
          target: "settings",
          action: "查看身份源",
          icon: ShieldCheck,
        },
        {
          title: "成本与用量",
          description: stats.requestCount > 0 ? `${formatNumber(stats.requestCount)} 次请求可分析` : "暂无请求数据",
          status: stats.requestCount > 0 ? "ready" : "next",
          statusLabel: stats.requestCount > 0 ? "可分析" : "待观察",
          target: "usage",
          action: "查看用量",
          icon: Gauge,
        },
      ];
    case "team_leader":
      return [
        {
          title: "项目空间",
          description: stats.projects > 0 ? `${formatNumber(stats.projects)} 个项目可管理` : "先创建团队项目",
          status: stats.projects > 0 ? "ready" : "attention",
          statusLabel: stats.projects > 0 ? "已就绪" : "待处理",
          target: "projects",
          action: "管理项目",
          icon: LayoutDashboard,
        },
        {
          title: "Key 管理",
          description: stats.apiKeys > 0 ? `${formatNumber(stats.apiKeys)} 个 Key 已发放` : "项目需要 Key 才能接入应用",
          status: stats.apiKeys > 0 ? "ready" : "attention",
          statusLabel: stats.apiKeys > 0 ? "已就绪" : "待发放",
          target: "api-keys",
          action: "管理 Key",
          icon: KeyRound,
        },
        {
          title: "团队用量",
          description: stats.requestCount > 0 ? "已有请求，可按项目和成员归因" : "调用后会形成团队报表",
          status: stats.requestCount > 0 ? "ready" : "next",
          statusLabel: stats.requestCount > 0 ? "可分析" : "待观察",
          target: "usage",
          action: "查看报表",
          icon: BarChart3,
        },
        {
          title: "调用文档",
          description: "项目 Key、Base URL 和模型接口都在文档里",
          status: "next",
          statusLabel: "建议",
          target: "gateway",
          action: "查看文档",
          icon: Code2,
        },
      ];
    default:
      return [
        {
          title: "Key 管理",
          description: stats.apiKeys > 0 ? `${formatNumber(stats.apiKeys)} 个 Key 可用于调用` : "创建或领取项目 Key",
          status: stats.apiKeys > 0 ? "ready" : "attention",
          statusLabel: stats.apiKeys > 0 ? "已就绪" : "待处理",
          target: "api-keys",
          action: "查看 Key",
          icon: KeyRound,
        },
        {
          title: "可用模型",
          description: stats.callableModels > 0 ? `${formatNumber(stats.callableModels)} 个模型可查看` : "暂无可见模型",
          status: stats.callableModels > 0 ? "ready" : "attention",
          statusLabel: stats.callableModels > 0 ? "可查看" : "待开通",
          target: "models",
          action: "查看模型",
          icon: Boxes,
        },
        {
          title: "调用文档",
          description: "复制 Base URL、curl 和 OpenAI SDK 示例",
          status: "next",
          statusLabel: "下一步",
          target: "gateway",
          action: "打开文档",
          icon: Code2,
        },
        {
          title: "我的用量",
          description: stats.requestCount > 0 ? `${formatNumber(stats.requestCount)} 次请求可查看` : "调用后会形成个人用量",
          status: stats.requestCount > 0 ? "ready" : "next",
          statusLabel: stats.requestCount > 0 ? "可分析" : "待观察",
          target: "usage",
          action: "查看用量",
          icon: BarChart3,
        },
      ];
  }
}

export type OverviewRangeKey = "7d" | "30d" | "month";

export type OverviewMetricKey = "requests" | "tokens" | "cost";

export const overviewRangeOptions: Array<{ key: OverviewRangeKey; label: string }> = [
  { key: "7d", label: "7 天" },
  { key: "30d", label: "30 天" },
  { key: "month", label: "本月" },
];

export const overviewMetricOptions: Array<{ key: OverviewMetricKey; label: string }> = [
  { key: "requests", label: "请求" },
  { key: "tokens", label: "Token" },
  { key: "cost", label: "成本" },
];

export function OverviewTrendChart({ metric, points }: { metric: OverviewMetricKey; points: UsagePoint[] }) {
  const values = points.map((point) => usagePointMetric(point, metric));
  const width = 900;
  const height = 330;
  const left = 52;
  const right = 24;
  const top = 28;
  const bottom = 46;
  const baseline = height - bottom;
  const line = overviewLinePath(values, width - left - right, baseline - top, 0, left, top);
  const area = line ? `${line} L ${width - right} ${baseline} L ${left} ${baseline} Z` : "";
  const max = Math.max(...values, 1);
  const ticks = [0.25, 0.5, 0.75];
  const labels = overviewAxisLabels(points);

  return (
    <div className="overview-chart-wrap">
      <svg className="overview-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={tx("成本与用量趋势")}>
        <defs>
          <linearGradient id="overviewArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => {
          const y = baseline - (baseline - top) * tick;
          return (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y} y2={y} />
              <text x={8} y={y + 4}>{overviewMetricDisplay(max * tick, metric)}</text>
            </g>
          );
        })}
        <path className="overview-chart-area" d={area} />
        <path className="overview-chart-line" d={line} />
        {labels.map((item) => (
          <text className="overview-axis-label" key={`${item.label}-${item.x}`} x={item.x} y={height - 10}>{item.label}</text>
        ))}
      </svg>
    </div>
  );
}

export function OverviewProviderShare({ rows }: { rows: Array<{ id: string; label: string; percent: number; value: number; cost: number }> }) {
  const totalCost = rows.reduce((sum, row) => sum + row.cost, 0);
  return (
    <SummaryPanel heading={tx("Provider 成本占比")}>
      <div className="overview-share-content">
        <OverviewDonut rows={rows}>
          <div>
            <strong>{`$${formatMoney(totalCost)}`}</strong>
            <span>{tx("总成本")}</span>
          </div>
        </OverviewDonut>
        <div className="overview-share-list">
          {rows.length ? rows.map((row, index) => (
            <div className="overview-share-row" key={row.id}>
              <span className={`overview-share-dot color-${index}`} />
              <span>{row.label}</span>
              <strong>{row.percent}%</strong>
            </div>
          )) : (
            <div className="compact-empty">{tx("暂无 Provider 成本数据")}</div>
          )}
        </div>
      </div>
    </SummaryPanel>
  );
}

export function OverviewTopModels({ rows }: { rows: UsageBreakdownRow[] }) {
  const max = Math.max(...rows.map((row) => row.request_count), 1);
  return (
    <SummaryPanel heading={tx("Top 模型 · 调用量")}>
      <div className="overview-top-list">
        {rows.length ? rows.map((row) => (
          <div className="overview-top-row" key={row.id}>
            <div>
              <span>{row.id}</span>
              <em>{formatNumber(row.request_count)}</em>
            </div>
            <span className="overview-progress">
              <span style={{ width: `${Math.max(4, Math.round((row.request_count / max) * 100))}%` }} />
            </span>
          </div>
        )) : (
          <div className="compact-empty">{tx("暂无模型调用数据")}</div>
        )}
      </div>
    </SummaryPanel>
  );
}

export function overviewRangePoints(data: AppData, range: OverviewRangeKey) {
  const source = data.timeseries
    .slice()
    .sort((left, right) => left.date.localeCompare(right.date));
  if (range === "7d") return source.slice(-7);
  if (range === "30d") return source.slice(-30);
  const latestMonth = source.at(-1)?.date.slice(0, 7);
  const monthPoints = latestMonth ? source.filter((point) => point.date.startsWith(latestMonth)) : source;
  return monthPoints.length ? monthPoints : source.slice(-30);
}

export function usagePointMetric(point: UsagePoint, metric: OverviewMetricKey) {
  if (metric === "tokens") return point.total_tokens;
  if (metric === "cost") return point.estimated_cost_usd;
  return point.request_count;
}

export function overviewMetricValue(points: UsagePoint[], metric: OverviewMetricKey) {
  const values = points.map((point) => usagePointMetric(point, metric));
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    value: overviewMetricDisplay(total, metric),
    delta: usageTrendDelta(values),
  };
}

export function overviewMetricDisplay(value: number, metric: OverviewMetricKey) {
  if (metric === "cost") return `$${formatMoney(value)}`;
  if (metric === "tokens") return compactNumber(value);
  return formatNumber(Math.round(value || 0));
}

export function overviewRangeLabel(range: OverviewRangeKey) {
  if (range === "7d") return tx("近 7 天");
  if (range === "30d") return tx("近 30 天");
  return tx("本月");
}

export function overviewLinePath(values: number[], width: number, height: number, pad = 0, offsetX = 0, offsetY = 0) {
  if (!values.length) return "";
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const usableWidth = Math.max(1, width - pad * 2);
  const usableHeight = Math.max(1, height - pad * 2);
  return values
    .map((value, index) => {
      const x = offsetX + pad + (values.length === 1 ? usableWidth : (index / (values.length - 1)) * usableWidth);
      const y = offsetY + pad + usableHeight - ((value - min) / span) * usableHeight;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

export function overviewAxisLabels(points: UsagePoint[]) {
  if (!points.length) return [];
  const indexes = [0, Math.floor((points.length - 1) / 3), Math.floor(((points.length - 1) * 2) / 3), points.length - 1];
  const unique = Array.from(new Set(indexes));
  const left = 52;
  const right = 24;
  const width = 900 - left - right;
  return unique.map((index) => ({
    x: left + (points.length === 1 ? 0 : (index / (points.length - 1)) * width),
    label: overviewDateLabel(points[index].date),
  }));
}

export function overviewDateLabel(date: string) {
  const [, , month, day] = date.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? [];
  return month && day ? `${month}/${day}` : date;
}

export function overviewProviderShareRows(data: AppData) {
  const source = (data.breakdown.providers ?? [])
    .filter((row) => row.estimated_cost_usd > 0 || row.request_count > 0)
    .sort((left, right) => right.estimated_cost_usd - left.estimated_cost_usd || right.request_count - left.request_count);
  const rows = source.length ? source.slice(0, 3) : data.providers.slice(0, 3).map((provider) => ({
    id: provider.id,
    request_count: 0,
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
  }));
  const total = rows.reduce((sum, row) => sum + row.estimated_cost_usd, 0);
  const fallbackTotal = rows.reduce((sum, row) => sum + row.request_count, 0);
  return rows.map((row) => {
    const value = total > 0 ? row.estimated_cost_usd : row.request_count;
    const denominator = total > 0 ? total : fallbackTotal;
    return {
      id: row.id,
      label: findProvider(data, row.id)?.name || row.id || "其他",
      cost: row.estimated_cost_usd,
      value,
      percent: denominator > 0 ? Math.round((value / denominator) * 100) : 0,
    };
  });
}

export function overviewTopModelRows(data: AppData) {
  const breakdownRows = (data.breakdown.models ?? [])
    .filter((row) => row.request_count > 0 || row.total_tokens > 0)
    .sort((left, right) => right.request_count - left.request_count || right.total_tokens - left.total_tokens)
    .slice(0, 4);
  if (breakdownRows.length) return breakdownRows;

  const logs = new Map<string, UsageBreakdownRow>();
  for (const log of data.logs) {
    const id = log.model || "-";
    const current = logs.get(id) ?? {
      id,
      request_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      estimated_cost_usd: 0,
    };
    current.request_count += 1;
    logs.set(id, current);
  }
  const logRows = Array.from(logs.values()).sort((left, right) => right.request_count - left.request_count).slice(0, 4);
  if (logRows.length) return logRows;

  return data.models.slice(0, 4).map((model) => ({
    id: model.name,
    request_count: 0,
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
  }));
}

export type UsageDashboardRankRow = UsageBreakdownRow & {
  label: string;
  // Rows with a long label split it so the account gets its own line instead of
  // being cut off by the single-line ellipsis.
  primaryLabel?: string;
  secondaryLabel?: string;
  cost: number;
};

export function roleUsageMonitorStats(data: AppData) {
  const requests = data.summary.request_count;
  const failedRequests = data.summary.errors;
  const successRequests = data.summary.success_count ?? Math.max(0, requests - failedRequests);
  const latencyLogs = data.logs.filter((log) => log.latency_ms > 0);
  const avgLatencyMS = latencyLogs.length
    ? Math.round(latencyLogs.reduce((sum, log) => sum + log.latency_ms, 0) / latencyLogs.length)
    : 0;
  return {
    requests,
    failedRequests,
    successRequests,
    successRate: requests > 0 ? (successRequests / requests) * 100 : 100,
    avgLatencyMS,
    zeroLatencyRequests: Math.max(0, data.logs.length - latencyLogs.length),
    inputTokens: data.summary.input_tokens,
    outputTokens: data.summary.output_tokens,
    totalTokens: data.summary.total_tokens,
    cost: data.summary.estimated_cost_usd,
  };
}

export function usageDashboardCostRows(rows: UsageBreakdownRow[], labelFor: (row: UsageBreakdownRow) => string): UsageDashboardRankRow[] {
  return rows
    .filter((row) => hasUsage(row))
    .map((row) => ({ ...row, label: labelFor(row), cost: row.estimated_cost_usd }))
    .sort((left, right) => right.cost - left.cost || right.total_tokens - left.total_tokens || right.request_count - left.request_count);
}

export function usageDashboardAPIKeyRows(data: AppData, currentUser?: AdminUser): UsageDashboardRankRow[] {
  // Members cannot read the user directory, but their own session is authoritative.
  const labelData = currentUser ? { ...data, users: [currentUser, ...data.users.filter(user => user.id !== currentUser.id)] } : data;
  const rows = usageDashboardCostRows(data.breakdown.api_keys ?? [], (row) => apiKeyAuditLabel(labelData, row.id));
  return rows.map((row) => {
    const parts = apiKeyAuditParts(labelData, row.id);
    return parts.account ? { ...row, primaryLabel: parts.key, secondaryLabel: parts.account } : row;
  });
}

export function modelDisplayName(data: AppData, modelID: string) {
  const model = data.models.find((item) => item.name === modelID || item.id === modelID);
  return model?.name || modelID || "-";
}

export function requestLogFailed(log: RequestLog) {
  return log.status_code >= 400 || Boolean(log.error_code);
}

// Success matches the backend KPI (status < 400). A slow but completed request is
// a warning in the timeline, not a failure, so it must still count toward the
// success rate shown in the tooltip.
export function usageHealthBucketSuccess(bucket: { total: number; failure: number }) {
  return Math.max(0, bucket.total - bucket.failure);
}

export function latencyDisplay(value: number) {
  if (!value) return "-";
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 1 : 2)}s`;
  return `${Math.round(value)}ms`;
}

export function overviewProviderCaption(data: AppData) {
  if (data.providers.length === 0) return tx("未配置 Provider");
  const providerIDs = new Set(data.providers.map((provider) => provider.id));
  const snapshots = data.providerMonitoring.filter((snapshot) => providerIDs.has(snapshot.provider?.id));
  const stateLabel = snapshots.length < data.providers.length || snapshots.some((snapshot) => snapshot.state === "unknown")
    ? tx("等待 Provider 观测")
    : snapshots.every((snapshot) => snapshot.state === "healthy")
      ? tx("全部健康")
      : tx("Provider 需要关注");
  const latencies = snapshots
    .map((snapshot) => snapshot.gateway.samples > 0
      ? snapshot.gateway.latency_ms || 0
      : snapshot.active_probe.samples > 0
        ? snapshot.active_probe.latency_ms || 0
        : 0)
    .filter((latency) => latency > 0);
  if (latencies.length === 0) return `${stateLabel} · ${tx("暂无延迟数据")}`;
  const averageLatency = latencies.reduce((sum, latency) => sum + latency, 0) / latencies.length;
  return `${stateLabel} · ${tx("平均延迟")} ${latencyDisplay(averageLatency)}`;
}

export function usageMonitorRequestLine(points: UsagePoint[], maxRequests: number) {
  if (!points.length) return "";
  return points
    .map((point, index) => {
      const x = 58 + index * (points.length <= 1 ? 0 : 620 / (points.length - 1));
      const y = 220 - (point.request_count / Math.max(maxRequests, 1)) * 168;
      return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

export function clampInt(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

export function usageHealthBuckets(logs: RequestLog[], bucketCount: number) {
  const timed = logs
    .map((log) => ({ log, time: Date.parse(log.created_at) }))
    .filter((item) => Number.isFinite(item.time));
  if (timed.length === 0) return Array.from({ length: bucketCount }, () => ({ label: "", total: 0, success: 0, warning: 0, failure: 0 }));
  // 以实际请求的时间范围等分切段
  const start = Math.min(...timed.map((item) => item.time));
  const end = Math.max(...timed.map((item) => item.time)) + 1;
  const step = (end - start) / bucketCount;
  const formatTime = (time: number) => {
    const date = new Date(time);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };
  const buckets = Array.from({ length: bucketCount }, (_, index) => ({
    label: formatTime(start + step * index),
    total: 0,
    success: 0,
    warning: 0,
    failure: 0,
  }));
  for (const { log, time } of timed) {
    const bucket = buckets[Math.min(bucketCount - 1, Math.floor((time - start) / step))];
    bucket.total += 1;
    if (requestLogFailed(log)) bucket.failure += 1;
    else if (log.status_code >= 300 || log.latency_ms >= 5000) bucket.warning += 1;
    else bucket.success += 1;
  }
  return buckets;
}

export function providerFailureLabel(data: AppData, log: RequestLog) {
  if (log.provider_resource_id) return providerResourceAuditLabel(data, log.provider_resource_id);
  if (log.provider_id) return findProvider(data, log.provider_id)?.name || log.provider_id;
  return "-";
}

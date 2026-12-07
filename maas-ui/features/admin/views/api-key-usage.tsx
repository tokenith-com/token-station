import { Alert, Button, Input, InputShell, Select, UnstyledButton, FilterBar } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { ArrowLeft, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { appRole } from "../core/navigation";
import { type AdminUser, type ApiContext, type APIKeyUsageMetrics, type APIKeyUsageResponse, type AppData, type RequestDetail, type RequestLogPage } from "../core/types";
import { apiKeyCustomUsageRange, apiKeyUsageRangeForDays, type APIKeyUsageRange, utcDateInputValue } from "../domain/api-key-usage-range";
import { auditRequestPagePath, type AuditRequestStatus } from "../domain/audit-request-page";
import { findProvider, projectName, providerResourceAuditLabel, usageMemberLabel } from "../domain/entities";
import { formatPercentOrDash, formatLatencyOrDash, compactNumber, formatNumber, formatTime } from "../domain/formatting";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";
import { PaginationControls, type PaginationState } from "../shared/pagination";
import { DataSection, SimpleTable, StatusPill } from "../shared/ui";
import { RequestDetailPanel } from "./audit";

type UsageMetricKey = "request_count" | "total_tokens" | "estimated_cost_usd";

export function APIKeyUsageView({ api, data, user, keyID, onBack }: { api: ApiContext; data: AppData; user: AdminUser; keyID: string; onBack: () => void }) {
  const memberDefault = ["team_leader", "user", "consumer"].includes(appRole(user.role));
  const [rangeOption, setRangeOption] = useState<"1" | "7" | "30" | "90" | "custom">(memberDefault ? "1" : "30");
  const [range, setRange] = useState<APIKeyUsageRange>(() => apiKeyUsageRangeForDays(30));
  const [customFrom, setCustomFrom] = useState(() => utcDateInputValue(range.from));
  const [customTo, setCustomTo] = useState(() => utcDateInputValue(range.to));
  const [usage, setUsage] = useState<APIKeyUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [customError, setCustomError] = useState("");
  const [chartMetric, setChartMetric] = useState<UsageMetricKey>("request_count");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setUsage(null);
    const query = new URLSearchParams(rangeOption === "1" ? { range: "today" } : { from: range.from, to: range.to });
    adminFetch(api, `/api/admin/api-keys/${encodeURIComponent(keyID)}/usage?${query.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readAdminError(response, tx("Key 用量加载失败")));
        return normalizeAPIKeyUsage(await response.json() as Partial<APIKeyUsageResponse>);
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setUsage(payload);
        setCustomFrom(utcDateInputValue(payload.range.from));
        setCustomTo(utcDateInputValue(payload.range.to));
      })
      .catch((reason) => {
        if (controller.signal.aborted || isAuthExpiredError(reason)) return;
        setUsage(null);
        setError(reason instanceof Error ? reason.message : tx("Key 用量加载失败"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, keyID, range, rangeOption]);

  function selectPreset(days: 1 | 7 | 30 | 90) {
    setRangeOption(String(days) as "1" | "7" | "30" | "90");
    setCustomError("");
    setRange(apiKeyUsageRangeForDays(days));
  }

  function applyCustomRange() {
    const next = apiKeyCustomUsageRange(customFrom, customTo);
    if (!next) {
      setCustomError(tx("请选择有效且不超过 366 天的 UTC 日期范围"));
      return;
    }
    setCustomError("");
    setRangeOption("custom");
    setRange(next);
  }

  const key = usage?.key ?? data.keys.find((item) => item.id === keyID);
  return (
    <div className="api-key-usage-page">
      <header className="api-key-usage-head">
        <Button variant="secondary" type="button" onClick={onBack}><ArrowLeft size={16} />{tx("返回 Key 管理")}</Button>
        <div>
          <p className="eyebrow">{tx("API Key 用量")}</p>
          <h1>{key?.name || tx("Key 用量详情")}</h1>
          <p>{tx("查看单个 Key 的请求、Token、成本、额度和错误明细。")}</p>
        </div>
        {key ? <StatusPill status={key.status} /> : null}
      </header>

      {key ? <APIKeyIdentity data={data} keyData={key} /> : null}
      <UsageRangeToolbar
        rangeOption={rangeOption}
        customFrom={customFrom}
        customTo={customTo}
        error={customError}
        onPreset={selectPreset}
        onCustomFrom={setCustomFrom}
        onCustomTo={setCustomTo}
        onApply={applyCustomRange}
      />

      {loading && !usage ? <div className="compact-empty">{tx("正在加载 Key 用量...")}</div> : null}
      {error ? <Alert>{error}</Alert> : null}
      {usage ? (
        <>
          <UsageSummary metrics={usage.summary} />
          <QuotaOverview usage={usage} />
          <DataSection title="用量趋势">
            <FilterBar>
              <Select aria-label={tx("趋势指标")} value={chartMetric} onChange={event => setChartMetric(event.target.value as UsageMetricKey)}>
                <option value="request_count">{tx("请求")}</option>
                <option value="total_tokens">{tx("Token")}</option>
                <option value="estimated_cost_usd">{tx("预估成本")}</option>
              </Select>
            </FilterBar>
            <UsageTrend points={usage.timeseries} metric={chartMetric} />
          </DataSection>
          <div className="two-column api-key-usage-breakdowns">
            <DataSection list title="模型明细">
              <SimpleTable columns={["模型", "请求", "错误率", "平均延迟", "Token", "预估成本"]} rows={usage.models.map((row) => [
                row.id || tx("未知"), formatNumber(row.request_count), formatPercent(row.error_count, row.request_count), formatLatencyOrDash(row.average_latency_ms, row.request_count), compactNumber(row.total_tokens), formatUSD(row.estimated_cost_usd),
              ])} paginationKey="api-key-usage-models" />
            </DataSection>
            <DataSection list title="错误分布">
              <SimpleTable columns={["错误码", "HTTP 状态", "次数", "最近发生"]} rows={usage.errors.map((row) => [
                row.error_code || row.id, row.status_code || "-", formatNumber(row.request_count), row.last_occurred_at ? formatTime(row.last_occurred_at) : "-",
              ])} paginationKey="api-key-usage-errors" />
            </DataSection>
          </div>
          {usage.providers?.length ? <ProviderUsage data={data} rows={usage.providers} /> : null}
          <APIKeyRequestExplorer api={api} data={data} user={user} keyID={keyID} range={usage.range} modelOptions={usage.models.map((row) => row.id).filter(Boolean)} />
        </>
      ) : null}
    </div>
  );
}

function APIKeyIdentity({ data, keyData }: { data: AppData; keyData: APIKeyUsageResponse["key"] }) {
  const ui = useCustomerTerminology();
  const ownerID = keyData.owner_user_id || keyData.metadata?.created_by || "";
  const successor = data.keys.find((item) => item.rotated_from_id === keyData.id);
  return (
    <section className="api-key-identity">
      <IdentityField label="Key" value={`${keyData.key_prefix}...${keyData.key_suffix}`} />
      <IdentityField label={ui("归属项目")} value={projectName(data, keyData.project_id)} />
      <IdentityField label="归属用户" value={ownerID ? usageMemberLabel(data, ownerID) : "-"} />
      <IdentityField label="用途/环境" value={keyData.group || "-"} />
      <IdentityField label="最后使用" value={keyData.last_used_at ? formatTime(keyData.last_used_at) : tx("尚未使用")} />
      <IdentityField label="有效期" value={keyData.expires_at ? formatTime(keyData.expires_at) : tx("长期有效")} />
      <IdentityField label="Key RPM / TPM" value={`${keyLimitText(keyData.rate_limit_rpm)} / ${keyLimitText(keyData.token_limit_tpm, true)}`} />
      <IdentityField label="轮换关系" value={keyData.rotated_from_id ? tx("由旧 Key 轮换生成") : successor ? tx("已轮换为新 Key") : tx("无轮换记录")} />
    </section>
  );
}

function IdentityField({ label, value }: { label: string; value: string }) {
  const ui = useCustomerTerminology();
  return <div><span>{ui(label)}</span><strong>{value}</strong></div>;
}

function UsageRangeToolbar({ rangeOption, customFrom, customTo, error, onPreset, onCustomFrom, onCustomTo, onApply }: {
  rangeOption: "1" | "7" | "30" | "90" | "custom";
  customFrom: string;
  customTo: string;
  error: string;
  onPreset: (days: 1 | 7 | 30 | 90) => void;
  onCustomFrom: (value: string) => void;
  onCustomTo: (value: string) => void;
  onApply: () => void;
}) {
  return (
    <div className="api-key-range-toolbar">
      <Select aria-label={tx("用量时间范围")} value={rangeOption} onChange={event => {
        if (event.target.value !== "custom") onPreset(Number(event.target.value) as 1 | 7 | 30 | 90);
      }}>
        {rangeOption === "custom" && <option value="custom">{tx("自定义时间")}</option>}
        {([1, 7, 30, 90] as const).map(days => <option key={days} value={days}>{formatUsageDays(days)}</option>)}
      </Select>
      <div className="api-key-custom-range">
        <label><span>{tx("开始日期")}</span><Input size="md" aria-label={tx("开始日期")} type="date" value={customFrom} onChange={(event) => onCustomFrom(event.target.value)} /></label>
        <span className="api-key-custom-range-sep" aria-hidden="true">—</span>
        <label><span>{tx("结束日期")}</span><Input size="md" aria-label={tx("结束日期")} type="date" value={customTo} onChange={(event) => onCustomTo(event.target.value)} /></label>
        <Button variant="secondary" type="button" onClick={onApply}>{tx("应用")}</Button>
      </div>
      {error ? <Alert compact>{error}</Alert> : <small>{rangeOption === "1" ? tx("今日按系统统计时区计算；自定义日期以 UTC 为准") : tx("统计日期以 UTC 为准，额度周期使用系统配置的配额时区")}</small>}
    </div>
  );
}

function UsageSummary({ metrics }: { metrics: APIKeyUsageMetrics }) {
  const successCount = metrics.success_count ?? Math.max(0, metrics.request_count - metrics.error_count);
  return (
    <section className="api-key-usage-kpis">
      <UsageKPI label="请求总数" value={formatNumber(metrics.request_count)} detail={formatTranslationTemplate(tx("成功 {success} · 失败 {failure}"), { success: formatNumber(successCount), failure: formatNumber(metrics.error_count) })} />
      <UsageKPI label="成功率" value={formatPercent(successCount, metrics.request_count)} detail={formatTranslationTemplate(tx("平均延迟 {latency}"), { latency: formatLatencyOrDash(metrics.average_latency_ms, metrics.request_count) })} />
      <UsageKPI label="总 Token" value={compactNumber(metrics.total_tokens)} detail={formatTranslationTemplate(tx("输入 {input} · 输出 {output}"), { input: compactNumber(metrics.input_tokens), output: compactNumber(metrics.output_tokens) })} />
      <UsageKPI label="缓存 Token" value={compactNumber(metrics.cached_input_tokens + metrics.cache_write_input_tokens)} detail={formatTranslationTemplate(tx("缓存读 {read} · 缓存写 {write}"), { read: compactNumber(metrics.cached_input_tokens), write: compactNumber(metrics.cache_write_input_tokens) })} />
      <UsageKPI label="推理 Token" value={compactNumber(metrics.reasoning_output_tokens)} detail={tx("包含在输出和总 Token 中")} />
      <UsageKPI label="预估成本" value={formatUSD(metrics.estimated_cost_usd)} detail={tx("按对外模型价格估算")} />
    </section>
  );
}

function UsageKPI({ label, value, detail }: { label: string; value: string; detail: string }) {
  const ui = useCustomerTerminology();
  return <article><span>{ui(label)}</span><strong>{value}</strong><small>{detail}</small></article>;
}

function QuotaOverview({ usage }: { usage: APIKeyUsageResponse }) {
  const limits = usage.quota.effective_limits;
  return (
    <DataSection title="当前 Key 有效额度">
      <div className="api-key-quota-grid">
        <QuotaCard label="今日请求" used={usage.quota.day.usage.requests} limit={limits.daily_requests} />
        <QuotaCard label="本月请求" used={usage.quota.month.usage.requests} limit={limits.monthly_requests} />
        <QuotaCard label="今日 Token" used={usage.quota.day.usage.total_tokens} limit={limits.daily_tokens} tokens />
        <QuotaCard label="本月 Token" used={usage.quota.month.usage.total_tokens} limit={limits.monthly_tokens} tokens />
        <QuotaCard label="今日成本" used={usage.quota.day.usage.cost_usd} limit={limits.daily_cost_usd} money />
        <QuotaCard label="本月成本" used={usage.quota.month.usage.cost_usd} limit={limits.monthly_cost_usd} money />
      </div>
      <div className="api-key-effective-limits">
        <span>{formatTranslationTemplate(tx("RPM {limit}"), { limit: limitText(limits.rate_limit_rpm) })}</span>
        <span>{formatTranslationTemplate(tx("TPM {limit}"), { limit: limitText(limits.token_limit_tpm, true) })}</span>
        <span>{formatTranslationTemplate(tx("最大并发 {limit}"), { limit: limitText(limits.max_concurrency) })}</span>
      </div>
    </DataSection>
  );
}

function QuotaCard({ label, used, limit, money = false, tokens = false }: { label: string; used: number; limit: number; money?: boolean; tokens?: boolean }) {
  const ui = useCustomerTerminology();
  const percent = limit > 0 ? Math.max(0, used / limit * 100) : 0;
  const value = money ? formatUSD(used) : tokens ? compactNumber(used) : formatNumber(used);
  const limitValue = limit > 0 ? (money ? formatUSD(limit) : tokens ? compactNumber(limit) : formatNumber(limit)) : tx("不限");
  return (
    <article className="api-key-quota-card">
      <span>{ui(label)}</span><strong>{value}</strong><small>{formatTranslationTemplate(tx("上限 {limit}"), { limit: limitValue })}</small>
      {limit > 0 ? <div className="api-key-quota-track"><span style={{ width: `${Math.min(100, percent)}%` }} /></div> : null}
      {limit > 0 ? <em>{formatStandalonePercent(percent)}</em> : null}
    </article>
  );
}

export function UsageTrend({ points, metric }: { points: APIKeyUsageResponse["timeseries"]; metric: UsageMetricKey }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  if (!points.length) return <div className="compact-empty">{tx("所选时间范围内暂无用量")}</div>;
  const values = points.map((point) => point[metric]);
  const max = Math.max(...values);
  if (!(max > 0)) return <div className="compact-empty">{tx("所选时间范围内该指标为 0")}</div>;
  const ticks = [1, 0.75, 0.5, 0.25];
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));
  const slotCount = points.length;
  const hoveredPoint = hoveredIndex === null ? null : points[hoveredIndex];
  const hoveredBarTopPercent = hoveredPoint
    ? 100 - Math.max(hoveredPoint[metric] > 0 ? 1.5 : 0, (hoveredPoint[metric] / max) * 100)
    : 0;
  return (
    <div className="api-key-usage-trend" role="img" aria-label={tx("用量趋势")}>
      <div className="api-key-usage-trend-body">
        <div className="api-key-usage-trend-y">
          {ticks.map((tick) => (
            <span key={tick} style={{ top: `${(1 - tick) * 100}%` }}>{formatAxisTick(max * tick, metric)}</span>
          ))}
        </div>
        <div className="api-key-usage-trend-plot-wrap">
          {hoveredPoint ? (
            <div
              className="api-key-usage-trend-tooltip"
              style={{
                left: `${((hoveredIndex! + 0.5) / slotCount) * 100}%`,
                top: `${hoveredBarTopPercent}%`,
              }}
            >
              <strong>{formatUTCDate(hoveredPoint.date)}</strong>
              <span>{formatMetric(hoveredPoint[metric], metric)}</span>
            </div>
          ) : null}
          <svg className="api-key-usage-trend-plot" viewBox="0 0 1000 100" preserveAspectRatio="none">
            {ticks.map((tick) => {
              const y = 100 - tick * 100;
              return <line key={tick} x1="0" x2="1000" y1={y} y2={y} />;
            })}
            {points.map((point, index) => {
              const value = point[metric];
              const slotWidth = 1000 / slotCount;
              const barWidth = slotWidth * 0.72;
              const x = index * slotWidth + (slotWidth - barWidth) / 2;
              const barHeight = Math.max(value > 0 ? 1.5 : 0, (value / max) * 100);
              const isHovered = hoveredIndex === index;
              return (
                <g key={point.date}>
                  <rect
                    className="api-key-usage-trend-hit"
                    height={100}
                    width={slotWidth}
                    x={index * slotWidth}
                    y={0}
                    onMouseEnter={() => setHoveredIndex(index)}
                    onMouseLeave={() => setHoveredIndex(null)}
                  />
                  <rect
                    className={isHovered ? "api-key-usage-trend-bar is-active" : "api-key-usage-trend-bar"}
                    height={barHeight}
                    pointerEvents="none"
                    rx="1.5"
                    width={barWidth}
                    x={x}
                    y={100 - barHeight}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      <div className="api-key-usage-trend-x">
        {points.map((point, index) => (
          <span key={point.date} className={index % labelEvery === 0 || index === points.length - 1 ? "" : "is-spacer"}>
            {index % labelEvery === 0 || index === points.length - 1 ? formatUTCDate(point.date, true) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function ProviderUsage({ data, rows }: { data: AppData; rows: APIKeyUsageResponse["models"] }) {
  return (
    <DataSection list title="Provider 路由表现">
      <SimpleTable columns={["Provider", "资源", "请求", "错误率", "平均延迟", "Token", "预估成本"]} rows={rows.map((row) => [
        findProvider(data, row.id)?.name || row.id || tx("未路由"), providerResourceAuditLabel(data, row.resource_id), formatNumber(row.request_count), formatPercent(row.error_count, row.request_count), formatLatencyOrDash(row.average_latency_ms, row.request_count), compactNumber(row.total_tokens), formatUSD(row.estimated_cost_usd),
      ])} paginationKey="api-key-usage-providers" />
    </DataSection>
  );
}

function APIKeyRequestExplorer({ api, data, user, keyID, range, modelOptions }: { api: ApiContext; data: AppData; user: AdminUser; keyID: string; range: APIKeyUsageRange; modelOptions: string[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AuditRequestStatus>("all");
  const [model, setModel] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [payload, setPayload] = useState<RequestLogPage>({ data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 }, summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 } });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedRequestID, setSelectedRequestID] = useState("");
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  useEffect(() => setPage(1), [keyID, model, query, range, status]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      adminFetch(api, auditRequestPagePath({ page, pageSize, status, query, model, apiKeyID: keyID, since: range.from, until: inclusiveRangeEnd(range.to) }), { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(await readAdminError(response, tx("请求明细加载失败")));
          const raw = await response.json() as Partial<RequestLogPage>;
          return {
            data: Array.isArray(raw.data) ? raw.data : [],
            pagination: { page, page_size: pageSize, total: 0, total_pages: 0, ...raw.pagination },
            summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0, ...raw.summary },
          } as RequestLogPage;
        })
        .then((next) => {
          setPayload(next);
          setSelectedRequestID((current) => next.data.some((item) => item.request_id === current) ? current : (next.data[0]?.request_id ?? ""));
        })
        .catch((reason) => {
          if (controller.signal.aborted || isAuthExpiredError(reason)) return;
          setPayload({ data: [], pagination: { page, page_size: pageSize, total: 0, total_pages: 0 }, summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 } });
          setSelectedRequestID("");
          setError(reason instanceof Error ? reason.message : tx("请求明细加载失败"));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, query.trim() ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, keyID, model, page, pageSize, query, range, status]);

  useEffect(() => {
    if (!selectedRequestID) { setDetail(null); return; }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError("");
    adminFetch(api, `/api/admin/audit/requests/${encodeURIComponent(selectedRequestID)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readAdminError(response, tx("请求详情加载失败")));
        return await response.json() as RequestDetail;
      })
      .then((next) => setDetail({ log: next.log, usage: next.usage ?? [], attempts: next.attempts ?? [], error_detail: next.error_detail ?? null, account: next.account }))
      .catch((reason) => {
        if (controller.signal.aborted || isAuthExpiredError(reason)) return;
        setDetail(null);
        setDetailError(reason instanceof Error ? reason.message : tx("请求详情加载失败"));
      })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [api, selectedRequestID]);

  const pagination = useMemo<PaginationState>(() => ({
    page: Math.min(page, Math.max(1, payload.pagination.total_pages)), pageSize,
    pageCount: Math.max(1, payload.pagination.total_pages),
    startIndex: payload.pagination.total ? (page - 1) * pageSize : 0,
    endIndex: Math.min((page - 1) * pageSize + payload.data.length, payload.pagination.total),
    setPage: (next) => setPage(Math.min(Math.max(1, next), Math.max(1, payload.pagination.total_pages))),
    setPageSize: (next) => { setPageSize(next); setPage(1); },
  }), [page, pageSize, payload]);

  return (
    <DataSection list title="请求明细">
      <div className="api-key-request-filters">
        <InputShell as="label" className="search-box"><Search size={16} /><Input size="md" aria-label={tx("搜索请求")} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tx("搜索请求 ID、模型或错误码")} /></InputShell>
        <Select aria-label={tx("请求状态")} value={status} onChange={(event) => setStatus(event.target.value as AuditRequestStatus)}>
          <option value="all">{tx("全部状态")}</option><option value="ok">{tx("成功")}</option><option value="error">{tx("失败")}</option>
        </Select>
        <Select aria-label={tx("模型筛选")} value={model} onChange={(event) => setModel(event.target.value)}>
          <option value="">{tx("全部模型")}</option>{modelOptions.map((item) => <option key={item} value={item}>{item}</option>)}
        </Select>
      </div>
      <div className="request-history-layout">
        <div className="request-list-panel">
          <div className="request-list-summary">
            <span>{formatTranslationTemplate(tx("请求 {count}"), { count: formatNumber(payload.summary.all) })}</span>
            <span>{formatTranslationTemplate(tx("失败 {count}"), { count: formatNumber(payload.summary.error) })}</span>
            <span>{formatTranslationTemplate(tx("平均延迟 {latency}"), { latency: formatLatencyOrDash(payload.summary.average_latency_ms, payload.summary.all) })}</span>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          {loading && !payload.data.length ? <div className="compact-empty">{tx("正在加载请求明细...")}</div> : null}
          {!loading && !payload.data.length ? <div className="compact-empty">{tx("所选条件下暂无请求")}</div> : null}
          <div className="request-list" role="list">
            {payload.data.map((log) => (
              <UnstyledButton className={`request-list-row ${selectedRequestID === log.request_id ? "active" : ""}`} key={log.request_id} onClick={() => setSelectedRequestID(log.request_id)} type="button">
                <span className="request-row-main"><strong>{log.model || "-"}</strong><span>{log.request_id}</span></span>
                <span className="request-row-meta"><span>{formatTime(log.created_at)}</span><span>{compactNumber(log.total_tokens ?? 0)} Token</span><span>{formatUSD(log.estimated_cost_usd ?? 0)}</span></span>
                <span className="request-row-tail"><StatusPill status={log.status_code >= 400 ? "error" : "ok"} label={String(log.status_code || "-")} /><span>{formatDuration(log.latency_ms)}</span></span>
              </UnstyledButton>
            ))}
          </div>
          <PaginationControls pagination={pagination} totalItems={payload.pagination.total} />
        </div>
        <RequestDetailPanel data={data} requestID={selectedRequestID} detail={detail?.log.request_id === selectedRequestID ? detail : null} loading={detailLoading} error={detailError} showProviderCost={appRole(user.role) === "admin"} role={appRole(user.role)} />
      </div>
    </DataSection>
  );
}

function limitText(value: number | undefined, tokens = false) {
  if (!value || value <= 0) return tx("不限");
  return tokens ? compactNumber(value) : formatNumber(value);
}
function keyLimitText(value: number | undefined, tokens = false) {
  if (value == null) return tx("继承上级");
  if (value <= 0) return tx("不额外限制");
  return tokens ? compactNumber(value) : formatNumber(value);
}
function formatUsageDays(days: number) { return days === 1 ? tx("今日") : formatTranslationTemplate(tx("最近 {days} 天"), { days: formatNumber(days) }); }
function formatDuration(value: number) { return new Intl.NumberFormat(languageLocale(), { maximumFractionDigits: 0 }).format(value || 0) + " ms"; }
function formatUSD(value: number) { return new Intl.NumberFormat(languageLocale(), { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: value >= 1 ? 2 : 4, maximumFractionDigits: value >= 1 ? 2 : 6 }).format(value || 0); }
function formatPercent(numerator: number, denominator: number) { return formatPercentOrDash((numerator / denominator) * 100, denominator, 1); }
function formatStandalonePercent(value: number) { return new Intl.NumberFormat(languageLocale(), { style: "percent", maximumFractionDigits: 1 }).format((value || 0) / 100); }
function formatUTCDate(value: string, compact = false) { return new Intl.DateTimeFormat(languageLocale(), compact ? { month: "2-digit", day: "2-digit", timeZone: "UTC" } : { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)); }
function formatMetric(value: number, metric: UsageMetricKey) {
  if (metric === "estimated_cost_usd") return formatUSD(value);
  if (metric === "total_tokens") return compactNumber(value);
  return formatNumber(value);
}
function formatAxisTick(value: number, metric: UsageMetricKey) {
  if (metric === "estimated_cost_usd") return formatUSD(value);
  if (metric === "total_tokens") return compactNumber(Math.round(value || 0));
  return formatNumber(Math.round(value || 0));
}
function inclusiveRangeEnd(value: string) { return new Date(new Date(value).getTime() - 1).toISOString(); }

const emptyQuotaCounter = { requests: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost_usd: 0 };

// Go 后端空切片会序列化为 null，嵌套对象也可能缺失，这里统一兜底避免页面崩溃。
function normalizeAPIKeyUsage(raw: Partial<APIKeyUsageResponse>): APIKeyUsageResponse {
  const quota: Partial<APIKeyUsageResponse["quota"]> = raw.quota ?? {};
  return {
    ...raw,
    summary: (raw.summary ?? {}) as APIKeyUsageResponse["summary"],
    quota: {
      effective_limits: (quota.effective_limits ?? {}) as APIKeyUsageResponse["quota"]["effective_limits"],
      day: { bucket: quota.day?.bucket ?? "", usage: { ...emptyQuotaCounter, ...quota.day?.usage } },
      month: { bucket: quota.month?.bucket ?? "", usage: { ...emptyQuotaCounter, ...quota.month?.usage } },
    },
    timeseries: Array.isArray(raw.timeseries) ? raw.timeseries : [],
    models: Array.isArray(raw.models) ? raw.models : [],
    errors: Array.isArray(raw.errors) ? raw.errors : [],
    providers: Array.isArray(raw.providers) ? raw.providers : undefined,
  } as APIKeyUsageResponse;
}

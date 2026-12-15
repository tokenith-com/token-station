import { EmptyState, EmptyTableRow, Alert, Button, RefreshButton, DataTableFrame, FilterBar, Input, InputShell, Modal, Select, UnstyledButton } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { ResponseUsageDetails } from "./response-usage-details";
import { RequestPayloadViewer } from "./request-payload-viewer";
import { RequestErrorSummary } from "./request-error-summary";
import { Activity, AlertCircle, Check, Copy, Gauge, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { appRole, canViewAdminAudit } from "../core/navigation";
import { type AdminUser, type ApiContext, type AppData, type AppRole, type RequestDetail, type RequestLog, type RequestLogPage, type RequestLogPagination, type RequestLogSummary, type RequestPayloadLog } from "../core/types";
import { auditRequestPagePath, auditRequestTimeRangeParameters, type AuditRequestStatus, type AuditRequestTimeRange } from "../domain/audit-request-page";
import { copyText } from "../domain/clipboard";
import { apiKeyAuditLabel, apiKeyOwnerUserID, ownerUserLabel, projectName, providerAttemptLabel, providerAuditLabel, providerResourceAuditLabel } from "../domain/entities";
import { formatPercentOrDash, formatLatencyOrDash, compactNumber, formatMoney, formatNumber, formatTime } from "../domain/formatting";
import { actionLabel, enumValueLabel, resourceTypeLabel } from "../domain/labels";
import { countWithUnit, routeAttemptCountText, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError } from "../resources/payloads";
import { DataSection, SimpleTable, StatusPill } from "../shared/ui";
import { PaginationControls, type PaginationState } from "../shared/pagination";

function memberRequestLogViewFor(user: AdminUser) {
  return ["team_leader", "user", "consumer"].includes(appRole(user.role));
}

export function AuditView({ api, data, user }: { api: ApiContext; data: AppData; user: AdminUser }) {
  const [activeAuditTab, setActiveAuditTab] = useState<"requests" | "admin">("requests");
  const [query, setQuery] = useState("");
  const [adminQuery, setAdminQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AuditRequestStatus>("all");
  const [timeRange, setTimeRange] = useState<AuditRequestTimeRange>(() => memberRequestLogViewFor(user) ? "today" : "all");
  const [modelFilter, setModelFilter] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [requestAccounts, setRequestAccounts] = useState<Record<string, string>>({});
  const [requestLogs, setRequestLogs] = useState<RequestLogPage["data"]>([]);
  const [requestPage, setRequestPage] = useState(1);
  const [requestRevision, setRequestRevision] = useState(0);
  const [requestPageSize, setRequestPageSize] = useState(20);
  const [requestPagination, setRequestPagination] = useState<RequestLogPagination>(() => emptyRequestLogPagination(1, 20));
  const [requestSummary, setRequestSummary] = useState<RequestLogSummary>(() => emptyRequestLogSummary());
  const [requestListLoading, setRequestListLoading] = useState(false);
  const [requestListError, setRequestListError] = useState("");
  const [selectedRequestID, setSelectedRequestID] = useState("");
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const showAdminAudit = canViewAdminAudit(user);
  const memberRequestLogView = memberRequestLogViewFor(user);
  const availableModels = useMemo(
    () => [...new Set([...data.models.map((model) => model.name), ...data.logs.map((log) => log.model)].filter(Boolean))].sort((left, right) => left.localeCompare(right)),
    [data.logs, data.models],
  );
  // Members cannot read the user directory, so only admins and team leaders
  // with a visible user list can narrow request logs by account.
  const accountOptions = useMemo(
    () => data.users
      .filter((member) => member.id)
      .map((member) => ({ id: member.id, label: ownerUserLabel(data, member.id) }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    [data],
  );
  const canFilterByAccount = !memberRequestLogView && accountOptions.length > 0;
  // Account labels read "Name / Email" and vary in length, so the select is
  // sized from its longest label to avoid clipping. The CSS caps the width to
  // keep the rest of the toolbar in one row.
  const accountSelectRef = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => {
    const select = accountSelectRef.current;
    if (!select) return;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return;
    context.font = getComputedStyle(select).font;
    const padding = parseFloat(getComputedStyle(select).paddingInlineEnd) || 0;
    const longest = accountOptions.reduce(
      (width, account) => Math.max(width, context.measureText(account.label).width),
      0,
    );
    const wrapper = select.parentElement;
    if (wrapper) wrapper.style.width = longest > 0 ? `${Math.ceil(longest + padding + 1)}px` : "";
  }, [accountOptions]);

  useEffect(() => {
    if (!showAdminAudit && activeAuditTab === "admin") {
      setActiveAuditTab("requests");
    }
  }, [activeAuditTab, showAdminAudit]);

  useEffect(() => {
    if (activeAuditTab !== "requests") return;
    const controller = new AbortController();
    const delay = query.trim() ? 250 : 0;
    setRequestListLoading(true);
    setRequestListError("");
    setRequestLogs([]);
    setRequestPagination(emptyRequestLogPagination(requestPage, requestPageSize));
    setRequestSummary(emptyRequestLogSummary());
    const timeout = window.setTimeout(() => {
      const requestTimeRange = auditRequestTimeRangeParameters(timeRange, new Date());
      adminFetch(api, auditRequestPagePath({
        page: requestPage,
        pageSize: requestPageSize,
        status: statusFilter,
        query,
        model: modelFilter,
        accountUserID: canFilterByAccount ? accountFilter : "",
        ...requestTimeRange,
      }), { signal: controller.signal })
        .then(async (resp) => {
          if (!resp.ok) throw new Error(`request logs ${resp.status}`);
          return (await resp.json()) as RequestLogPage;
        })
        .then((payload) => {
          if (controller.signal.aborted) return;
          if (!payload.pagination || !payload.summary) throw new Error("Invalid request log page");
          const pagination = { ...emptyRequestLogPagination(requestPage, requestPageSize), ...(payload?.pagination ?? {}) };
          setRequestLogs(Array.isArray(payload?.data) ? payload.data : []);
          setRequestPagination(pagination);
          setRequestSummary({ ...emptyRequestLogSummary(), ...(payload?.summary ?? {}) });
          setRequestAccounts(payload.accounts ?? {});
          const lastPage = Math.max(1, Number(pagination.total_pages) || 1);
          if (requestPage > lastPage) setRequestPage(lastPage);
        })
        .catch((err) => {
          if (controller.signal.aborted || isAuthExpiredError(err)) return;
          setRequestListError(tx("连接失败"));
        })
        .finally(() => {
          if (!controller.signal.aborted) setRequestListLoading(false);
        });
    }, delay);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [accountFilter, activeAuditTab, api, canFilterByAccount, modelFilter, query, requestPage, requestPageSize, requestRevision, statusFilter, timeRange]);

  const requestLogPagination = useMemo<PaginationState>(() => {
    const pageCount = Math.max(1, requestPagination.total_pages);
    const page = Math.min(requestPage, pageCount);
    const startIndex = requestPagination.total === 0 ? 0 : (page - 1) * requestPageSize;
    return {
      page,
      pageSize: requestPageSize,
      pageCount,
      startIndex,
      endIndex: Math.min(startIndex + requestLogs.length, requestPagination.total),
      setPage: (nextPage) => setRequestPage(Math.min(Math.max(nextPage, 1), pageCount)),
      setPageSize: (nextPageSize) => {
        setRequestPageSize(nextPageSize);
        setRequestPage(1);
      },
    };
  }, [requestLogs.length, requestPage, requestPageSize, requestPagination.total, requestPagination.total_pages]);

  useEffect(() => {
    if (activeAuditTab !== "requests") return;
    if (!selectedRequestID) return;
    const selectedVisible = requestLogs.some((log) => log.request_id === selectedRequestID);
    if (!selectedVisible) {
      setSelectedRequestID("");
      setDetail(null);
    }
  }, [activeAuditTab, requestLogs, selectedRequestID]);

  useEffect(() => {
    if (activeAuditTab !== "requests") return;
    if (!selectedRequestID) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError("");
    adminFetch(api, `/api/admin/audit/requests/${encodeURIComponent(selectedRequestID)}`, { signal: controller.signal })
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`request detail ${resp.status}`);
        return (await resp.json()) as RequestDetail;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (!payload.log) throw new Error(tx("请求详情数据无效"));
        setDetail({
          log: payload.log,
          usage: payload.usage ?? [],
          attempts: payload.attempts ?? [],
          payload: appRole(user.role) === "admin" ? payload.payload ?? null : null,
          error_detail: payload.error_detail ?? null,
          account: payload.account,
        });
      })
      .catch((err) => {
        if (isAuthExpiredError(err) || controller.signal.aborted) return;
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : tx("请求详情加载失败"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [activeAuditTab, api, selectedRequestID, user.role]);

  const requestStats = useMemo(() => {
    const successRate = requestSummary.all ? (requestSummary.ok / requestSummary.all) * 100 : 0;
    return {
      total: requestSummary.all,
      failures: requestSummary.error,
      averageLatency: requestSummary.average_latency_ms,
      successRate,
    };
  }, [requestSummary]);

  const filters = [
    { key: "all", label: `${tx("全部")} ${formatNumber(requestSummary.all)}` },
    { key: "ok", label: `${tx("成功")} ${formatNumber(requestSummary.ok)}` },
    { key: "error", label: `${tx("失败")} ${formatNumber(requestSummary.error)}` },
  ] as const;
  const timeFilters = [
    { key: "all", label: tx("全部时间") },
    { key: "today", label: tx("今日") },
    { key: "15m", label: tx("最近 15 分钟") },
    { key: "1h", label: tx("最近 1 小时") },
    { key: "24h", label: tx("最近 24 小时") },
  ] as const;

  const auditTypeSelect = !memberRequestLogView && showAdminAudit ? (
    <Select
      aria-label={tx("日志类型")}
      value={activeAuditTab}
      onChange={(event) => {
        setActiveAuditTab(event.target.value as "requests" | "admin");
        setSelectedRequestID("");
      }}
    >
      <option value="requests">{`${tx("大模型请求历史")} (${formatNumber(requestSummary.all)})`}</option>
      <option value="admin">{`${tx("后台操作审计")} (${formatNumber(data.auditEvents.length)})`}</option>
    </Select>
  ) : null;

  return (
    <div className={`audit-view${memberRequestLogView ? " member-audit-view" : ""}`}>
      {activeAuditTab === "requests" || !showAdminAudit ? (
        <DataSection list label="大模型请求历史">
          <div className="request-history">
            <div className="metrics request-metrics">
              <RequestMetric label="总请求" value={formatNumber(requestStats.total)} icon={Activity} />
              <RequestMetric label="成功率" value={formatPercentOrDash(requestStats.successRate, requestStats.total)} icon={Check} />
              <RequestMetric label="失败请求" value={formatNumber(requestStats.failures)} icon={AlertCircle} />
              <RequestMetric label="平均延迟" value={formatLatencyOrDash(requestStats.averageLatency, requestStats.total)} icon={Gauge} />
            </div>

            <div className="list-card request-history-card">
              <FilterBar className="list-card-toolbar request-history-toolbar">
                {auditTypeSelect}
                <InputShell className="request-search">
                  <Search size={15} aria-hidden="true" />
                  <Input
                    aria-label={tx("搜索请求历史")}
                    value={query}
                    onChange={(event) => { setQuery(event.target.value); setRequestPage(1); }}
                    placeholder={tx("搜索请求历史")}
                    title={tx("搜索请求 ID、API Key 名称或 ID、模型、Provider、状态码")}
                  />
                </InputShell>
                <div className="request-history-filters">
                  <Select
                    aria-label={tx("请求状态筛选")}
                    value={statusFilter}
                    onChange={(event) => { setStatusFilter(event.target.value as AuditRequestStatus); setRequestPage(1); }}
                  >
                    {filters.map((filter) => <option key={filter.key} value={filter.key}>{filter.label}</option>)}
                  </Select>
                  <Select
                    aria-label={tx("时间范围")}
                    value={timeRange}
                    onChange={(event) => { setTimeRange(event.target.value as AuditRequestTimeRange); setRequestPage(1); }}
                  >
                    {timeFilters.map((filter) => <option key={filter.key} value={filter.key}>{filter.label}</option>)}
                  </Select>
                  {canFilterByAccount ? (
                    <Select
                      aria-label={tx("账户筛选")}
                      className="request-account-filter"
                      ref={accountSelectRef}
                      value={accountFilter}
                      onChange={(event) => { setAccountFilter(event.target.value); setRequestPage(1); }}
                    >
                      <option value="">{tx("全部账户")}</option>
                      {accountOptions.map((account) => <option key={account.id} value={account.id}>{account.label}</option>)}
                    </Select>
                  ) : null}
                  <Select
                    aria-label={tx("模型筛选")}
                    value={modelFilter}
                    onChange={(event) => { setModelFilter(event.target.value); setRequestPage(1); }}
                  >
                    <option value="">{tx("全部模型")}</option>
                    {availableModels.map((model) => <option key={model} value={model}>{model}</option>)}
                  </Select>
                </div>
                <Button variant="ghost" disabled={!query && statusFilter === "all" && timeRange === "all" && !modelFilter && !accountFilter} onClick={() => {
                  setQuery("");
                  setStatusFilter("all");
                  setTimeRange("all");
                  setModelFilter("");
                  setAccountFilter("");
                  setRequestPage(1);
                }}>{tx("重置")}</Button>
                <RefreshButton onClick={() => setRequestRevision((value) => value + 1)} refreshing={requestListLoading} />
              </FilterBar>

              <div className="request-history-layout">
                <div className="request-list-panel">
                  <DataTableFrame label={tx("请求列表")} className="request-log-table" aria-busy={requestListLoading}>
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{tx("模型与请求 ID")}</th>
                          <th scope="col">{tx("Provider")}</th>
                          <th scope="col">{tx("时间")}</th>
                          {canFilterByAccount ? <th scope="col">{tx("账户")}</th> : null}
                          <th scope="col" data-numeric="true">{tx("Token / 成本")}</th>
                          <th scope="col" data-numeric="true">{tx("状态码 / 延迟")}</th>
                          <th scope="col">{tx("操作")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(requestListError || requestListLoading || requestLogs.length === 0) && (
                          <EmptyTableRow columns={canFilterByAccount ? 7 : 6}>
                            {requestListError ? <Alert>{requestListError}</Alert>
                              : <EmptyState title={requestListLoading ? tx("加载中") : tx("没有匹配的请求记录")} />}
                          </EmptyTableRow>
                        )}
                        {requestLogs.map((log) => (
                          <tr key={log.request_id}
                            className={selectedRequestID === log.request_id ? "clickable-row selected-row" : "clickable-row"}
                            onClick={() => setSelectedRequestID(log.request_id)}>
                            <td>
                              <UnstyledButton className="request-log-link" aria-pressed={selectedRequestID === log.request_id}>
                                <strong>{log.model || "-"}</strong>
                                <code>{log.request_id}</code>
                              </UnstyledButton>
                            </td>
                            <td>{providerAuditLabel(data, log)}</td>
                            <td>{formatTime(log.created_at)}</td>
                            {canFilterByAccount ? <td className="request-log-account">{requestAccounts[log.request_id] || requestAccountLabel(data, log)}</td> : null}
                            <td data-numeric="true">
                              {log.usage_record_count ? (
                                <div className="stacked-cell">
                                  <span>{compactNumber(log.total_tokens ?? 0)} Token</span>
                                  <small>${formatMoney(log.estimated_cost_usd ?? 0)}</small>
                                </div>
                              ) : "—"}
                            </td>
                            <td data-numeric="true">
                              <StatusPill status={log.status_code >= 400 ? "error" : "ok"} label={String(log.status_code || "-")} />
                              <span className="request-log-latency">{formatNumber(log.latency_ms || 0)} ms</span>
                            </td>
                            <td>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedRequestID(log.request_id);
                                }}
                                type="button"
                              >
                                {tx("查看详情")}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </DataTableFrame>
                </div>
              </div>
              <PaginationControls pagination={requestLogPagination} totalItems={requestPagination.total} alwaysVisible disabled={requestListLoading} />
            </div>
          </div>
        </DataSection>
      ) : (
        <DataSection list label="后台操作审计">
          <div className="list-card">
            <FilterBar className="list-card-toolbar">
              {auditTypeSelect}
              <InputShell className="request-search">
                <Search size={15} aria-hidden="true" />
                <Input type="search" aria-label={tx("搜索后台操作审计")} placeholder={tx("搜索后台操作审计")}
                  value={adminQuery} onChange={event => setAdminQuery(event.target.value)} />
              </InputShell>
            </FilterBar>
            <SimpleTable
              columns={["时间", "操作人", "动作", "对象", "对象 ID", "状态", "来源 IP"]}
              paginationKey={JSON.stringify(["admin-audit-events", adminQuery])}
              rows={data.auditEvents.filter(event => [
                event.actor_name, event.actor_user_id, actionLabel(event.action), resourceTypeLabel(event.resource_type),
                event.resource_id, enumValueLabel(event.status), event.ip,
              ].some(value => value?.toLowerCase().includes(adminQuery.trim().toLowerCase()))).map((event) => [
                formatTime(event.created_at),
                event.actor_name || event.actor_user_id || "-",
                actionLabel(event.action),
                resourceTypeLabel(event.resource_type),
                event.resource_id || "-",
                <StatusPill key={event.id} status={event.status === "success" ? "ok" : "error"} label={enumValueLabel(event.status)} />,
                event.ip || "-",
              ])}
            />
          </div>
        </DataSection>
      )}

      <Modal open={Boolean(selectedRequestID)} width="wide" dismissOnBackdrop className="request-detail-modal" title={tx("请求详情")} onClose={() => setSelectedRequestID("")}>
        {selectedRequestID && <RequestDetailPanel
          data={data}
          requestID={selectedRequestID}
          detail={detail?.log?.request_id === selectedRequestID ? detail : null}
          loading={detailLoading}
          error={detailError}
          showProviderCost={showAdminAudit}
          role={appRole(user.role)}
        />}
      </Modal>
    </div>
  );
}

function emptyRequestLogPagination(page: number, pageSize: number): RequestLogPagination {
  return {
    page,
    page_size: pageSize,
    total: 0,
    total_pages: 0,
  };
}

function emptyRequestLogSummary(): RequestLogSummary {
  return {
    all: 0,
    ok: 0,
    error: 0,
    average_latency_ms: 0,
  };
}

export function RequestDetailPanel({
  data,
  requestID,
  detail,
  loading,
  error,
  showProviderCost = true,
  role,
}: {
  data: AppData;
  requestID: string;
  detail: RequestDetail | null;
  loading: boolean;
  error: string;
  showProviderCost?: boolean;
  role?: AppRole;
}) {
  const ui = useCustomerTerminology();
  const [copied, setCopied] = useState(false);

  if (!requestID) {
    return (
      <div className="request-detail-panel" data-empty>
        <EmptyState title={tx("暂无大模型请求记录")} />
      </div>
    );
  }

  if (loading && !detail) {
    return (
      <div className="request-detail-panel">
        <div className="compact-empty">{tx("正在加载请求详情...")}</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="request-detail-panel">
        <Alert>{error}</Alert>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="request-detail-panel">
        <div className="compact-empty">{tx("请选择一条请求")}</div>
      </div>
    );
  }

  const { log } = detail;
  const usageTotals = detail.usage.reduce(
    (sum, item) => ({
      input_tokens: sum.input_tokens + (item.input_tokens || 0),
      cached_input_tokens: sum.cached_input_tokens + (item.cached_input_tokens || 0),
      cache_write_input_tokens: sum.cache_write_input_tokens + (item.cache_write_input_tokens || 0),
      input_audio_tokens: sum.input_audio_tokens + (item.input_audio_tokens || 0),
      output_tokens: sum.output_tokens + (item.output_tokens || 0),
      reasoning_output_tokens: sum.reasoning_output_tokens + (item.reasoning_output_tokens || 0),
      output_audio_tokens: sum.output_audio_tokens + (item.output_audio_tokens || 0),
      accepted_prediction_tokens: sum.accepted_prediction_tokens + (item.accepted_prediction_tokens || 0),
      rejected_prediction_tokens: sum.rejected_prediction_tokens + (item.rejected_prediction_tokens || 0),
      total_tokens: sum.total_tokens + (item.total_tokens || 0),
      estimated_cost_usd: sum.estimated_cost_usd + (item.estimated_cost_usd || 0),
      provider_cost_usd: sum.provider_cost_usd + (item.provider_cost_usd || 0),
    }),
    {
      input_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      input_audio_tokens: 0,
      output_tokens: 0,
      reasoning_output_tokens: 0,
      output_audio_tokens: 0,
      accepted_prediction_tokens: 0,
      rejected_prediction_tokens: 0,
      total_tokens: 0,
      estimated_cost_usd: 0,
      provider_cost_usd: 0,
    },
  );
  const regularInputTokens = Math.max(
    0,
    usageTotals.input_tokens - usageTotals.cached_input_tokens - usageTotals.cache_write_input_tokens - usageTotals.input_audio_tokens,
  );
  const regularOutputTokens = Math.max(
    0,
    usageTotals.output_tokens - usageTotals.reasoning_output_tokens - usageTotals.output_audio_tokens -
      usageTotals.accepted_prediction_tokens - usageTotals.rejected_prediction_tokens,
  );
  const isError = log.status_code >= 400;
  // Everyone below platform administration sees who the request was billed to
  // instead of the internal project they cannot otherwise browse. Platform
  // administrators keep the project and get the account as an extra field.
  const showsProject = role === undefined || role === "admin";

  async function copyRequestID() {
    const success = await copyText(log.request_id);
    setCopied(success);
    if (success) window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="request-detail-panel">
      <div className="request-detail-head">
        <div>
          <span>{tx("请求详情")}</span>
          <strong>{log.model || "-"}</strong>
        </div>
        <StatusPill status={isError ? "error" : "ok"} label={String(log.status_code || "-")} />
      </div>

      <div className="request-id-line">
        <code>{log.request_id}</code>
        <UnstyledButton type="button" className="request-copy-button" onClick={() => void copyRequestID()} title={tx("复制请求 ID")}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </UnstyledButton>
      </div>

      <div className="request-detail-grid">
        <DetailField label="时间" value={formatTime(log.created_at)} />
        <DetailField label="延迟" value={`${log.latency_ms || 0}ms`} />
        <DetailField label="最终 Provider" value={providerAuditLabel(data, log)} />
        <DetailField label="上游模型" value={log.provider_model || "-"} />
      </div>



      {log.error_code ? (
        <RequestErrorSummary code={log.error_code} detail={detail.error_detail} />
      ) : null}

      <div className="request-subsection request-detail-section">
        <div className="request-subsection-title">
          <span>{tx("Token 与成本")}</span>
          <strong>{detail.usage.length ? countWithUnit(detail.usage.length, "条记录", "record", "件の記録") : tx("暂无记录")}</strong>
        </div>
        <div className="request-usage-total">
          <UsageStat label="总量" value={detail.usage.length ? formatNumber(usageTotals.total_tokens) : "—"} />
          <UsageStat label="对外计费" value={detail.usage.length ? `$${formatMoney(usageTotals.estimated_cost_usd)}` : "—"} />
          {showProviderCost ? <UsageStat label="渠道真实成本" value={detail.usage.length ? `$${formatMoney(usageTotals.provider_cost_usd)}` : "—"} /> : null}
        </div>
      </div>

      <details open className="request-secondary-details request-detail-section" key={`metadata-${requestID}`}><summary>{tx("详情")}</summary><div className="request-detail-grid">
        {showsProject ? <DetailField label={ui("项目")} value={projectName(data, log.project_id)} /> : null}
        <DetailField label="账户" value={detail.account || requestAccountLabel(data, log)} />
        <DetailField label="API Key" value={apiKeyAuditLabel(data, log.api_key_id)} />
        <DetailField label="Provider 资源" value={providerResourceAuditLabel(data, log.provider_resource_id)} />
        <DetailField label="作用域策略" value={log.routing_policy_id || tx("无绑定策略")} />
        <DetailField label="策略作用域 / 优先级" value={log.routing_policy_id ? `${tx(log.routing_policy_scope || "-")} / P${log.routing_policy_priority || 0}` : "-"} />
        <DetailField label="客户端 IP" value={log.client_ip || "-"} />
      </div></details>
      {role === "admin" ? <RequestPayloadSection key={requestID} payload={detail.payload ?? null} /> : null}
      <details open className="request-secondary-details request-detail-section" key={`usage-${requestID}`}><summary>{tx("Token 与成本")} · {tx("详情")}</summary>
        {role === "admin" ? <ResponseUsageDetails payload={detail.payload ?? null} /> : <div className="request-usage-breakdown">
          <UsageBreakdownGroup
            label="输入"
            total={usageTotals.input_tokens}
            rows={[
              ["input", regularInputTokens],
              ["input_cached_tokens", usageTotals.cached_input_tokens],
              ["input_cache_write_tokens", usageTotals.cache_write_input_tokens],
              ["input_audio_tokens", usageTotals.input_audio_tokens],
            ]}
          />
          <UsageBreakdownGroup
            label="输出"
            total={usageTotals.output_tokens}
            rows={[
              ["output", regularOutputTokens],
              ["output_reasoning_tokens", usageTotals.reasoning_output_tokens],
              ["output_audio_tokens", usageTotals.output_audio_tokens],
              ["output_accepted_prediction_tokens", usageTotals.accepted_prediction_tokens],
              ["output_rejected_prediction_tokens", usageTotals.rejected_prediction_tokens],
            ]}
          />
        </div>}
      </details>


      <div className="request-subsection">
        <div className="request-subsection-title">
          <span>{tx("路由尝试")}</span>
          <strong>{routeAttemptCountText(detail.attempts.length)}</strong>
        </div>
        {detail.attempts.length === 0 ? (
          <div className="compact-empty">{detail.error_detail?.before_upstream ? tx("请求在路由检查阶段被拒绝，尚未发送到上游。") : tx("没有记录到路由尝试")}</div>
        ) : (
          <div className="attempt-timeline">
            {detail.attempts.map((attempt) => (
              <div className="attempt-row" key={attempt.id || `${attempt.request_id}-${attempt.attempt_index}`}>
                <div className={`attempt-marker ${attempt.status_code >= 400 ? "error" : "ok"}`}>
                  {attempt.attempt_index}
                </div>
                <div className="attempt-content">
                  <div className="attempt-head">
                    <strong>{providerAttemptLabel(data, attempt)}</strong>
                    <StatusPill
                      status={attempt.status_code >= 400 ? "error" : "ok"}
                      label={String(attempt.status_code || "-")}
                    />
                  </div>
                  <div className="attempt-meta">
                    <span>{tx("上游模型")} {attempt.provider_model || "-"}</span>
                    <span>{tx("资源")} {providerResourceAuditLabel(data, attempt.provider_resource_id)}</span>
                    <span>{tx("路由")} {attempt.route_id || "-"}</span>
                  </div>
                  {attempt.error_code || attempt.error_message ? (
                    <p className="attempt-error">
                      {[attempt.error_code, attempt.error_message].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="request-client-agent">
        <span>User-Agent</span>
        <code>{log.user_agent || "-"}</code>
      </div>
    </div>
  );
}

export function DetailField({ label, value }: { label: string; value: React.ReactNode }) {
  const ui = useCustomerTerminology();
  return (
    <div className="detail-field">
      <span>{ui(label)}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function UsageStat({ label, value }: { label: string; value: string }) {
  const ui = useCustomerTerminology();
  return (
    <div className="usage-stat">
      <span>{ui(label)}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function UsageBreakdownGroup({
  label,
  total,
  rows,
}: {
  label: string;
  total: number;
  rows: Array<[string, number]>;
}) {
  const ui = useCustomerTerminology();
  return (
    <div className="usage-breakdown-group">
      <div className="usage-breakdown-head">
        <span>{ui(label)}</span>
        <strong>{formatNumber(total)}</strong>
      </div>
      <div className="usage-breakdown-rows">
        {rows.map(([rowLabel, value]) => (
          <div className="usage-breakdown-row" key={rowLabel}>
            <code>{rowLabel}</code>
            <strong>{formatNumber(value)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

// The account a request was billed to: the attributed member when the call
// carried one, otherwise the Key owner, then the project owner.
export function requestAccountLabel(data: AppData, log: RequestLog) {
  const attributed = (log as RequestLog & { attributed_user_id?: string }).attributed_user_id;
  if (attributed) return ownerUserLabel(data, attributed);
  const key = data.keys.find((item) => item.id === log.api_key_id);
  const ownerUserID = key ? apiKeyOwnerUserID(data, key) : "";
  if (ownerUserID) return ownerUserLabel(data, ownerUserID);
  const project = data.projects.find((item) => item.id === log.project_id);
  return ownerUserLabel(data, project?.owner_user_id ?? "");
}

export function RequestPayloadSection({ payload }: { payload: RequestPayloadLog | null }) {
  return (
    <div className="request-subsection request-detail-section">
      <div className="request-subsection-title">
        <span>{tx("请求与响应")}</span>
        <strong>{payload ? tx("已记录快照") : tx("未记录")}</strong>
      </div>
      {!payload ? (
        <div className="compact-empty">{tx("这条历史记录没有保存 request / response 快照")}</div>
      ) : (
        <RequestPayloadViewer payload={payload} />
      )}
    </div>
  );
}

export function PayloadBlock({ title, body, truncated }: { title: string; body: string; truncated: boolean }) {
  return (
    <div className="payload-block">
      <div className="payload-block-head">
        <span>{title}</span>
        {truncated ? <strong>{tx("已截断")}</strong> : null}
      </div>
      <pre>
        <code>{body}</code>
      </pre>
    </div>
  );
}

export function RequestMetric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number }>;
}) {
  const ui = useCustomerTerminology();
  return (
    <article className="metric compact-metric">
      <div className="metric-label">
        <Icon size={17} />
        {ui(label)}
      </div>
      <div className="metric-value">{value}</div>
    </article>
  );
}

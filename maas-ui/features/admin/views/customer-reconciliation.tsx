import { RequiredMark, ActionBar, Alert, DataTable, EmptyState, FilterBar, FormActionRow, FormSection, Button, RefreshButton, Select, Input, SummaryPanel, Workspace, WorkspacePanel } from "@/components/ui";
import { reportRequest } from "./customer-reconciliation-api";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { type AdminUser, type ApiContext, type AppData } from "../core/types";
import { activeLanguage, languageLocale, tx } from "../i18n/runtime";
import { activeReport, reconciliationBase, reportMonth, reportStatus, type ReportCustomer, type ReportJob, type ReportQuery, type ReportSnapshot } from "../domain/customer-reconciliation";
import { adminFetch, readAdminError } from "../resources/payloads";
import { downloadBlob } from "../resources/governance-config";
import { usePagination } from "../shared/pagination";
import { ReconciliationJobStatus, ReconciliationPreviewJobs } from "./reconciliation-preview-jobs";
import { CustomerReportPreview } from "./customer-reconciliation-preview";
import { CustomerPicker } from "./customer-reconciliation-picker";

export function CustomerReconciliationView({ api, user, data }: { api: ApiContext; user: AdminUser; data: Pick<AppData, "models" | "keys"> }) {
  const formId = useId();
  const [browserZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [tab, setTab] = useState<"consumption" | "history">("consumption");
  const [customers, setCustomers] = useState<ReportCustomer[]>([]);
  const [query, setQuery] = useState<ReportQuery>(() => ({ team_id: "", ...reportMonth(), timezone: browserZone, model: "", key_id: "", locale: activeLanguage === "ru" ? "en" : activeLanguage }));
  const [periodMode, setPeriodMode] = useState("month");
  const [snapshot, setSnapshot] = useState<ReportSnapshot | null>(null);
  const [pending, setPending] = useState<ReportJob | null>(null);
  const [jobs, setJobs] = useState<ReportJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [format, setFormat] = useState("xlsx");
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewStatus, setPreviewStatus] = useState("");
  const [exportSearch, setExportSearch] = useState("");
  const generation = useRef(0);
  const customer = customers.find(item => item.id === query.team_id);
  const timezones = [...new Set([browserZone, "Asia/Shanghai", "UTC", "Asia/Tokyo", "America/New_York", "Europe/London", query.timezone])].filter(Boolean);
  const models = [...new Set([...data.models.map(model => model.name), query.model])].filter(Boolean);
  const keys = new Map(data.keys.filter(key => key.project_id === customer?.project_id).map(key => [key.id, key.name]));
  if (query.key_id && !keys.has(query.key_id)) keys.set(query.key_id, query.key_id);
  const leader = user.role !== "admin";
  const loadHistory = useCallback(async () => {
    const result = await reportRequest<{ data: ReportJob[] }>(api, "/jobs"); setJobs(result.data ?? []);
  }, [api]);
  useEffect(() => {
    const abort = new AbortController();
    void reportRequest<{ data: ReportCustomer[] }>(api, "/customers", undefined, abort.signal).then(result => {
      setCustomers(result.data ?? []);
      setQuery(current => ({ ...current, team_id: current.team_id || result.data?.[0]?.id || "" }));
    }).catch(caught => { if (!abort.signal.aborted) setError(String(caught.message)); });
    return () => abort.abort();
  }, [api]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const result = await reportRequest<{ data: ReportJob[] }>(api, "/jobs");
        if (stopped) return;
        setJobs(result.data ?? []);
        if (result.data?.some(activeReport)) timer = setTimeout(() => void poll(), 2000);
      } catch (caught) { if (!stopped) setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    }
    void poll();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [api, tab, pending]);
  const pendingSnapshotID = pending?.kind === "snapshot" && activeReport(pending) ? pending.id : "";
  useEffect(() => {
    if (!pendingSnapshotID) return;
    let stopped = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const version = generation.current;
    async function poll() {
      try {
        const result = await reportRequest<ReportSnapshot>(api, `/jobs/${encodeURIComponent(pendingSnapshotID)}`);
        if (stopped || generation.current !== version) return;
        setPending(result.job);
        if (result.job.status === "completed") setSnapshot(result);
        else if (activeReport(result.job)) timer = setTimeout(() => void poll(), 2000);
        else if (result.job.status === "failed") setError(result.job.error_code || tx("对账请求失败"));
      } catch (caught) { if (!stopped) setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    }
    void poll(); return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [api, pendingSnapshotID]);
  function change(patch: Partial<ReportQuery>) { generation.current++; setQuery(current => ({ ...current, ...patch })); setSnapshot(null); setPending(null); setError(""); }
  async function preview(event: FormEvent) {
    event.preventDefault(); const version = ++generation.current; setBusy(true); setError(""); setSnapshot(null);
    try { const job = await reportRequest<ReportJob>(api, "/snapshots", { ...query, locale: activeLanguage === "ru" ? "en" : activeLanguage }); if (generation.current === version) setPending(job); }
    catch (caught) { if (generation.current === version) setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    finally { setBusy(false); }
  }
  async function action(job: ReportJob, action: "cancel" | "retry" | "download") {
    setError(""); setBusy(true);
    try {
      if (action === "download") {
        const response = await adminFetch(api, `${reconciliationBase}/jobs/${encodeURIComponent(job.id)}/download`);
        if (!response.ok) throw new Error(await readAdminError(response, tx("下载失败")));
        downloadBlob(await response.blob(), `tokenstation-${job.id}.${job.format}`);
      } else {
        const result = await reportRequest<ReportJob>(api, `/jobs/${encodeURIComponent(job.id)}/${action}`, {});
        if (action === "retry" && result.kind === "snapshot") setPending(result);
        if (action === "cancel" && pending?.id === job.id) setPending({ ...job, status: "cancelled" });
        await loadHistory();
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    finally { setBusy(false); }
  }
  async function restore(job: ReportJob) {
    const version = ++generation.current; setBusy(true); setError(""); setSnapshot(null); setPending(null);
    try {
      const result = await reportRequest<ReportSnapshot>(api, `/jobs/${encodeURIComponent(job.id)}`);
      if (generation.current !== version) return;
      setQuery(current => ({ ...current, ...result.query, model: result.query.model ?? "", key_id: result.query.key_id ?? "" })); setPeriodMode("custom"); setTab("consumption");
      setPending(result.job);
      if (result.job.status === "completed") setSnapshot(result);
    } catch (caught) { if (generation.current === version) setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    finally { setBusy(false); }
  }
  async function exportSnapshot() {
    if (!snapshot) return; setBusy(true); setError("");
    try { await reportRequest(api, `/jobs/${encodeURIComponent(snapshot.job.id)}/exports`, { format }); await loadHistory(); setTab("history"); }
    catch (caught) { setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    finally { setBusy(false); }
  }
  const customerNames = new Map(customers.map(item => [item.id, item.name]));
  const exportQuery = exportSearch.trim().toLowerCase();
  const exports = jobs.filter(job => job.kind === "export" && [job.id, customerNames.get(job.team_id) ?? job.team_id]
    .some(value => value.toLowerCase().includes(exportQuery)));
  const exportsPagination = usePagination(exports.length, exportQuery, 10);
  const date = (value: string) => new Intl.DateTimeFormat(languageLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  const showHistory = tab === "history";
  const actions = <ActionBar>
    {showHistory
      ? <RefreshButton onClick={() => void loadHistory().catch(caught => setError(String(caught.message)))} />
      : <Button variant="primary" form={formId} disabled={busy || !customer || Boolean(customer.mapping_error) || Boolean(pending && activeReport(pending))} type="submit">{tx("预览消费")}</Button>}
  </ActionBar>;

  return <Workspace className="customer-reconciliation">
    <WorkspacePanel stack className="reconciliation-content">
      <FilterBar className="reconciliation-list-toolbar">
        <Select aria-label={tx("对账中心")} value={tab} onChange={event => setTab(event.target.value === "history" ? "history" : "consumption")}>
          <option value="consumption">{tx("消费对账")}</option>
          <option value="history">{tx("导出记录")}</option>
        </Select>
        <Input type="search" aria-label={tx(showHistory ? "搜索导出记录" : "搜索预览任务")}
          placeholder={tx("搜索客户或任务编号")} value={showHistory ? exportSearch : previewSearch}
          onChange={event => (showHistory ? setExportSearch : setPreviewSearch)(event.target.value)} />
        {!showHistory && <Select aria-label={tx("任务状态")} value={previewStatus} onChange={event => setPreviewStatus(event.target.value)}>
          <option value="">{tx("全部状态")}</option>
          {["queued", "running", "completed", "failed", "cancelled", "expired"].map(status => (
            <option key={status} value={status}>{reportStatus(status)}</option>
          ))}
        </Select>}
        {showHistory && actions}
      </FilterBar>
      {error ? <Alert>{error}</Alert> : null}
      {!showHistory ? <>
        <form id={formId} onSubmit={event => void preview(event)}>
          <FormSection disabled={busy} heading={tx("选择客户与账期")}>
            <CustomerPicker customers={customers} value={query.team_id} disabled={busy || leader} onChange={team_id => change({ team_id, key_id: "" })} />
            <label><span>{tx("账期方式")}<RequiredMark /></span><Select required value={periodMode} onChange={event => { setPeriodMode(event.target.value); change({}); }}><option value="month">{tx("按月")}</option><option value="custom">{tx("自定义时间")}</option></Select></label>
            {periodMode === "month" ? <label><span>{tx("账期")}<RequiredMark /></span><Input size="md" type="month" required value={query.from.slice(0, 7)} onChange={event => { if (event.target.value) change(reportMonth(event.target.value)); }} /></label> : <><label><span>{tx("开始日期")}<RequiredMark /></span><Input size="md" type="date" required value={query.from} onChange={event => change({ from: event.target.value })} /></label><label><span>{tx("结束日期（不含）")}<RequiredMark /></span><Input size="md" type="date" required value={query.to} onChange={event => change({ to: event.target.value })} /></label></>}
            <label><span>{tx("账期时区")}<RequiredMark /></span><Select required value={query.timezone} onChange={event => change({ timezone: event.target.value })}>{timezones.map(zone => <option key={zone} value={zone}>{zone}</option>)}</Select></label>
            <label><span>{tx("模型 ID")}</span><Select value={query.model} onChange={event => change({ model: event.target.value })}><option value="">{tx("全部")}</option>{models.map(model => <option key={model} value={model}>{model}</option>)}</Select></label>
            <label><span>{tx("API Key ID")}</span><Select value={query.key_id} onChange={event => change({ key_id: event.target.value })}><option value="">{tx("全部")}</option>{[...keys].map(([id, name]) => <option key={id} value={id}>{name === id || !name ? id : `${name} · ${id}`}</option>)}</Select></label>
          </FormSection>
          {customer ? <p className="reconciliation-customer-project">{tx("关联项目")}：{customer.project_name || "—"}</p> : null}
          {!customer ? <Alert variant="info">{tx("没有可对账客户，请先配置客户团队及唯一项目。")}</Alert> : null}
          {customer?.mapping_error ? <Alert>{tx("客户必须关联且仅关联一个独占项目，请先修正团队与项目关系。")}</Alert> : null}
          <p className="reconciliation-note">{tx("账期最多 93 天；按请求开始时间归集，旧记录保留完成时间口径。金额未知不等于零。")}</p>
          {actions}
        </form>
        <ReconciliationPreviewJobs api={api} jobs={jobs.filter(job => job.kind === "snapshot")} customers={customers}
          current={snapshot ?? undefined} pending={snapshot ? undefined : pending ?? undefined}
          busy={busy} status={previewStatus} search={previewSearch} onRestore={restore} onCancel={job => action(job, "cancel")} onRetry={job => action(job, "retry")} />
        {snapshot ? <>
          <CustomerReportPreview key={snapshot.job.id} api={api} snapshot={snapshot} onChange={value => setSnapshot(current => current?.job.id === value.job.id ? value : current)} />
          <div className="reconciliation-export">
            <FormActionRow inline>
              <label><span>{tx("导出格式")}</span><Select value={format} onChange={event => setFormat(event.target.value)}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="zip">Excel + CSV (.zip)</option>
              </Select></label>
              <Button variant="primary" disabled={busy} onClick={() => void exportSnapshot()}>{tx("导出对账包")}</Button>
            </FormActionRow>
            <p>{tx("超过 5,000 条自动生成 ZIP；最多 100,000 条，文件与快照保留七天。")}</p>
          </div>
        </> : null}
      </> : <SummaryPanel heading={tx("导出记录")}>
        <DataTable
          tableLayout="auto"
          label={tx("导出记录")}
          rows={exports.slice(exportsPagination.startIndex, exportsPagination.endIndex)}
          rowKey={job => job.id}
          pagination={exports.length ? { pagination: exportsPagination, totalItems: exports.length, alwaysVisible: true, navigation: "steps" } : undefined}
          empty={<EmptyState compact announce title={tx(exportQuery ? "没有匹配的任务" : "暂无导出记录，先预览消费并生成对账包。")} />}
          columns={[
            { key: "id", header: tx("任务编号"), cell: job => <div className="stacked-cell"><code>{job.id}</code>{job.error_code && <small>{job.error_code}</small>}</div> },
            { key: "customer", header: tx("客户"), cell: job => customerNames.get(job.team_id) ?? job.team_id },
            { key: "status", header: tx("状态"), cell: job => <ReconciliationJobStatus status={job.status} /> },
            { key: "count", header: tx("记录数"), numeric: true, cell: job => new Intl.NumberFormat(languageLocale()).format(job.row_count) },
            { key: "created", header: tx("生成时间"), cell: job => date(job.created_at) },
            { key: "expires", header: tx("到期时间"), cell: job => date(job.expires_at) },
            { key: "action", header: tx("操作"), cell: job => job.status === "completed"
              ? <Button size="sm" disabled={busy} onClick={() => void action(job, "download")}>{tx("下载")}</Button>
              : activeReport(job)
                ? <Button size="sm" disabled={busy} onClick={() => void action(job, "cancel")}>{tx("取消任务")}</Button>
                : tx("请重新生成预览"),
            },
          ]}
        />
      </SummaryPanel>}
    </WorkspacePanel>
  </Workspace>;
}

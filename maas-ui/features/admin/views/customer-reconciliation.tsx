import { reportRequest } from "./customer-reconciliation-api";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { type AdminUser, type ApiContext } from "../core/types";
import { activeLanguage, languageLocale, tx } from "../i18n/runtime";
import { activeReport, reconciliationBase, reportMonth, reportStatus, type ReportCustomer, type ReportJob, type ReportQuery, type ReportSnapshot } from "../domain/customer-reconciliation";
import { adminFetch, readAdminError } from "../resources/payloads";
import { downloadBlob } from "../resources/governance-config";
import { CustomerReportPreview } from "./customer-reconciliation-preview";
import { CustomerReconciliationPicker } from "./customer-reconciliation-picker";

export function CustomerReconciliationView({ api, user }: { api: ApiContext; user: AdminUser }) {
  const [tab, setTab] = useState<"consumption" | "history">("consumption");
  const [customers, setCustomers] = useState<ReportCustomer[]>([]);
  const [query, setQuery] = useState<ReportQuery>(() => ({ team_id: "", ...reportMonth(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", model: "", key_id: "", locale: activeLanguage === "ru" ? "en" : activeLanguage }));
  const [periodMode, setPeriodMode] = useState("month");
  const [snapshot, setSnapshot] = useState<ReportSnapshot | null>(null);
  const [pending, setPending] = useState<ReportJob | null>(null);
  const [jobs, setJobs] = useState<ReportJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [format, setFormat] = useState("xlsx");
  const generation = useRef(0);
  const customer = customers.find(item => item.id === query.team_id);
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
      setQuery(current => ({ ...current, ...result.query })); setPeriodMode("custom"); setTab("consumption");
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
  const date = (value: string) => new Intl.DateTimeFormat(languageLocale(), { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
  return <div className="customer-reconciliation">
    <header><h2>{tx("对账中心")}</h2><p>{tx("按客户和账期核对消费，导出与当前预览一致的对账包。")}</p></header>
    <div className="reconciliation-tabs" role="tablist" aria-label={tx("对账中心")}>
      <button type="button" role="tab" aria-selected={tab === "consumption"} onClick={() => setTab("consumption")}>{tx("消费对账")}</button>
      <button type="button" role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}>{tx("导出记录")}</button>
    </div>
    {error ? <p className="reconciliation-error" role="alert">{error}</p> : null}
    {tab === "consumption" ? <>
      <form onSubmit={event => void preview(event)}>
        <fieldset disabled={busy}><legend>{tx("选择客户与账期")}</legend>
          <CustomerReconciliationPicker customers={customers} value={query.team_id} disabled={busy || leader} onChange={team_id => change({ team_id })} />
          <label>{tx("账期方式")}<select value={periodMode} onChange={event => { setPeriodMode(event.target.value); change({}); }}><option value="month">{tx("按月")}</option><option value="custom">{tx("自定义时间")}</option></select></label>
          {periodMode === "month" ? <label>{tx("账期")}<input type="month" required value={query.from.slice(0, 7)} onChange={event => { if (event.target.value) change(reportMonth(event.target.value)); }} /></label> : <><label>{tx("开始日期")}<input type="date" required value={query.from} onChange={event => change({ from: event.target.value })} /></label><label>{tx("结束日期（不含）")}<input type="date" required value={query.to} onChange={event => change({ to: event.target.value })} /></label></>}
          <label>{tx("账期时区")}<input required value={query.timezone} onChange={event => change({ timezone: event.target.value })} /></label>
          <label>{tx("模型 ID（留空为全部）")}<input value={query.model} onChange={event => change({ model: event.target.value })} /></label>
          <label>{tx("API Key ID（留空为全部）")}<input value={query.key_id} onChange={event => change({ key_id: event.target.value })} /></label>
        </fieldset>
        {customer ? <p>{tx("关联项目")}：{customer.project_name || "—"}</p> : <p role="status">{tx("没有可对账客户，请先配置客户团队及唯一项目。")}</p>}
        {customer?.mapping_error ? <p role="alert">{tx("客户必须关联且仅关联一个独占项目，请先修正团队与项目关系。")}</p> : null}
        <p className="reconciliation-note">{tx("账期最多 93 天；按请求开始时间归集，旧记录保留完成时间口径。金额未知不等于零。")}</p>
        <button className="button" disabled={busy || !customer || Boolean(customer.mapping_error) || Boolean(pending && activeReport(pending))} type="submit">{tx("预览消费")}</button>
      </form>
      <section><h3>{tx("预览任务")}</h3>{jobs.filter(job => job.kind === "snapshot").map(job => <div className="reconciliation-history-head" key={job.id}><span>{customers.find(item => item.id === job.team_id)?.name ?? job.team_id} · <code>{job.id}</code> · {reportStatus(job.status)}</span><div>{job.status === "completed" || activeReport(job) ? <button type="button" disabled={busy} onClick={() => void restore(job)}>{tx("恢复预览")}</button> : null}{activeReport(job) ? <button type="button" disabled={busy} onClick={() => void action(job, "cancel")}>{tx("取消任务")}</button> : ["failed", "cancelled"].includes(job.status) ? <button type="button" disabled={busy} onClick={() => void restore(job)}>{tx("恢复预览")}</button> : null}</div></div>)}</section>
      {pending && !snapshot ? <section aria-live="polite"><h3>{tx("预览任务")}</h3><p>{reportStatus(pending.status)} <code>{pending.id}</code></p>{activeReport(pending) ? <button disabled={busy} onClick={() => void action(pending, "cancel")} type="button">{tx("取消任务")}</button> : ["failed", "cancelled"].includes(pending.status) ? <button disabled={busy} onClick={() => void action(pending, "retry")} type="button">{tx("重试")}</button> : null}</section> : null}
      {snapshot ? <><CustomerReportPreview key={snapshot.job.id} api={api} snapshot={snapshot} onChange={value => setSnapshot(current => current?.job.id === value.job.id ? value : current)} /><div className="reconciliation-export"><label>{tx("导出格式")}<select value={format} onChange={event => setFormat(event.target.value)}><option value="xlsx">Excel (.xlsx)</option><option value="zip">Excel + CSV (.zip)</option></select></label><button className="button" disabled={busy} type="button" onClick={() => void exportSnapshot()}>{tx("导出对账包")}</button><p>{tx("超过 5,000 条自动生成 ZIP；最多 100,000 条，文件与快照保留七天。")}</p></div></> : null}
    </> : <section><div className="reconciliation-history-head"><h3>{tx("导出记录")}</h3><button className="button secondary" disabled={busy} onClick={() => void loadHistory().catch(caught => setError(String(caught.message)))} type="button">{tx("刷新")}</button></div><div className="reconciliation-table-wrap"><table><thead><tr>{["任务编号", "客户", "状态", "记录数", "生成时间", "到期时间", "操作"].map(label => <th key={label}>{tx(label)}</th>)}</tr></thead><tbody>{jobs.filter(job => job.kind === "export").map(job => <tr key={job.id}><td><code>{job.id}</code>{job.error_code ? <small>{job.error_code}</small> : null}</td><td>{customers.find(item => item.id === job.team_id)?.name ?? job.team_id}</td><td>{reportStatus(job.status)}</td><td>{new Intl.NumberFormat(languageLocale()).format(job.row_count)}</td><td>{date(job.created_at)}</td><td>{date(job.expires_at)}</td><td>{job.status === "completed" ? <button disabled={busy} onClick={() => void action(job, "download")} type="button">{tx("下载")}</button> : activeReport(job) ? <button disabled={busy} onClick={() => void action(job, "cancel")} type="button">{tx("取消任务")}</button> : ["failed", "cancelled"].includes(job.status) ? <button disabled={busy} onClick={() => void action(job, "retry")} type="button">{tx("重试")}</button> : tx("请重新生成预览")}</td></tr>)}</tbody></table></div>{!jobs.some(job => job.kind === "export") ? <p role="status">{tx("暂无导出记录，先预览消费并生成对账包。")}</p> : null}</section>}
  </div>;
}

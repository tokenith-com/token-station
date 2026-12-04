import { ActionBar, Alert, Button, DataTable, EmptyState, StatusBadge, SummaryPanel, type StatusBadgeProps } from "@/components/ui";
import { useEffect, useState } from "react";
import type { ApiContext } from "../core/types";
import { shiftStatementDate } from "../domain/billing-statements";
import { activeReport, reportStatus, type ReportCustomer, type ReportJob, type ReportQuery, type ReportSnapshot } from "../domain/customer-reconciliation";
import { formatTime } from "../domain/formatting";
import { languageLocale, tx } from "../i18n/runtime";
import { usePagination } from "../shared/pagination";
import { reportRequest } from "./customer-reconciliation-api";

export function ReconciliationPreviewJobs({ api, jobs, customers, current, pending, busy, status, search, onRestore, onCancel, onRetry }: {
  api: ApiContext;
  jobs: ReportJob[];
  customers: ReportCustomer[];
  current?: ReportSnapshot;
  pending?: ReportJob;
  busy: boolean;
  status: string;
  search: string;
  onRestore: (job: ReportJob) => Promise<void>;
  onCancel: (job: ReportJob) => Promise<void>;
  onRetry: (job: ReportJob) => Promise<void>;
}) {
  const customerNames = new Map(customers.map(customer => [customer.id, customer.name]));
  const normalizedSearch = search.trim().toLowerCase();
  const filtered = jobs.filter(job =>
    (!status || job.status === status) &&
    [job.id, customerNames.get(job.team_id) ?? job.team_id].some(value => value.toLowerCase().includes(normalizedSearch)),
  );
  const pagination = usePagination(filtered.length, JSON.stringify([status, normalizedSearch]), 10);
  const pendingAction = pending && (activeReport(pending)
    ? <Button disabled={busy} onClick={() => void onCancel(pending)}>{tx("取消任务")}</Button>
    : ["failed", "cancelled"].includes(pending.status)
      ? <Button disabled={busy} onClick={() => void onRetry(pending)}>{tx("重试")}</Button>
      : null);
  return <SummaryPanel heading={tx("预览任务")}>
    {pending && <Alert
      compact
      variant={pending.status === "failed" ? "warning" : "info"}
      title={reportStatus(pending.status)}
      actions={pendingAction ? <ActionBar size="sm">{pendingAction}</ActionBar> : undefined}
    >
      <code>{pending.id}</code>
    </Alert>}
    <DataTable
      tableLayout="auto"
      label={tx("预览任务")}
      rowKey={job => job.id}
      rows={filtered.slice(pagination.startIndex, pagination.endIndex)}
      empty={<EmptyState compact announce title={tx(jobs.length ? "没有匹配的任务" : "暂无预览任务")} />}
      pagination={filtered.length ? { pagination, totalItems: filtered.length, alwaysVisible: true, navigation: "steps" } : undefined}
      columns={[
        { key: "customer", header: tx("客户"), cell: job => customerNames.get(job.team_id) ?? job.team_id },
        { key: "period", header: tx("账期区间"), cell: job => <JobPeriod
          api={api} job={job} current={current?.job.id === job.id ? current.query : undefined}
        /> },
        { key: "created", header: tx("创建时间"), cell: job => <time dateTime={job.created_at}>{formatTime(job.created_at)}</time> },
        { key: "status", header: tx("状态"), cell: job => <ReconciliationJobStatus status={job.status} /> },
        { key: "actions", header: tx("操作"), cell: job => <ActionBar size="sm">
          {job.status !== "expired" ? <Button disabled={busy} onClick={() => void onRestore(job)}>{tx("恢复预览")}</Button> : null}
          {activeReport(job) && job.id !== pending?.id ? <Button disabled={busy} onClick={() => void onCancel(job)}>{tx("取消任务")}</Button> : null}
        </ActionBar> },
      ]}
    />
  </SummaryPanel>;
}

const jobTones = new Map<string, StatusBadgeProps["tone"]>([
  ["queued", "info"],
  ["running", "info"],
  ["completed", "success"],
  ["failed", "danger"],
]);

export function ReconciliationJobStatus({ status }: { status: string }) {
  return <StatusBadge tone={jobTones.get(status)}>{reportStatus(status)}</StatusBadge>;
}

function JobPeriod({ api, job, current }: { api: ApiContext; job: ReportJob; current?: ReportQuery }) {
  const [query, setQuery] = useState<ReportQuery>();
  const expired = job.status === "expired";
  useEffect(() => {
    if (current || expired) return;
    const controller = new AbortController();
    // The jobs list omits the query. Read details only for visible snapshot rows.
    void reportRequest<Pick<ReportSnapshot, "query">>(api, `/jobs/${encodeURIComponent(job.id)}`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setQuery(result.query); })
      .catch(() => { /* Keep the period unavailable if a snapshot cannot be read. */ });
    return () => controller.abort();
  }, [api, job.id, current, expired]);
  const period = current ?? query;
  if (!period?.from || !period.to) return "—";
  const from = new Date(`${period.from}T00:00:00Z`);
  const to = new Date(`${shiftStatementDate(period.to, -1)}T00:00:00Z`);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to < from) return "—";
  const date = new Intl.DateTimeFormat(languageLocale(), { dateStyle: "short", timeZone: "UTC" });
  return date.formatRange(from, to);
}

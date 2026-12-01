import { tx } from "../i18n/runtime";
export const reconciliationBase = "/api/admin/customer-reconciliation";
export type ReportCustomer = { id: string; name: string; project_id: string; project_name: string; mapping_error?: string };
export type ReportQuery = { team_id: string; from: string; to: string; timezone: string; model: string; key_id: string; locale: string };
export type ReportJob = { id: string; kind: string; team_id: string; snapshot_id?: string; status: string; format?: string; error_code?: string; created_at: string; expires_at: string; row_count: number };
export type ReportGroup = { dimension: string; value: string; currency: string; requests: number; known_amount: string; unknown: number };
export type ReportSummary = { requests: number; success: number; failed: number; unknown_outcome: number; unknown_amount: number; incomplete: number; known_amount: string; wallet_debit: string; unknown_debit: number; groups: ReportGroup[]; partial: boolean };
export type ReportRow = { id: string; request_id: string; at: string; model: string; key_id: string; key_name: string; outcome: string; amount: string | null; wallet_debit: string | null; currency: string; state: string; time_basis: string; lines: { kind: string; units: number; quantity?: string; rate: string; amount: string }[] };
export type ReportSnapshot = { job: ReportJob; customer: ReportCustomer; query: ReportQuery; summary: ReportSummary; rows: ReportRow[]; page: number; page_size: number };
export function reportMonth(value?: string) {
  const now = new Date();
  const month = value || `${now.getFullYear()}-${String(now.getMonth() || 12).padStart(2, "0")}`;
  const [year, number] = month.split("-").map(Number);
  const adjustedYear = !value && now.getMonth() === 0 ? year - 1 : year;
  return { from: `${adjustedYear}-${String(number).padStart(2, "0")}-01`, to: `${number === 12 ? adjustedYear + 1 : adjustedYear}-${String(number === 12 ? 1 : number + 1).padStart(2, "0")}-01` };
}
export function activeReport(job: ReportJob) { return ["queued", "running"].includes(job.status); }
export function reportStatus(value: string) {
  return ({ queued: tx("排队中"), running: tx("生成中"), completed: tx("已完成"), failed: tx("失败"), cancelled: tx("已取消"), expired: tx("已过期") })[value] ?? value;
}

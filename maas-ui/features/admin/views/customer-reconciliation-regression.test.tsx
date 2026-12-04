import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomerReportPreview } from "./customer-reconciliation-preview";
import { CustomerReconciliationView } from "./customer-reconciliation";
import type { ReportSnapshot } from "../domain/customer-reconciliation";
const api = { baseURL: "http://fixture.invalid", adminToken: "synthetic-session" };
const customer = { id: "team", name: "Synthetic customer", project_id: "project", project_name: "Synthetic project" };
const snapshot: ReportSnapshot = {
 job: { id: "saved", kind: "snapshot", team_id: "team", status: "completed", created_at: "2026-09-01T00:00:00Z", expires_at: "2026-09-08T00:00:00Z", row_count: 101 }, customer,
 query: { team_id: "team", from: "2026-08-01", to: "2026-09-01", timezone: "UTC", model: "saved-model", key_id: "", locale: "en" },
 summary: { requests: 101, success: 101, failed: 0, unknown_outcome: 0, unknown_amount: 0, incomplete: 0, known_amount: "2", wallet_debit: "2", unknown_debit: 0, groups: [], partial: true },
 rows: [{ id: "row", request_id: "request", at: "2026-08-01T00:00:00Z", model: "saved-model", key_id: "key", key_name: "Key", outcome: "success", amount: "2", wallet_debit: "2", currency: "USD", state: "estimated", time_basis: "request_admission", lines: [{ kind: "input", units: 1000000, rate: "2", amount: "2" }, { kind: "audio_second", units: 0, quantity: "1.5", rate: "2", amount: "3" }, { kind: "search_unit", units: 2, rate: "1", amount: "2" }] }], page: 1, page_size: 100,
};
afterEach(() => vi.unstubAllGlobals());
describe("reconciliation review regressions", () => {
 it("ignores pagination responses after the preview unmounts", async () => {
  let resolve!: (value: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>(done => { resolve = done; })); vi.stubGlobal("fetch", fetcher);
  const onChange = vi.fn(); const view = render(<CustomerReportPreview api={api} snapshot={snapshot} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  view.unmount();
  await act(async () => { resolve(Response.json({ ...snapshot, page: 2 })); });
  expect(onChange).not.toHaveBeenCalled();
 });
 it("keeps sub-micro-dollar values visible instead of formatting them as zero", () => {
  const tiny = { ...snapshot, summary: { ...snapshot.summary, known_amount: "0.0000000000001" }, rows: [{ ...snapshot.rows[0], amount: "0.0000000000001" }] };
  render(<CustomerReportPreview api={api} snapshot={tiny} onChange={vi.fn()} />);
  expect(screen.getAllByText("US$0.0000000000001")).toHaveLength(2);
 });
 it("distinguishes per-million token prices from native-unit prices", () => {
  render(<CustomerReportPreview api={api} snapshot={snapshot} onChange={vi.fn()} />);
  expect(screen.getByText("input: 1000000 ÷ 1,000,000 × 2 = 2 USD")).toBeInTheDocument();
  expect(screen.getByText("audio_second: 1.5 × 2 = 3 USD")).toBeInTheDocument();
  expect(screen.getByText("search_unit: 2 × 1 = 2 USD")).toBeInTheDocument();
 });
 it("restores a persisted snapshot and its filters after a fresh mount", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
   const path = new URL(String(input), "http://fixture.invalid").pathname;
   if (path.endsWith("/customers")) return Response.json({ data: [customer] });
   if (path.endsWith("/jobs")) return Response.json({ data: [snapshot.job] });
   if (path.endsWith("/jobs/saved")) return Response.json(snapshot);
   throw new Error(`Undeclared request: ${path}`);
  }));
  render(<CustomerReconciliationView api={api} data={{ models: [], keys: [] }} user={{ id: "admin", username: "admin", name: "Synthetic admin", email: "admin@example.test", role: "admin", status: "active" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "恢复预览" }));
  await screen.findByText("消费预览：Synthetic customer");
  expect(screen.getByLabelText(/^开始日期\*?$/)).toHaveValue("2026-08-01");
  expect(screen.getByLabelText("模型 ID")).toHaveValue("saved-model");
  expect(screen.getByRole("button", { name: "导出对账包" })).toBeEnabled();
 });
});

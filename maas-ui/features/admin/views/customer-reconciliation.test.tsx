import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomerReconciliationView } from "./customer-reconciliation";
import { reportMonth } from "../domain/customer-reconciliation";
import { canAccessView, sourceAdminNavGroups } from "../core/navigation";
const user = { id: "admin", name: "Synthetic admin", username: "admin", email: "admin@example.test", role: "admin", status: "active" };
const api = { baseURL: "http://fixture.invalid", adminToken: "synthetic-session" };
const customer = { id: "team", name: "Synthetic customer", project_id: "project", project_name: "Synthetic project" };
const job = { id: "snapshot", kind: "snapshot", team_id: "team", status: "completed", created_at: "2026-09-01T00:00:00Z", expires_at: "2026-09-08T00:00:00Z", row_count: 0 };
function responses(mapping = false) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://fixture.invalid");
    if (url.pathname.endsWith("/customers")) return Response.json({ data: [{ ...customer, ...(mapping ? { mapping_error: "shared_project" } : {}) }] });
    if (url.pathname.endsWith("/snapshots")) return Response.json({ ...job, status: "queued" }, { status: 202 });
    if (url.pathname.endsWith("/jobs/snapshot")) return Response.json({ job, customer, query: { from: "2026-08-01", to: "2026-09-01", timezone: "UTC" }, summary: { requests: 0, success: 0, failed: 0, unknown_outcome: 0, unknown_amount: 0, incomplete: 0, known_amount: "0", wallet_debit: "0", unknown_debit: 0, groups: [], partial: false }, rows: [], page: 1, page_size: 100 });
    if (url.pathname.endsWith("/exports")) { expect(JSON.parse(String(init?.body))).toEqual({ format: "xlsx" }); return Response.json({ ...job, kind: "export", status: "queued" }); }
    if (url.pathname.endsWith("/jobs")) return Response.json({ data: [] });
    throw new Error(`Undeclared fixture request: ${url.pathname}`);
  });
}
afterEach(() => vi.unstubAllGlobals());
describe("customer reconciliation", () => {
  it("keeps report export and adds the center immediately afterward", () => {
    const items = sourceAdminNavGroups.flatMap(group => group.items);
    const index = items.findIndex(item => "view" in item && item.view === "reports");
    expect(items[index + 1]).toMatchObject({ view: "customer-reconciliation" });
    expect(canAccessView({ ...user, role: "user" }, "customer-reconciliation")).toBe(false);
    expect(canAccessView({ ...user, role: "team_leader" }, "customer-reconciliation")).toBe(false);
    expect(canAccessView(user, "customer-reconciliation")).toBe(true);
  });
  it("creates a preview snapshot and exports that snapshot", async () => {
    const fetcher = responses(); vi.stubGlobal("fetch", fetcher);
    render(<CustomerReconciliationView api={api} data={{ models: [], keys: [] }} user={user} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "预览消费" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "预览消费" }));
    await screen.findByText("该客户在所选范围内没有可归属的消费记录。");
    fireEvent.click(screen.getByRole("button", { name: "导出对账包" }));
    await screen.findByText("暂无导出记录，先预览消费并生成对账包。");
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith("/jobs/snapshot/exports"))).toBe(true);
  });
  it("blocks ambiguous customer mappings", async () => {
    vi.stubGlobal("fetch", responses(true)); render(<CustomerReconciliationView api={api} data={{ models: [], keys: [] }} user={user} />);
    await screen.findByText("客户必须关联且仅关联一个独占项目，请先修正团队与项目关系。");
    expect(screen.getByRole("button", { name: "预览消费" })).toBeDisabled();
  });
  it("handles explicit year boundaries", () => {
    expect(reportMonth("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
  });
});

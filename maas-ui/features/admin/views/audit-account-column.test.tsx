import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyData } from "../domain/catalog";
import { adminFetch } from "../resources/payloads";
import { AuditView } from "./audit";

vi.mock("../resources/payloads", async (importOriginal) => ({
  ...await importOriginal<typeof import("../resources/payloads")>(),
  adminFetch: vi.fn(),
}));

const adminUser = { id: "admin", username: "admin", name: "管理员", email: "admin@test.invalid", role: "admin", status: "active" };

function dataWithAccounts() {
  const data = emptyData();
  data.users = [
    { id: "usr_deep", username: "p1", name: "deep员工1", email: "p1@deep.com", role: "user", status: "active" },
    { id: "usr_other", username: "p2", name: "其他员工", email: "p2@deep.com", role: "user", status: "active" },
  ] as never;
  return data;
}

const page = {
  data: [{ id: "log-1", request_id: "req-account", model: "m", status_code: 200, latency_ms: 5, created_at: "2026-10-16T00:00:00Z" }],
  accounts: { "req-account": "deep员工1 / p1@deep.com" },
  pagination: { page: 1, page_size: 20, total: 1, total_pages: 1 },
  summary: { all: 1, ok: 1, error: 0, average_latency_ms: 5 },
};

describe("request log account column", () => {
  it("shows the billing account column and filters requests by account", async () => {
    const requests: string[] = [];
    // The account directory settles after the request list, so use a fresh
    // response per call; a shared body would be consumed by the second read.
    vi.mocked(adminFetch).mockImplementation(async (_api, path) => {
      requests.push(path);
      return new Response(JSON.stringify(page), { headers: { "Content-Type": "application/json" } });
    });
    const view = render(<AuditView api={{ baseURL: "", adminToken: "test" }} data={dataWithAccounts()} user={adminUser} />);

    await view.findByRole("columnheader", { name: "账户" });
    expect(view.getByRole("cell", { name: "deep员工1 / p1@deep.com" })).toBeInTheDocument();

    const filter = await view.findByRole("combobox", { name: "账户筛选" });
    expect(view.getByRole("option", { name: "全部账户" })).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "usr_deep" } });
    await waitFor(() => expect(requests.some((path) => path.includes("account_user_id=usr_deep"))).toBe(true));

    fireEvent.click(view.getByRole("button", { name: "重置" }));
    await waitFor(() => expect(requests.at(-1)).toBe("/api/admin/audit/requests?page=1&page_size=20&status=all&q="));
  });

  it("hides the account column and filter from members", async () => {
    vi.mocked(adminFetch).mockImplementation(async () => new Response(JSON.stringify(page), { headers: { "Content-Type": "application/json" } }));
    const view = render(<AuditView api={{ baseURL: "", adminToken: "test" }} data={dataWithAccounts()}
      user={{ id: "member", username: "member", name: "Member", email: "member@test.invalid", role: "user", status: "active" }} />);
    expect(await view.findByText("req-account")).toBeInTheDocument();
    expect(view.queryByRole("columnheader", { name: "账户" })).not.toBeInTheDocument();
    expect(view.queryByRole("combobox", { name: "账户筛选" })).not.toBeInTheDocument();
  });
});

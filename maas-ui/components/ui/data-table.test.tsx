import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setActiveLanguage } from "@/features/admin/i18n/runtime";
import { DataTable, Pagination, type DataColumn, type PaginationState } from ".";

function pageState(overrides: Partial<PaginationState> = {}): PaginationState {
  return { page: 1, pageSize: 20, pageCount: 3, startIndex: 0, endIndex: 20, setPage: vi.fn(), setPageSize: vi.fn(), ...overrides };
}

describe("pagination", () => {
  it("preserves the translated range, compact controls and page callbacks", () => {
    setActiveLanguage("en");
    const state = pageState();
    render(<Pagination pagination={state} totalItems={45} />);
    expect(screen.getByText(/1-20.*45/).closest('[data-ui="pagination"]')).toBeInTheDocument();
    expect(screen.getByTitle("First page")).toBeDisabled();
    const last = screen.getByTitle("Last page");
    expect(last).toHaveAttribute("data-ui", "button");
    expect(last).toHaveAttribute("data-size", "sm");
    fireEvent.click(last);
    expect(state.setPage).toHaveBeenCalledWith(3);
    const pageSize = screen.getByRole("combobox");
    expect(pageSize).toHaveAttribute("data-ui", "select");
    expect(pageSize).toHaveAttribute("data-size", "sm");
    fireEvent.change(pageSize, { target: { value: "50" } });
    expect(state.setPageSize).toHaveBeenCalledWith(50);
  });

  it("hides small collections by default and supports disabled empty pagination", () => {
    const state = pageState({ pageCount: 1, endIndex: 0 });
    const { rerender } = render(<Pagination pagination={state} totalItems={0} />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    rerender(<Pagination pagination={state} totalItems={0} alwaysVisible disabled />);
    expect(screen.getByText("第 0-0 条，共 0 条")).toBeVisible();
    expect(screen.getByRole("combobox")).toBeDisabled();
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });
});

describe("data table", () => {
  it("renders accessible headers, numeric cells and the standard pagination slot", () => {
    const columns: DataColumn<{ id: string; count: number }>[] = [
      { key: "id", header: "Model", cell: row => row.id },
      { key: "count", header: "Requests", cell: row => row.count, numeric: true },
    ];
    const { rerender } = render(<DataTable label="Results" columns={columns} rowKey={row => row.id}
      rows={[{ id: "model-a", count: 42 }]} pagination={{ pagination: pageState(), totalItems: 45 }} />);
    const table = screen.getByRole("table", { name: "Results" });
    expect(table.closest('[data-ui="data-table"]')).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Requests" })).toHaveAttribute("scope", "col");
    expect(screen.getByRole("cell", { name: "42" })).toHaveAttribute("data-numeric", "true");
    expect(screen.getByRole("combobox").closest('[data-ui="pagination"]')).toBeInTheDocument();
    rerender(<DataTable label="Results" columns={columns} rowKey={row => row.id} rows={[]} empty="No models match" />);
    expect(screen.getByRole("cell", { name: "No models match" })).toHaveAttribute("colspan", "2");
  });
});

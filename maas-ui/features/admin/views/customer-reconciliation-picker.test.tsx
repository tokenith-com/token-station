import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomerReconciliationPicker } from "./customer-reconciliation-picker";

const customers = [
  { id: "alpha", name: "Alpha Customer", project_id: "a", project_name: "Alpha Project" },
  { id: "beta", name: "Beta Customer", project_id: "b", project_name: "Beta Project" },
];
describe("reconciliation customer picker", () => {
  it("filters inline and selects a matching customer without a second search field", () => {
    const onChange = vi.fn();
    render(<CustomerReconciliationPicker customers={customers} value="alpha" disabled={false} onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "客户" });
    expect(input).toHaveValue("Alpha Customer");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "BETA" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: "Beta Customer" }));
    expect(onChange).toHaveBeenCalledWith("beta");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
  it("shows empty results and restores the selection on Escape or blur", () => {
    render(<CustomerReconciliationPicker customers={customers} value="alpha" disabled={false} onChange={vi.fn()} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "absent" } });
    expect(screen.getByRole("status")).toHaveTextContent("没有匹配的客户");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("Alpha Customer");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.blur(input);
    expect(input).toHaveValue("Alpha Customer");
  });
  it("supports keyboard selection and prevents form submission", () => {
    const onChange = vi.fn(); const onSubmit = vi.fn(event => event.preventDefault());
    render(<form onSubmit={onSubmit}><CustomerReconciliationPicker customers={customers} value="alpha" disabled={false} onChange={onChange} /></form>);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("beta");
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("keeps the selected customer visible when disabled", () => {
    render(<CustomerReconciliationPicker customers={customers} value="alpha" disabled onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("combobox")).toHaveValue("Alpha Customer");
  });
});

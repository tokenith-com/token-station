import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { BillingProjectPicker } from "./billing-project-picker";

const projects = Array.from({ length: 520 }, (_, index) => ({
  id: `project-${index}`,
  name: `${index < 200 ? "East" : "West"} Project ${index}`,
}));

function Picker() {
  const [value, setValue] = useState<string[]>([]);
  return <BillingProjectPicker projects={projects} value={value} onChange={setValue} />;
}

describe("BillingProjectPicker", () => {
  it("batches large lists and selects all matches while keeping chips compact", () => {
    render(<Picker />);
    const search = screen.getByRole("combobox");
    expect(search).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(search);
    expect(screen.getAllByRole("option")).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(screen.getAllByRole("option")).toHaveLength(100);
    fireEvent.change(search, { target: { value: "West" } });
    expect(screen.getAllByRole("option")).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "全选当前结果" }));
    expect(screen.getByText("已选 320 项")).toBeVisible();
    expect(screen.getByText("+317 项")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "移除项目 West Project 200" }));
    expect(screen.getByText("已选 319 项")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(screen.getByText("已选 0 项")).toBeVisible();
  });

  it("keeps the list in place until an outside click reaches its target", () => {
    render(<><Picker /><button type="button">Preview</button></>);
    fireEvent.click(screen.getByRole("combobox"));
    const preview = screen.getByRole("button", { name: "Preview" });
    fireEvent.pointerDown(preview);
    preview.focus();
    expect(screen.getByRole("listbox")).toBeVisible();
    fireEvent.pointerUp(preview);
    fireEvent.click(preview);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("retains selection when the list is dismissed with Escape", () => {
    render(<Picker />);
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "project-519" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option").id);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByRole("option")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("已选 1 项")).toBeVisible();
  });
});

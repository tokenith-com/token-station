import { createRef, type FormEvent } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionBar, Button, FilterBar, FormField, Input, Select, StatusBadge, Textarea, UnstyledButton } from ".";

describe("standard controls", () => {
  it("keeps button defaults safe inside forms and supports explicit submit", () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    const ref = createRef<HTMLButtonElement>();
    render(
      <form onSubmit={onSubmit}>
        <Button ref={ref}>Cancel</Button>
        <Button size="sm" variant="primary" type="submit">Save</Button>
      </form>,
    );
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(ref.current).toBe(cancel);
    expect(cancel).toHaveAttribute("type", "button");
    expect(cancel).toHaveAttribute("data-ui", "button");
    expect(cancel).toHaveAttribute("data-variant", "secondary");
    expect(cancel).toHaveAttribute("data-size", "md");
    fireEvent.click(cancel);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("data-size", "sm");
  });

  it("keeps the native select accessible and forwards selection and disabled state", () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLSelectElement>();
    const options = <><option value="all">All</option><option value="open">Open</option></>;
    const { rerender } = render(<Select ref={ref} aria-label="Status" defaultValue="all" size="sm" onChange={onChange}>{options}</Select>);
    const select = screen.getByRole("combobox", { name: "Status" });
    expect(ref.current).toBe(select);
    expect(select).toHaveAttribute("data-ui", "select");
    expect(select).toHaveAttribute("data-size", "sm");
    fireEvent.change(select, { target: { value: "open" } });
    expect(select).toHaveValue("open");
    expect(onChange).toHaveBeenCalledOnce();
    rerender(<Select aria-label="Status" disabled>{options}</Select>);
    expect(select).toBeDisabled();
  });

  it("keeps custom triggers accessible without applying form button sizing", () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    const ref = createRef<HTMLButtonElement>();
    render(
      <form onSubmit={onSubmit}>
        <UnstyledButton ref={ref} className="navigation-item" aria-expanded={false} onClick={onClick}>Models</UnstyledButton>
      </form>,
    );
    const trigger = screen.getByRole("button", { name: "Models", expanded: false });
    expect(ref.current).toBe(trigger);
    expect(trigger).toHaveClass("navigation-item");
    expect(trigger).toHaveAttribute("type", "button");
    expect(trigger).toHaveAttribute("data-ui", "unstyled-button");
    expect(trigger).not.toHaveAttribute("data-size");
    fireEvent.click(trigger);
    expect(onClick).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("associates labels, guidance and errors with their controls", () => {
    render(
      <>
        <FormField label="Name" required help="Use a short label." error="Name is required.">
          {attributes => <Input {...attributes} size="sm" />}
        </FormField>
        <FormField id="details" label="Details">
          {attributes => <Textarea {...attributes} rows={4} />}
        </FormField>
      </>,
    );
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(input).toHaveAttribute("data-ui", "input");
    expect(input).toHaveAttribute("data-size", "sm");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toBeRequired();
    expect(input.closest('[data-ui="form-field"]')?.querySelector("label .ui-required-mark")).toHaveAttribute("aria-hidden", "true");
    expect(input).toHaveAccessibleDescription("Use a short label. Name is required.");
    expect(input.closest('[data-ui="form-field"]')).toContainElement(screen.getByRole("alert"));
    expect(screen.getByRole("textbox", { name: "Details" })).toHaveAttribute("id", "details");
    expect(screen.getByRole("textbox", { name: "Details" })).not.toHaveAttribute("aria-invalid");
  });

  it("uses one size for controls in each toolbar, including nested fields", () => {
    render(
      <>
        <FilterBar size="sm" role="group" aria-label="Filters">
          <label>Search <Input size="md" /></label>
          <Select aria-label="State"><option>All</option></Select>
          <Button>Apply</Button>
        </FilterBar>
        <ActionBar role="group" aria-label="Actions"><Button size="sm">Create</Button></ActionBar>
      </>,
    );
    const filters = screen.getByRole("group", { name: "Filters" });
    expect(filters).toHaveAttribute("data-ui", "filter-bar");
    for (const role of ["textbox", "combobox", "button"]) {
      expect(within(filters).getByRole(role)).toHaveAttribute("data-size", "sm");
    }
    const actions = screen.getByRole("group", { name: "Actions" });
    expect(actions).toHaveAttribute("data-ui", "action-bar");
    expect(within(actions).getByRole("button")).toHaveAttribute("data-size", "md");
  });

  it("renders a neutral status by default and accepts semantic tones", () => {
    render(<><StatusBadge>Idle</StatusBadge><StatusBadge tone="danger">Failed</StatusBadge></>);
    expect(screen.getByText("Idle")).toHaveAttribute("data-ui", "status-badge");
    expect(screen.getByText("Idle")).toHaveAttribute("data-tone", "neutral");
    expect(screen.getByText("Failed")).toHaveAttribute("data-tone", "danger");
  });
});

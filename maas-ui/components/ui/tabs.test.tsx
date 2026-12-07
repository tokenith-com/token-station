import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Segment, SegmentedTabs, Tab, Tabs } from ".";

function SectionTabs({ orientation }: { orientation?: "vertical" }) {
  const [selected, setSelected] = useState("Overview");
  return <Tabs aria-label="Section" orientation={orientation}>
    {["Overview", "Unavailable", "Activity", "Settings"].map(label =>
      <Tab key={label} aria-selected={selected === label} disabled={label === "Unavailable"} onClick={() => setSelected(label)}>
        {label}
      </Tab>)}
  </Tabs>;
}

describe("Tabs", () => {
  it("uses a single tab stop and activates focused tabs with the navigation keys", () => {
    render(<SectionTabs />);
    const list = screen.getByRole("tablist", { name: "Section" });
    const overview = screen.getByRole("tab", { name: "Overview" });
    const activity = screen.getByRole("tab", { name: "Activity" });
    const settings = screen.getByRole("tab", { name: "Settings" });
    expect(list).toHaveAttribute("data-ui", "tabs");
    expect(overview).toHaveAttribute("tabindex", "0");
    expect(activity).toHaveAttribute("tabindex", "-1");
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    expect(activity).toHaveFocus();
    expect(activity).toHaveAttribute("aria-selected", "true");
    expect(overview).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(activity, { key: "End" });
    expect(settings).toHaveFocus();
    fireEvent.keyDown(settings, { key: "ArrowRight" });
    expect(overview).toHaveFocus();
    fireEvent.keyDown(overview, { key: "End" });
    fireEvent.keyDown(settings, { key: "Home" });
    expect(overview).toHaveFocus();
  });

  it("uses vertical arrow keys for a vertical tab list", () => {
    render(<SectionTabs orientation="vertical" />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const settings = screen.getByRole("tab", { name: "Settings" });
    expect(screen.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    expect(overview).toHaveFocus();
    fireEvent.keyDown(overview, { key: "ArrowUp" });
    expect(settings).toHaveFocus();
    expect(settings).toHaveAttribute("aria-selected", "true");
  });

  it("exposes filter segments as pressed buttons and keeps forms from submitting", () => {
    const submit = vi.fn(event => event.preventDefault());
    const change = vi.fn();
    render(<form onSubmit={submit}>
      <SegmentedTabs aria-label="Layout">
        <Segment aria-pressed={true}>Cards</Segment>
        <Segment aria-pressed={false} onClick={change}>List</Segment>
      </SegmentedTabs>
    </form>);
    expect(screen.getByRole("group", { name: "Layout" })).toHaveAttribute("data-ui", "tabs");
    expect(screen.getByRole("button", { name: "Cards", pressed: true })).toHaveAttribute("data-ui", "tab");
    fireEvent.click(screen.getByRole("button", { name: "List", pressed: false }));
    expect(change).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });
});

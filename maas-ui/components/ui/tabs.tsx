/** @jsxImportSource react */
"use client";

import type { ComponentPropsWithRef, FocusEvent, KeyboardEvent } from "react";

type TabsProps = Omit<ComponentPropsWithRef<"div">, "role"> & {
  orientation?: "horizontal" | "vertical";
};

function revealFocusedTab(event: FocusEvent<HTMLDivElement>) {
  const { currentTarget: list, target: tab } = event;
  if (tab.parentElement === list && tab.matches('[data-ui="tab"]:focus-visible') && list.scrollWidth > list.clientWidth) {
    tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export function Tabs({ orientation = "horizontal", onFocus, onKeyDown, ...props }: TabsProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = event.target as HTMLElement;
    if (current.closest('[role="tablist"]') !== event.currentTarget) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]:enabled'));
    const index = tabs.indexOf(current as HTMLButtonElement);
    if (index === -1) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const previous = orientation === "vertical" ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft";
    const next = orientation === "vertical" ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight";
    let target: HTMLButtonElement | undefined;
    if (event.key === "Home") target = tabs[0];
    if (event.key === "End") target = tabs.at(-1);
    if (event.key === previous) target = tabs[(index + tabs.length - 1) % tabs.length];
    if (event.key === next) target = tabs[(index + 1) % tabs.length];
    if (!target) return;
    event.preventDefault();
    target.focus();
    target.click();
  }

  return <div {...props} data-ui="tabs" role="tablist" aria-orientation={orientation} onKeyDown={handleKeyDown}
    onFocus={event => { revealFocusedTab(event); onFocus?.(event); }} />;
}

type TabProps = Omit<ComponentPropsWithRef<"button">, "role" | "type"> & {
  "aria-selected": boolean;
};

export function Tab({ "aria-selected": selected, tabIndex = selected ? 0 : -1, ...props }: TabProps) {
  return <button {...props} type="button" role="tab" data-ui="tab" aria-selected={selected} tabIndex={tabIndex} />;
}

export function SegmentedTabs({ onFocus, wrap = false, ...props }: Omit<ComponentPropsWithRef<"div">, "role"> & { wrap?: boolean }) {
  return <div {...props} data-ui="tabs" data-wrap={wrap || undefined} role="group" onFocus={event => { revealFocusedTab(event); onFocus?.(event); }} />;
}

type SegmentProps = Omit<ComponentPropsWithRef<"button">, "role" | "type"> & {
  "aria-pressed": boolean;
};

export function Segment(props: SegmentProps) {
  return <button {...props} type="button" data-ui="tab" />;
}

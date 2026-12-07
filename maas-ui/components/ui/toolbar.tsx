/** @jsxImportSource react */
"use client";

import { createContext, useContext, type ComponentPropsWithRef } from "react";

export type ControlSize = "sm" | "md";

const ToolbarSize = createContext<ControlSize | null>(null);

export function useControlSize(size: ControlSize) {
  return useContext(ToolbarSize) ?? size;
}

export type ToolbarProps = ComponentPropsWithRef<"div"> & { size?: ControlSize };

function Toolbar({ kind, size = "md", children, ...props }: ToolbarProps & {
  kind: "filter-bar" | "action-bar" | "form-action-row" | "modal-footer";
}) {
  return (
    <ToolbarSize.Provider value={size}>
      <div {...props} data-ui={kind} data-size={size}>{children}</div>
    </ToolbarSize.Provider>
  );
}

export function FilterBar({ inset, ...props }: ToolbarProps & { inset?: boolean }) {
  return <Toolbar {...props} kind="filter-bar" data-inset={inset || undefined} />;
}

export function ActionBar(props: ToolbarProps) {
  return <Toolbar {...props} kind="action-bar" />;
}

export function RowActions(props: Omit<ToolbarProps, "size">) {
  return <ActionBar {...props} size="sm" data-row-actions="" />;
}

export function FormActionRow({ inline, ...props }: ToolbarProps & { inline?: boolean }) {
  return <Toolbar {...props} kind="form-action-row" data-inline={inline || undefined} />;
}

export function FooterBar(props: ToolbarProps) {
  return <Toolbar {...props} kind="modal-footer" />;
}

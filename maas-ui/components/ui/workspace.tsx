/** @jsxImportSource react */
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Tabs } from "./tabs";

export function Workspace({ as: Container = "div", ...props }: ComponentPropsWithoutRef<"section"> & {
  as?: "div" | "section";
}) {
  return <Container {...props} data-ui="workspace" />;
}

export function WorkspacePanel({ as: Panel = "div", stack, ...props }: ComponentPropsWithoutRef<"section"> & {
  as?: "div" | "section";
  stack?: boolean;
}) {
  return <Panel {...props} data-ui="workspace-panel" data-stack={stack || undefined} />;
}

export function WorkspaceTabs(props: ComponentPropsWithoutRef<typeof Tabs>) {
  return <div className="ui-workspace-navigation">
    <Tabs {...props} data-variant="workspace" />
  </div>;
}

export function SectionHeading({ title, actions, list }: {
  title: ReactNode;
  actions?: ReactNode;
  list?: boolean;
}) {
  return <div className="section-header" data-ui={list ? "list-heading" : undefined}>
    <h2>{title}</h2>
    {actions}
  </div>;
}

/** @jsxImportSource react */
import type { ComponentPropsWithRef } from "react";

export type StatusBadgeProps = ComponentPropsWithRef<"span"> & {
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
};

export function StatusBadge({ tone = "neutral", ...props }: StatusBadgeProps) {
  return <span {...props} data-ui="status-badge" data-tone={tone} />;
}

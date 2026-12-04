/** @jsxImportSource react */
"use client";

import { RefreshCw } from "lucide-react";
import type { ComponentPropsWithRef, MouseEventHandler } from "react";
import { tx } from "@/features/admin/i18n/runtime";
import { useControlSize, type ControlSize } from "./toolbar";

export type ButtonProps = ComponentPropsWithRef<"button"> & {
  size?: ControlSize;
  variant?: "primary" | "secondary" | "danger" | "ghost";
};

export function Button({ size = "md", variant = "secondary", type = "button", ...props }: ButtonProps) {
  const controlSize = useControlSize(size);
  return <button {...props} type={type} data-ui="button" data-variant={variant} data-size={controlSize} />;
}

export function RefreshButton({ onClick, disabled, refreshing = false }: {
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  refreshing?: boolean;
}) {
  const label = tx("刷新");
  return (
    <Button data-action="refresh" aria-label={label} title={label} aria-busy={refreshing || undefined}
      disabled={disabled || refreshing} onClick={onClick}>
      <RefreshCw size={15} aria-hidden="true" />
    </Button>
  );
}

/** A native trigger for navigation, cards, and other controls with their own layout. */
export function UnstyledButton({ type = "button", ...props }: ComponentPropsWithRef<"button">) {
  return <button {...props} type={type} data-ui="unstyled-button" />;
}

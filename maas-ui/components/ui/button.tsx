/** @jsxImportSource react */
"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import type { ComponentPropsWithRef, MouseEventHandler } from "react";
import { tx } from "@/features/admin/i18n/runtime";
import { useControlSize, type ControlSize } from "./toolbar";

export type ButtonProps = ComponentPropsWithRef<"button"> & {
  size?: ControlSize;
  iconOnly?: boolean;
  variant?: "primary" | "secondary" | "danger" | "ghost";
};

export function Button({ size = "md", variant = "secondary", type = "button", iconOnly, ...props }: ButtonProps) {
  const controlSize = useControlSize(size);
  return <button {...props} type={type} data-ui="button" data-variant={variant} data-size={controlSize} data-icon-button={iconOnly || undefined} />;
}

export function RowActionButton({ destructive, ...props }: Omit<ButtonProps, "size" | "variant" | "className" | "style"> & { destructive?: boolean }) {
  return <Button {...props} className={undefined} style={undefined} size="sm" variant="ghost" data-row-action="" data-tone={destructive ? "danger" : undefined} />;
}

export function RowActionLink({ href, title, children }: Pick<ComponentPropsWithRef<typeof Link>, "href" | "title" | "children">) {
  return <Link href={href} title={title} data-row-action="">{children}</Link>;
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

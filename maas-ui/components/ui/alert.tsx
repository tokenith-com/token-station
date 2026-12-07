/** @jsxImportSource react */
import type { ComponentPropsWithRef, ReactNode } from "react";

export type AlertProps = Omit<ComponentPropsWithRef<"div">, "title" | "role"> & {
  variant?: "error" | "warning" | "info" | "success";
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
};

export function Alert({ variant = "error", title, children, actions, compact, ...props }: AlertProps) {
  return (
    <div {...props} data-ui="alert" data-variant={variant} data-compact={compact || undefined}
      role={variant === "error" || variant === "warning" ? "alert" : "status"}>
      <div className="ui-alert-content">
        {title != null && <strong className="ui-alert-title">{title}</strong>}
        {children}
      </div>
      {actions != null && <div className="ui-alert-actions">{actions}</div>}
    </div>
  );
}

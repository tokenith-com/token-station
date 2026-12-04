import type { ReactNode } from "react";

export function EmptyState({ icon, title, description, action, compact, announce }: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  announce?: boolean;
}) {
  return (
    <div className="ui-empty-state" data-compact={compact || undefined} role={announce ? "status" : undefined}>
      {icon != null && <span className="ui-empty-state-icon" aria-hidden="true">{icon}</span>}
      <strong>{title}</strong>
      {description != null && <p>{description}</p>}
      {action}
    </div>
  );
}

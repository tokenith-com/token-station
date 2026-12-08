/** @jsxImportSource react */
import type { ComponentPropsWithoutRef, ReactNode } from "react";

export function MetricGrid({ description, compact, children, ...props }: ComponentPropsWithoutRef<"section"> & {
  description?: ReactNode;
  compact?: boolean;
}) {
  return <section {...props} data-ui="metric-grid" data-compact={compact || undefined}>
    {description && <p className="ui-metric-grid-description">{description}</p>}
    {children}
  </section>;
}

type MetricCardProps = ComponentPropsWithoutRef<"article"> & {
  label: ReactNode;
  value: ReactNode;
  compactValue?: boolean;
  valueTitle?: string;
  detail?: ReactNode;
  badge?: ReactNode;
};

export function MetricCard({ label, value, compactValue, valueTitle, detail, badge, ...props }: MetricCardProps) {
  return <article {...props} data-ui="metric-card">
    <div className="ui-metric-heading">
      <span className="ui-metric-label">{label}</span>
      {badge != null && <span className="ui-metric-badge">{badge}</span>}
    </div>
    <strong className="ui-metric-value" data-compact={compactValue || undefined} title={valueTitle}>{value}</strong>
    <div className="ui-metric-detail">{detail}</div>
  </article>;
}

type PanelHeadingProps = {
  heading: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
};

function PanelHeading({ heading, headingLevel: Heading, description, actions }: PanelHeadingProps & {
  headingLevel: "h2" | "h3";
}) {
  return <header className="ui-panel-heading">
    <div>
      <Heading>{heading}</Heading>
      {description != null && <div className="ui-panel-description">{description}</div>}
    </div>
    {actions}
  </header>;
}

export function SummaryGrid({ layout, ...props }: ComponentPropsWithoutRef<"div"> & {
  layout?: "split" | "stack" | "cards" | "stretch" | "pairs";
}) {
  return <div {...props} data-ui="summary-grid" data-layout={layout} />;
}

export function SummaryPanel({ as: Panel = "section", heading, description, actions, headingLevel = "h2", wide, alignStart, children, ...props }:
  ComponentPropsWithoutRef<"section"> & PanelHeadingProps & {
    as?: "section" | "article";
    headingLevel?: "h2" | "h3";
    wide?: boolean;
    alignStart?: boolean;
  }) {
  return <Panel {...props} data-ui="summary-panel" data-wide={wide || undefined} data-align-start={alignStart || undefined}>
    <PanelHeading heading={heading} headingLevel={headingLevel} description={description} actions={actions} />
    <div className="ui-panel-body">{children}</div>
  </Panel>;
}

type SettingsPanelProps = ComponentPropsWithoutRef<"section"> & PanelHeadingProps;

export function SettingsPanel({ heading, description, actions, children, ...props }: SettingsPanelProps) {
  return <section {...props} data-ui="settings-panel">
    <PanelHeading heading={heading} headingLevel="h3" description={description} actions={actions} />
    {children}
  </section>;
}

export function SettingsGroup({ heading, compact, children }: { heading?: ReactNode; compact?: boolean; children: ReactNode }) {
  return <div className="ui-settings-group" data-compact={compact || undefined}>
    {heading && <h4>{heading}</h4>}
    <dl>{children}</dl>
  </div>;
}

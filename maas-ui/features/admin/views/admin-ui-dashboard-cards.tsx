import { localizeBuiltinContribution } from "../i18n/builtin-admin-ui";
import { MetricCard, MetricGrid, SummaryGrid, SummaryPanel } from "@/components/ui";
import { type AdminUIContribution, type AppData } from "../core/types";
import { dashboardCardRegistry } from "../domain/admin-ui-dashboard";
import { formatAdminUIValue } from "../domain/admin-ui-registry";

type DashboardMetricField = {
  name: string;
  type: "metric";
  label: string;
  source?: string;
  value?: string | number | boolean;
  format?: "compact" | "money_usd" | "number" | "percent" | string;
  help?: string;
};

export function AdminUIDashboardCards({ data }: { data: AppData }) {
  const cards = dashboardCardRegistry(data)
    .map((entry) => ({ ...entry, contribution: localizeBuiltinContribution(entry.contribution) }))
    .map((entry) => ({ ...entry, fields: dashboardMetricFields(entry.contribution) }))
    .filter((card) => card.fields.length > 0);

  if (cards.length === 0) return null;

  return (
    <SummaryGrid layout="cards" data-dashboard-composition={cards[0]?.composition?.id} data-dashboard-layout={cards[0]?.composition?.layout}>
      {cards.map(({ contribution, fields, key, slot }) => (
        <SummaryPanel
          as="article"
          wide={slot?.size === "wide"}
          alignStart={slot?.region === "side"}
          heading={contribution.title || contribution.id}
          description={contribution.plugin_id}
          data-dashboard-region={slot?.region}
          data-dashboard-size={slot?.size}
          key={key}
        >
          <MetricGrid compact>
            {fields.map(field => (
              <MetricCard key={field.name} label={field.label} value={dashboardMetricValue(data, field)} detail={field.help} />
            ))}
          </MetricGrid>
        </SummaryPanel>
      ))}
    </SummaryGrid>
  );
}

export function dashboardMetricFields(contribution: AdminUIContribution): DashboardMetricField[] {
  const rawFields = contribution.schema?.fields;
  if (!Array.isArray(rawFields)) return [];
  return rawFields.flatMap((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const field = raw as Record<string, unknown>;
    if (schemaString(field.type) !== "metric") return [];
    const name = schemaString(field.name);
    if (!name) return [];
    return [{
      name,
      type: "metric",
      label: schemaString(field.label) || name,
      source: schemaString(field.source),
      value: schemaScalar(field.value),
      format: schemaString(field.format),
      help: schemaString(field.help),
    }];
  });
}

export function dashboardMetricValue(data: AppData, field: DashboardMetricField) {
  const rawValue = field.value ?? dashboardSourceValue(data, field.source);
  return formatAdminUIValue(rawValue, field);
}

function dashboardSourceValue(data: AppData, source?: string) {
  if (!source) return undefined;
  const segments = source.split(".").map((segment) => segment.trim()).filter(Boolean);
  let current: unknown = data;
  for (const segment of segments) {
    if (segment === "length" && Array.isArray(current)) {
      current = current.length;
      continue;
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function schemaString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function schemaScalar(value: unknown) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined;
}

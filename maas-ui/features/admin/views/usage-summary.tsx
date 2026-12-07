import { MetricCard, MetricGrid } from "@/components/ui";
import { BarChart3, Brain, CircleDollarSign, Database, KeyRound, Layers, Server } from "lucide-react";
import type { ReactNode } from "react";
import { canAccessView } from "../core/navigation";
import type { AdminUser, AppData, Summary, UsagePoint } from "../core/types";
import { formatMoney, formatNumber } from "../domain/formatting";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";

function formatTokenCount(value: number) {
  return new Intl.NumberFormat(languageLocale(), { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

export function usageTrendDelta(values: readonly number[]) {
  const clean = values.filter(value => Number.isFinite(value));
  if (clean.length < 2) return "+0%";
  const previous = clean[0] || 0;
  const current = clean.at(-1) || 0;
  if (previous <= 0) return current <= 0 ? "+0%" : "+100%";
  const delta = ((current - previous) / previous) * 100;
  return `${delta >= 0 ? "+" : ""}${delta.toFixed(Math.abs(delta) >= 10 ? 0 : 1)}%`;
}

function UsageMetricCard({ label, value, icon: Icon, detail, exact, badge }: {
  label: string;
  value: string;
  icon: typeof BarChart3;
  detail?: ReactNode;
  exact?: string;
  badge?: string;
}) {
  return <MetricCard
    role="group"
    aria-label={label}
    label={<><Icon size={16} aria-hidden="true" />{label}</>}
    value={value}
    valueTitle={exact ?? value}
    detail={detail}
    badge={badge}
  />;
}

type UsageScope =
  | { kind: "cumulative"; series: readonly UsagePoint[] }
  | { kind: "period"; personal?: boolean };

export function UsageSummaryCards({ summary, scope, children }: {
  summary: Summary;
  scope: UsageScope;
  children?: ReactNode;
}) {
  const period = scope.kind === "period";
  const cached = summary.cached_input_tokens ?? 0;
  const reasoning = summary.reasoning_output_tokens ?? 0;
  const hitRate = summary.input_tokens > 0
    ? new Intl.NumberFormat(languageLocale(), { style: "percent", maximumFractionDigits: 1 }).format(
      Math.min(1, Math.max(0, cached / summary.input_tokens)),
    )
    : "—";
  return <MetricGrid
    aria-label={tx("用量概览")}
    description={period ? undefined : tx("全部历史（不受趋势时间范围影响）")}
  >
    <UsageMetricCard
      label={tx("请求数")}
      value={formatNumber(summary.request_count)}
      icon={BarChart3}
      detail={period ? formatTranslationTemplate(tx("错误 {count} 次"), { count: formatNumber(summary.errors) }) : undefined}
      badge={period ? undefined : usageTrendDelta(scope.series.map(point => point.request_count))}
    />
    <UsageMetricCard
      label={tx("总 Token")}
      value={formatTokenCount(summary.total_tokens)}
      exact={formatNumber(summary.total_tokens)}
      icon={Database}
      detail={period ? formatTranslationTemplate(tx("输入 {input} · 输出 {output}"), {
        input: formatTokenCount(summary.input_tokens),
        output: formatTokenCount(summary.output_tokens),
      }) : undefined}
      badge={period ? undefined : usageTrendDelta(scope.series.map(point => point.total_tokens))}
    />
    <UsageMetricCard
      label={tx(period && scope.personal ? "本人估算金额" : "估算成本")}
      value={`$${formatMoney(summary.estimated_cost_usd)}`}
      icon={CircleDollarSign}
      detail="USD"
      badge={period ? undefined : usageTrendDelta(scope.series.map(point => point.estimated_cost_usd))}
    />
    {period && <>
      <UsageMetricCard
        label={tx("缓存读取")}
        value={formatTokenCount(cached)}
        exact={formatNumber(cached)}
        icon={Layers}
        detail={formatTranslationTemplate(tx("缓存命中率 {rate}"), { rate: hitRate })}
      />
      <UsageMetricCard
        label={tx("推理 Token")}
        value={formatTokenCount(reasoning)}
        exact={formatNumber(reasoning)}
        icon={Brain}
        detail={tx("已计入输出 Token")}
      />
    </>}
    {children}
  </MetricGrid>;
}

export function OverviewUsageSummary({ data, user, series, providerCaption }: {
  data: AppData;
  user: AdminUser;
  series: readonly UsagePoint[];
  providerCaption: string;
}) {
  const ui = useCustomerTerminology();
  const activeProviders = data.providers.filter(provider => provider.status === "active" && provider.healthy).length;
  const providerCount = data.providers.length;
  const keyCount = data.summary.api_key_count ?? data.keys.length;
  return <UsageSummaryCards summary={data.summary} scope={{ kind: "cumulative", series }}>
    {canAccessView(user, "providers")
      ? <UsageMetricCard
        label={ui("Provider")}
        value={`${formatNumber(activeProviders)} / ${formatNumber(providerCount)}`}
        icon={Server}
        badge={`${tx("在线")} ${formatNumber(activeProviders)}`}
        detail={providerCaption}
      />
      : <UsageMetricCard
        label="API Key"
        value={formatNumber(keyCount)}
        icon={KeyRound}
        badge={tx("已发放")}
        detail={tx("内部调用凭证")}
      />}
  </UsageSummaryCards>;
}

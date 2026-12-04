import { DataTableFrame, EmptyState, SummaryPanel, UnstyledButton } from "@/components/ui";
import { useState } from "react";
import type { UsagePoint } from "../core/types";
import type { UsageReport } from "../core/usage-report-types";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";

function count(value: number, compact = false) {
  return new Intl.NumberFormat(languageLocale(), compact ? { notation: "compact", maximumFractionDigits: 1 } : {}).format(value);
}

function pointLabel(point: UsagePoint, report: UsageReport, compact: boolean) {
  const hourly = report.granularity === "hour";
  const date = new Date(hourly ? point.date : `${point.date.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return point.date;
  const options: Intl.DateTimeFormatOptions = hourly
    ? (compact ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" })
    : report.granularity === "month" ? { year: "numeric", month: "short" } : { month: "short", day: "numeric", ...(compact ? {} : { year: "numeric" }) };
  return new Intl.DateTimeFormat(languageLocale(), { ...options, timeZone: hourly ? report.timezone : "UTC" }).format(date);
}

function pointDescription(point: UsagePoint, report: UsageReport) {
  return formatTranslationTemplate(tx("{time}：输入 {input}，输出 {output}，请求 {requests}"), {
    time: pointLabel(point, report, false), input: count(point.input_tokens), output: count(point.output_tokens), requests: count(point.request_count),
  });
}

export function UsageReportChart({ report }: { report: UsageReport }) {
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const points = report.timeseries;
  const activePoint = points.find((point) => point.date === activeDate);
  const max = Math.max(1, ...points.map((point) => point.input_tokens + point.output_tokens));
  const hasRequests = points.some((point) => point.request_count > 0 || point.total_tokens > 0);
  const labelInterval = Math.max(1, Math.ceil((points.length - 1) / 4));
  return <SummaryPanel
    className="global-usage-chart"
    aria-label={tx("Token 用量趋势")}
    heading={tx("Token 用量趋势")}
    description={formatTranslationTemplate(tx("统计时区：{timezone}"), { timezone: report.timezone })}
    actions={<div className="global-usage-legend"><span><i className="input" />{tx("输入")}</span><span><i className="output" />{tx("输出")}</span></div>}
  >
    {!hasRequests ? <EmptyState compact title={tx("此时间范围内暂无用量")} /> : <>
      <div className="global-usage-chart-scale" aria-hidden="true">{count(max, true)}</div>
      <div className="global-usage-chart-scroll">
        <div className="global-usage-bars" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(8px, 1fr))` }}>
          {points.map((point, index) => <div className="global-usage-bar-column" key={point.date}>
            <UnstyledButton type="button" className="global-usage-bar" aria-label={pointDescription(point, report)} aria-pressed={activeDate === point.date} onFocus={() => setActiveDate(point.date)} onMouseEnter={() => setActiveDate(point.date)} onClick={() => setActiveDate(point.date)}>
              <span className="global-usage-bar-output" aria-hidden="true" style={{ height: `${point.output_tokens / max * 100}%` }} />
              <span className="global-usage-bar-input" aria-hidden="true" style={{ height: `${point.input_tokens / max * 100}%` }} />
            </UnstyledButton>
            <span className="global-usage-bar-label" aria-hidden="true">{index % labelInterval === 0 || index === points.length - 1 ? pointLabel(point, report, true) : ""}</span>
          </div>)}
        </div>
      </div>
      <p className="global-usage-chart-selection" aria-live="polite">{activePoint ? pointDescription(activePoint, report) : tx("悬停或聚焦柱形可查看用量明细")}</p>
      <details open className="global-usage-chart-data">
        <summary>{tx("查看趋势数据")}</summary>
        <DataTableFrame label={tx("用量统计")} className="global-usage-chart-table"><table>
          <caption>{tx("Token 用量趋势")}</caption>
          <thead><tr><th scope="col">{tx("时间")}</th><th scope="col">{tx("输入 Token")}</th><th scope="col">{tx("输出 Token")}</th><th scope="col">{tx("调用次数")}</th></tr></thead>
          <tbody>{[...points].reverse().map((point) => <tr key={point.date}><th scope="row">{pointLabel(point, report, false)}</th><td>{count(point.input_tokens)}</td><td>{count(point.output_tokens)}</td><td>{count(point.request_count)}</td></tr>)}</tbody>
        </table></DataTableFrame>
      </details>
    </>}
  </SummaryPanel>;
}

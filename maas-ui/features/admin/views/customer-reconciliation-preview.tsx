import { Alert, DataTable, EmptyState, FilterBar, Select, SettingsGroup, SummaryGrid, SummaryPanel } from "@/components/ui";
import { reportRequest } from "./customer-reconciliation-api";
import { useEffect, useRef, useState } from "react";
import { type ApiContext } from "../core/types";
import { type ReportSnapshot } from "../domain/customer-reconciliation";
import { languageLocale, tx } from "../i18n/runtime";

export function CustomerReportPreview({ api, snapshot, onChange }: { api: ApiContext; snapshot: ReportSnapshot; onChange: (value: ReportSnapshot) => void }) {
  const [group, setGroup] = useState("model");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const summary = snapshot.summary;
  const groups = (summary.groups ?? []).filter(item => item.dimension === group);
  const startIndex = (snapshot.page - 1) * snapshot.page_size;
  const number = (value: number) => new Intl.NumberFormat(languageLocale()).format(value);
  const money = (value: string | null, style: "currency" | "decimal" = "currency") => value === null
    ? tx("未知")
    : new Intl.NumberFormat(languageLocale(), {
      style, currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: Math.max(6, value.split(".")[1]?.length ?? 0),
    }).format(Number(value));
  const date = (value: string) => new Intl.DateTimeFormat(languageLocale(), { dateStyle: "short", timeStyle: "short", timeZone: snapshot.query.timezone }).format(new Date(value));
  const paging = useRef<AbortController | null>(null);
  useEffect(() => () => { paging.current?.abort(); }, [snapshot.job.id]);
  async function page(value: number) {
    paging.current?.abort();
    const controller = new AbortController(); paging.current = controller;
    setBusy(true); setError("");
    try {
      const result = await reportRequest<ReportSnapshot>(api, `/jobs/${encodeURIComponent(snapshot.job.id)}?page=${value}`, undefined, controller.signal);
      if (!controller.signal.aborted && result.job.id === snapshot.job.id) onChange(result);
    }
    catch (caught) { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : tx("对账请求失败")); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <SummaryGrid className="reconciliation-preview" layout="stack">
    <SummaryPanel heading={`${tx("消费预览")}：${snapshot.customer.name}`} description={<>
      <p>{snapshot.query.from} — {snapshot.query.to} ({snapshot.query.timezone})</p>
      <p>{tx("数据截止时间")}：<time dateTime={snapshot.job.created_at}>{date(snapshot.job.created_at)}</time> <code>{snapshot.job.id}</code></p>
    </>}>
      <p className="reconciliation-note">{tx("消费对账报表，不代表正式结账、发票或收付款确认。")}</p>
      {summary.partial ? <Alert variant="info" compact>{tx("这是按模型或 API Key 筛选的局部报表，不是客户账期总账。")}</Alert> : null}
      {summary.unknown_amount || summary.incomplete ? <Alert variant="warning" compact>{tx("存在未知金额或历史依据不足，请先核对，不能按零费用处理。")}</Alert> : null}
      <SettingsGroup compact>
        <div><dt>{tx("已知消费金额 USD")}</dt><dd>{money(summary.known_amount)}</dd></div>
        <div><dt>{tx("已确认钱包扣费 USD")}</dt><dd>{money(summary.wallet_debit)}</dd></div>
        <div><dt>{tx("请求数")}</dt><dd>{number(summary.requests)}</dd></div>
        <div><dt>{tx("成功 / 失败 / 未知结果")}</dt><dd>{number(summary.success)} / {number(summary.failed)} / {number(summary.unknown_outcome)}</dd></div>
        <div><dt>{tx("未知金额记录")}</dt><dd>{number(summary.unknown_amount)}</dd></div>
        <div><dt>{tx("依据不足记录")}</dt><dd>{number(summary.incomplete)}</dd></div>
        <div><dt>{tx("钱包扣费未知记录")}</dt><dd>{number(summary.unknown_debit)}</dd></div>
      </SettingsGroup>
      <p className="reconciliation-note">{tx("消费与实际钱包扣费分别核对；充值、预占不计入消费，不使用当前价格补算历史费用。")}</p>
    </SummaryPanel>
    <SummaryPanel heading={tx("分组汇总")} actions={
      <FilterBar>
        <Select aria-label={tx("汇总维度")} value={group} onChange={event => setGroup(event.target.value)}>
          <option value="model">{tx("模型汇总")}</option>
          <option value="day">{tx("每日汇总")}</option>
          <option value="key">{tx("API Key 汇总")}</option>
        </Select>
      </FilterBar>
    }>
      <DataTable
        tableLayout="fixed"
        label={tx("分组汇总")}
        rows={groups}
        rowKey={item => JSON.stringify([item.value, item.currency])}
        empty={<EmptyState compact announce title={tx("当前汇总维度暂无数据")} />}
        columns={[
          { key: "group", header: tx("分组"), cell: item => item.value || tx("未知") },
          { key: "requests", header: tx("请求数"), numeric: true, cell: item => number(item.requests) },
          { key: "amount", header: tx("已知消费金额 USD"), numeric: true, cell: item => <span title={item.known_amount}>{money(item.known_amount, "decimal")}</span> },
          { key: "unknown", header: tx("未知金额记录"), numeric: true, cell: item => number(item.unknown) },
        ]}
      />
    </SummaryPanel>
    <SummaryPanel heading={tx("调用明细")}>
      {error ? <Alert compact>{error}</Alert> : null}
      <DataTable
        tableLayout="auto"
        label={tx("调用明细")}
        rows={snapshot.rows}
        rowKey={row => row.id}
        busy={busy}
        empty={<EmptyState compact announce title={tx("暂无调用明细")} description={summary.requests ? undefined : tx("该客户在所选范围内没有可归属的消费记录。")} />}
        columns={[
          { key: "id", header: tx("请求 ID"), cell: row => <code>{row.request_id}</code> },
          { key: "time", header: tx("时间"), cell: row => <div className="stacked-cell">{date(row.at)}<small>{row.time_basis === "legacy_completion" ? tx("旧记录按完成时间") : tx("按请求开始时间")}</small></div> },
          { key: "model", header: tx("模型"), cell: row => row.model },
          { key: "api-key", header: "API Key", cell: row => row.key_name || row.key_id },
          { key: "outcome", header: tx("结果"), cell: row => row.outcome === "success" ? tx("成功") : row.outcome === "failed" ? tx("失败") : tx("未知") },
          { key: "amount", header: tx("消费金额"), numeric: true, cell: row => <span title={row.amount ?? ""}>{money(row.amount)}</span> },
          { key: "evidence", header: tx("计费明细"), cell: row => <details>
            <summary>{row.state === "estimated" ? tx("已记录费用") : tx("依据待核对")}</summary>
            {row.lines?.map((line, index) => <p key={index}>{line.kind}: {line.quantity ?? line.units}{!["audio_second", "search_unit"].includes(line.kind) ? " ÷ 1,000,000" : ""} × {line.rate} = {line.amount} USD</p>)}
          </details> },
        ]}
        pagination={snapshot.job.row_count > 0 ? {
          alwaysVisible: true,
          disabled: busy,
          label: tx("明细分页"),
          navigation: "steps",
          pagination: {
            page: snapshot.page,
            pageSize: snapshot.page_size,
            pageCount: Math.max(1, Math.ceil(snapshot.job.row_count / snapshot.page_size)),
            startIndex,
            endIndex: startIndex + snapshot.rows.length,
            setPage: value => void page(value),
          },
          summaryTemplate: false,
          totalItems: snapshot.job.row_count,
        } : undefined}
      />
    </SummaryPanel>
  </SummaryGrid>;
}

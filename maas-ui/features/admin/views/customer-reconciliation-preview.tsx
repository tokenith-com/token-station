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
  const number = (value: number) => new Intl.NumberFormat(languageLocale()).format(value);
  const money = (value: string | null) => value === null ? tx("未知") : new Intl.NumberFormat(languageLocale(), { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: Math.max(6, value.split(".")[1]?.length ?? 0) }).format(Number(value));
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
  return <section className="reconciliation-preview">
    <h3>{tx("消费预览")}：{snapshot.customer.name}</h3>
    <p>{snapshot.query.from} — {snapshot.query.to} ({snapshot.query.timezone})</p>
    <p>{tx("数据截止时间")}：{date(snapshot.job.created_at)} <code>{snapshot.job.id}</code></p>
    <p className="reconciliation-note">{tx("消费对账报表，不代表正式结账、发票或收付款确认。")}</p>
    {summary.partial ? <p role="status">{tx("这是按模型或 API Key 筛选的局部报表，不是客户账期总账。")}</p> : null}
    {summary.unknown_amount || summary.incomplete ? <p className="reconciliation-warning" role="status">{tx("存在未知金额或历史依据不足，请先核对，不能按零费用处理。")}</p> : null}
    <dl className="reconciliation-summary">
      {[ [tx("已知消费金额 USD"), money(summary.known_amount)], [tx("已确认钱包扣费 USD"), money(summary.wallet_debit)], [tx("请求数"), number(summary.requests)], [tx("成功 / 失败 / 未知结果"), `${number(summary.success)} / ${number(summary.failed)} / ${number(summary.unknown_outcome)}`], [tx("未知金额记录"), number(summary.unknown_amount)], [tx("依据不足记录"), number(summary.incomplete)], [tx("钱包扣费未知记录"), number(summary.unknown_debit)] ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <p>{tx("消费与实际钱包扣费分别核对；充值、预占不计入消费，不使用当前价格补算历史费用。")}</p>
    <div className="reconciliation-tabs" role="group" aria-label={tx("汇总维度")}>
      {[["model", "模型汇总"], ["day", "每日汇总"], ["key", "API Key 汇总"]].map(([value, label]) => <button aria-pressed={group === value} onClick={() => setGroup(value)} key={value} type="button">{tx(label)}</button>)}
    </div>
    <div className="reconciliation-table-wrap"><table><thead><tr>{["分组", "请求数", "已知消费金额 USD", "未知金额记录"].map(label => <th key={label}>{tx(label)}</th>)}</tr></thead><tbody>{(summary.groups ?? []).filter(item => item.dimension === group).map(item => <tr key={item.value}><td>{item.value || tx("未知")}</td><td>{number(item.requests)}</td><td title={item.known_amount}>{money(item.known_amount)}</td><td>{number(item.unknown)}</td></tr>)}</tbody></table></div>
    <h3>{tx("调用明细")}</h3>
    {error ? <p role="alert">{error}</p> : null}
    <div className="reconciliation-table-wrap"><table><thead><tr>{["请求 ID", "时间", "模型", "API Key", "结果", "消费金额", "计费明细"].map(label => <th key={label}>{tx(label)}</th>)}</tr></thead><tbody>{snapshot.rows.map(row => <tr key={row.id}><td><code>{row.request_id}</code></td><td>{date(row.at)}<small>{row.time_basis === "legacy_completion" ? tx("旧记录按完成时间") : tx("按请求开始时间")}</small></td><td>{row.model}</td><td>{row.key_name || row.key_id}</td><td>{row.outcome === "success" ? tx("成功") : row.outcome === "failed" ? tx("失败") : tx("未知")}</td><td title={row.amount ?? ""}>{money(row.amount)}</td><td><details><summary>{row.state === "estimated" ? tx("已记录费用") : tx("依据待核对")}</summary>{row.lines?.map((line, index) => <p key={index}>{line.kind}: {line.quantity ?? line.units}{!["audio_second", "search_unit"].includes(line.kind) ? " ÷ 1,000,000" : ""} × {line.rate} = {line.amount} USD</p>)}</details></td></tr>)}</tbody></table></div>
    {!summary.requests ? <p role="status">{tx("该客户在所选范围内没有可归属的消费记录。")}</p> : <nav className="reconciliation-pagination" aria-label={tx("明细分页")}><button disabled={busy || snapshot.page <= 1} onClick={() => void page(snapshot.page - 1)} type="button">{tx("上一页")}</button><span>{number(snapshot.page)} / {number(Math.max(1, Math.ceil(snapshot.job.row_count / snapshot.page_size)))}</span><button disabled={busy || snapshot.page * snapshot.page_size >= snapshot.job.row_count} onClick={() => void page(snapshot.page + 1)} type="button">{tx("下一页")}</button></nav>}
  </section>;
}

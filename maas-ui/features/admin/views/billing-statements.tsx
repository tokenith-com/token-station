"use client";
import { RequiredMark, Alert, FormSection, ActionBar, Button, Modal, ModalFooter, Select, Input } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";

import { CustomerPicker } from "./customer-reconciliation-picker";
import { BillingProjectPicker } from "./billing-project-picker";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { type ApiContext } from "../core/types";
import { normalizeStatementExchangeRateInput, readStatementCurrencyPreferences, statementCurrencies, statementCurrencyStorageKey, validStatementExchangeRate, type StatementCurrency, type StatementCurrencyPreferences } from "../domain/billing-currency";
import { formatStatementAmount, formatStatementQuantity, shiftStatementDate, statementCSV, statementMonth, type StatementQuery, type StatementResult, type StatementSide } from "../domain/billing-statements";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, readAdminError } from "../resources/payloads";
import { DataSection, SimpleTable } from "../shared/ui";

type StatementProps = { api: ApiContext; side?: StatementSide; model?: string; providerID?: string; onClose?: () => void };

export function StatementLauncher({ renderTrigger, returnFocusRef, onOpen, ...props }: StatementProps & { renderTrigger?: (onClick: () => void) => ReactNode; onOpen?: () => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const restoreFocus = useCallback(() => returnFocusRef?.current?.focus(), [returnFocusRef]);
  useEffect(() => {
    if (open) return restoreFocus;
  }, [open, restoreFocus]);
  const close = () => setOpen(false);
  const toggle = () => { if (!open) onOpen?.(); setOpen(current => !current); };
  return <>
    {renderTrigger ? renderTrigger(toggle) : <Button variant="ghost" size="sm" type="button" onClick={toggle}>{props.side === "provider" ? tx("上游费用对账单") : tx("下游费用对账单")}</Button>}
    {open ? createPortal(
      <Modal open title={tx("费用对账单")} className="statement-drawer" onClose={close}
        footer={<ModalFooter><Button variant="secondary" onClick={close}>{tx("取消")}</Button></ModalFooter>}>
        <BillingStatements {...props} />
      </Modal>, document.body,
    ) : null}
  </>;
}

export function BillingStatements({ api, side = "tenant", model = "", providerID = "" }: StatementProps) {
  const ui = useCustomerTerminology();
  const formId = useId();
  const [query, setQuery] = useState<StatementQuery>(() => {
    const { from, to } = statementMonth();
    return { side, from, to: shiftStatementDate(to, -1), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", customer: "", project_ids: [], provider_id: providerID, resource_id: "", model };
  });
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [needsCustomers, setNeedsCustomers] = useState(false);
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);
  const [customerError, setCustomerError] = useState("");
  const [result, setResult] = useState<StatementResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [projectError, setProjectError] = useState("");
  const [currencyPreferences, setCurrencyPreferences] = useState<StatementCurrencyPreferences>({ currency: "USD", rates: {} });
  useEffect(() => {
    try { setCurrencyPreferences(readStatementCurrencyPreferences(window.localStorage.getItem(statementCurrencyStorageKey))); }
    catch { /* Storage may be unavailable in private browser contexts. */ }
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await adminFetch(api, "/api/admin/projects");
        if (!response.ok) throw new Error(await readAdminError(response, ui("项目加载失败")));
        const payload = await response.json() as { data: { id: string; name: string }[] };
        if (active) setProjects(payload.data ?? []);
      } catch (caught) { if (active) setProjectError(caught instanceof Error ? caught.message : ui("项目加载失败")); }
    })();
    return () => { active = false; };
  }, [api, ui]);
  const showCustomers = query.side !== "provider";
  useEffect(() => {
    if (!needsCustomers) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await adminFetch(api, "/api/admin/resources/teams", { signal: controller.signal });
        if (!response.ok) throw new Error(await readAdminError(response, tx("客户列表加载失败")));
        const payload = await response.json() as { data: { name: string }[] };
        if (!controller.signal.aborted) {
          const names = [...new Set((payload.data ?? []).map(team => team.name).filter(Boolean))];
          setCustomers(names.map(name => ({ id: name, name })));
          setCustomerError("");
        }
      } catch (caught) {
        if (!controller.signal.aborted) setCustomerError(caught instanceof Error ? caught.message : tx("客户列表加载失败"));
      }
    })();
    return () => controller.abort();
  }, [api, needsCustomers]);
  function change(patch: Partial<StatementQuery>) { setQuery(current => ({ ...current, ...patch })); setResult(null); setError(""); }
  function changeCurrency(preferences: StatementCurrencyPreferences, editedCurrency?: StatementCurrency) {
    setCurrencyPreferences(preferences); setResult(null); setError("");
    try {
      const saved = readStatementCurrencyPreferences(window.localStorage.getItem(statementCurrencyStorageKey));
      const rates = { ...saved.rates };
      if (editedCurrency) rates[editedCurrency] = preferences.rates[editedCurrency];
      window.localStorage.setItem(statementCurrencyStorageKey, JSON.stringify(readStatementCurrencyPreferences(JSON.stringify({ currency: preferences.currency, rates }))));
    }
    catch { /* Currency conversion remains available without browser storage. */ }
  }
  function changeRate(input: HTMLInputElement) {
    const rate = normalizeStatementExchangeRateInput(input.value, languageLocale());
    if (rate !== input.value) {
      const { selectionStart, selectionEnd, selectionDirection } = input;
      // Supported decimal separators have equal length. Keep the caret where
      // the user is editing before React reconciles the normalized value.
      input.value = rate;
      if (selectionStart !== null && selectionEnd !== null) input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? "none");
    }
    changeCurrency({ ...currencyPreferences, rates: { ...currencyPreferences.rates, [currencyPreferences.currency]: rate } }, currencyPreferences.currency);
  }
  async function preview(event: FormEvent) {
    event.preventDefault(); event.stopPropagation(); setError(""); setResult(null);
    if (query.side === "tenant" && query.project_ids.length === 0) { setError(ui("请选择至少一个客户项目")); return; }
    if (query.side === "tenant" && !query.customer) { setError(tx("请选择客户")); return; }
    const currency = currencyPreferences.currency;
    const rate = currencyPreferences.rates[currency] ?? "";
    if (currency !== "USD" && !validStatementExchangeRate(rate)) { setError(tx("请输入大于 0 的手动汇率，最多 18 位整数和 12 位小数。")); return; }
    setBusy(true);
    try {
      const request = { ...query, to: shiftStatementDate(query.to, 1), display_currency: currency, display_exchange_rate: currency === "USD" ? "1" : rate };
      const response = await adminFetch(api, "/api/admin/billing/statements", { method: "POST", body: JSON.stringify(request) });
      if (!response.ok) throw new Error(await readAdminError(response, tx("对账单生成失败")));
      const statement = await response.json() as StatementResult;
      setResult({ ...statement, totals: statement.totals ?? {}, rows: (Array.isArray(statement.rows) ? statement.rows : []).map((row) => ({ ...row, units: row.units ?? {} })) });
    } catch (caught) { setError(caught instanceof Error ? caught.message : tx("对账单生成失败")); }
    finally { setBusy(false); }
  }
  function download() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([statementCSV(result)], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `tokenstation-${result.query.side}-${result.query.from}-${result.query.to}.csv`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const money = (amount: string | null, currency: string) => amount === null ? tx("未知") : formatStatementAmount(amount, currency, languageLocale());
  const number = (value: number) => new Intl.NumberFormat(languageLocale()).format(value);
  const quantity = (value: string) => formatStatementQuantity(value, languageLocale());
  const date = (value: string, timezone: string) => {
    try { return new Intl.DateTimeFormat(languageLocale(), { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(new Date(value)); }
    catch { return value; }
  };
  const actions = <ActionBar className="billing-form-actions">
    <Button variant="primary" type="submit" form={formId} disabled={busy}>{busy ? tx("生成中") : tx("预览对账单")}</Button>
    {result && <Button variant="secondary" type="button" onClick={download}>{tx("导出当前预览 CSV")}</Button>}
  </ActionBar>;

  return <div className="billing-statement"><DataSection list label="费用对账单">
    <form id={formId} className="statement-filters" onSubmit={event => void preview(event)}>
      <FormSection disabled={busy} className="billing-fields statement-fields" heading={tx("账期与币种")}>
        <label className="field"><span>{tx("对账单类型")}</span><Select value={query.side} onChange={event => change({ side: event.target.value as StatementSide, customer: "", provider_id: "", resource_id: "", model: "", project_ids: [] })}>
          <option value="tenant">{tx("下游费用对账单")}</option><option value="provider">{tx("上游费用对账单")}</option><option value="margin">{tx("预计毛利汇总")}</option>
        </Select></label>
        <label className="field"><span>{tx("开始日期")}<RequiredMark /></span><Input size="md" required type="date" value={query.from} onChange={event => change({ from: event.target.value })} /></label>
        <label className="field"><span>{tx("结束日期")}<RequiredMark /></span><Input size="md" required type="date" min={query.from} value={query.to} onChange={event => change({ to: event.target.value })} /></label>
        <label className="field"><span>{tx("账期时区")}<RequiredMark /></span><Input size="md" required value={query.timezone} onChange={event => change({ timezone: event.target.value })} /></label>
        <label className="field"><span>{tx("对账单币种")}</span><Select value={currencyPreferences.currency} onChange={event => changeCurrency({ ...currencyPreferences, currency: event.target.value as StatementCurrency })}>{statementCurrencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}</Select></label>
        {currencyPreferences.currency !== "USD" ? <label className="field"><span>{tx("手动汇率：1 USD 兑目标币种")}</span><Input size="md" inputMode="decimal" maxLength={31} value={currencyPreferences.rates[currencyPreferences.currency] ?? ""} onChange={event => changeRate(event.currentTarget)} /></label> : null}
      </FormSection>
      <FormSection disabled={busy} className="billing-fields statement-fields" heading={tx("核对范围")}>
        {showCustomers ? (
          <CustomerPicker customers={query.side === "tenant" ? customers : [{ id: "", name: tx("全部") }, ...customers]}
            label={tx("客户名称")} required={query.side === "tenant"} value={query.customer} disabled={busy}
            onOpen={() => setNeedsCustomers(true)} onChange={customer => change({ customer })} />
        ) : <>
          <label className="field"><span>{tx("Provider ID（留空为全部）")}</span><Input size="md" value={query.provider_id} onChange={event => change({ provider_id: event.target.value })} /></label>
          <label className="field"><span>{tx("资源账号 ID（留空为全部）")}</span><Input size="md" value={query.resource_id} onChange={event => change({ resource_id: event.target.value })} /></label>
        </>}
        <label className="field"><span>{query.side === "provider" ? tx("上游模型（留空为全部）") : tx("对外模型（留空为全部）")}</span><Input size="md" value={query.model} onChange={event => change({ model: event.target.value })} /></label>
        {query.side !== "provider" && <BillingProjectPicker projects={projects} value={query.project_ids} onChange={project_ids => change({ project_ids })} />}
      </FormSection>
      {actions}
      <details className="billing-explanation">
        <summary className="ui-summary-help">{tx("对账说明")}</summary>
        <p className="billing-help">{tx("仅供费用核对，不代表确认或收付款。导出与当前预览使用同一份数据。")}</p>
        <p>{tx("换算仅用于对账单显示与导出；收费、价格和预算仍以 USD 记账。币种与手动汇率仅保存在此浏览器，不自动获取汇率。")}</p>
      </details>
      {showCustomers && customerError ? <Alert>{customerError}</Alert> : null}
      {projectError && query.side !== "provider" ? <Alert>{projectError}</Alert> : null}
      {error ? <Alert>{error}</Alert> : null}
    </form>
    {result ? <div className="statement-results">
      <h3>{tx("预览结果")}</h3>
      <div className="statement-summary">
        <strong>{result.query.customer}</strong>
        <span>{statementDateRange(result)} ({result.query.timezone})</span>
        <span>{tx("生成时间")}: {date(result.generated_at, result.query.timezone)}</span>
        <span>{result.time_basis === "request_admission" ? tx("按请求开始时间归集；历史记录按完成时间归集") : tx("按上游尝试开始时间归集；供应商记录保留原始期间")}</span>
      </div>
      {result.unknown_count || result.incomplete_count ? <Alert variant="warning">{tx("成本或历史依据不完整，不能据此确认利润。")}{" "}{tx("未知金额")}: {number(result.unknown_count)} · {tx("依据不足")}: {number(result.incomplete_count)}</Alert> : null}
      {query.side === "provider" ? <p>{tx("供应商金额与本地估算分列，不相加；跨期间记录保留全额，不自动分摊。")}</p> : null}
      <StatementMetrics result={result} money={money} number={number} />
      {query.side === "margin" ? <p><strong>{tx("预计毛利")}: {money(result.estimated_margin_usd, "USD")}</strong>{" "}{tx("仅按请求对应的本地成本估算，不代表净利润或现金结余。")}</p> : null}
      {result.conversion ? <div className="statement-conversion">
        <p>{formatTranslationTemplate(tx("手动换算：1 USD = {rate}"), { rate: money(result.conversion.usd_exchange_rate, result.conversion.currency) })}</p>
        <p>{tx("按已记录 USD 金额换算；缺少 USD 时保留目标币种原金额，其余未知金额不计入合计。")}</p>
        <div className="statement-summary">{Object.entries(result.display_totals ?? {}).map(([source, value]) => <span key={source}>{statementSource(source)} · {result.conversion!.currency}: {money(value, result.conversion!.currency)}</span>)}</div>
        {result.query.side === "margin" ? <p><strong>{tx("换算预计毛利")}: {money(result.display_estimated_margin ?? null, result.conversion.currency)}</strong></p> : null}
      </div> : null}
      <SimpleTable columns={[tx("金额来源"), ui("项目 / 模型"), tx("时间 / 时区"), tx("用量"), tx("金额"), tx("依据")]} paginationKey="billing-statements" rows={result.rows.map(row => [
        statementSource(row.source), <span key="subject">{row.project_id || row.provider_id}<small>{row.model}</small><small>{row.api_key_id || row.resource_id}</small></span>,
        <span key="time">{date(row.at, row.timezone || "UTC")}<small>{row.timezone}</small>{row.end_at ? <small>{date(row.end_at, row.timezone || "UTC")}</small> : null}</span>,
        row.source === "provider_billed" ? `${number(row.usage_quantity ?? 0)} ${row.usage_unit ?? ""}` : [
          ...Object.entries(row.units).filter(([, value]) => value > 0).map(([kind, value]) => `${statementUnit(kind)}: ${number(value)}`),
          ...(row.lines ?? []).filter(line => line.kind === "audio_second" && line.quantity !== undefined).map(line => `${statementUnit(line.kind)}: ${quantity(line.quantity!)}`),
        ].join(" · "),
        result.conversion ? <span key="amount" className="statement-amount"><span>{money(row.amount, row.currency)}</span><small>{formatTranslationTemplate(tx("换算金额：{amount}"), { amount: money(row.display_amount ?? null, result.conversion.currency) })}</small></span> : money(row.amount, row.currency), <details open key="evidence"><summary>{statementStatus(row.status)}</summary><p>{statementReason(row.reason)}</p>{row.external_id ? <p>{row.external_id}</p> : null}{row.price ? <p>{row.price.version || row.price.source}</p> : null}{row.lines?.map(line => <p key={line.kind}>{statementUnit(line.kind)}: {line.kind === "audio_second" ? quantity(line.quantity ?? String(line.units)) : number(line.units)} × {money(line.rate, row.currency)}{line.kind === "audio_second" ? "" : " / 1M"} = {money(line.amount, row.currency)}</p>)}</details>,
      ])} />
    </div> : null}
  </DataSection></div>;
}

function statementDateRange(result: StatementResult) {
  const from = result.query.from || result.from.slice(0, 10);
  const to = shiftStatementDate(result.query.to || result.to.slice(0, 10), -1);
  const date = new Intl.DateTimeFormat(languageLocale(), { dateStyle: "medium", timeZone: "UTC" });
  return date.formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
}

function StatementMetrics({ result, money, number }: {
  result: StatementResult;
  money: (value: string | null, currency: string) => string;
  number: (value: number) => string;
}) {
  const source = result.query.side === "provider" ? "provider_estimate" : "tenant";
  const usage = result.rows.filter(row => row.source === source);
  const requests = new Set(usage.flatMap(row => row.request_id ? [row.request_id] : []));
  const tokenKinds = ["input", "output", "cache_read", "cache_write", "cache_write_5m", "cache_write_1h"];
  const tokens = usage.reduce((sum, row) => sum + tokenKinds.reduce((total, kind) => total + (row.units[kind] ?? 0), 0), 0);
  return <dl className="statement-metrics">
    <div>
      <dt>{tx("金额合计")}</dt>
      {Object.entries(result.totals).map(([key, value]) => {
        const [kind, currency] = key.split(":");
        return <dd key={key}>
          <small>{statementSource(kind)}</small>
          <strong>{currency === "USD_equivalent" ? tx("折算 USD") : currency} · {money(value, currency === "USD_equivalent" ? "USD" : currency)}</strong>
        </dd>;
      })}
      {Object.keys(result.totals).length === 0 && <dd>{tx("暂无数据")}</dd>}
    </div>
    <div><dt>{tx("请求数")}</dt><dd>{requests.size ? number(requests.size) : "—"}</dd></div>
    <div><dt>{tx("Token 总量")}</dt><dd>{usage.some(row => tokenKinds.some(kind => kind in row.units)) ? number(tokens) : "—"}</dd></div>
  </dl>;
}

function statementSource(value: string) { return ({ tenant: tx("租户费用"), provider_estimate: tx("本地估算成本"), provider_billed: tx("供应商账单金额") })[value] ?? value; }
function statementUnit(value: string) { return ({ input: tx("输入"), output: tx("输出"), cache_read: tx("缓存读"), cache_write: tx("缓存写"), cache_write_5m: tx("5 分钟缓存写"), cache_write_1h: tx("1 小时缓存写"), audio_second: tx("音频秒数") })[value] ?? value; }
function statementStatus(value: string) { return ({ estimated: tx("估算"), provider_billed: tx("供应商账单金额"), pending: tx("待核实"), legacy_incomplete: tx("历史依据不足"), period_overlap: tx("跨期间金额") })[value] ?? value; }
function statementReason(value?: string) {
  if (value === "recorded_tenant_charge") return tx("采用已记录费用和历史单价");
  if (value === "supplier_reported") return tx("供应商原始账单金额");
  if (value === "full_supplier_amount_not_prorated") return tx("保留供应商全额，未按所选期间分摊");
  if (value === "usage_presence_and_provider_time_basis_unverified") return tx("按历史价格估算，用量及供应商计时依据待核实");
  return tx("证据不完整，不能将未知金额视为零，也不能使用当前价格补算。");
}

"use client";
import { ActionBar, Alert, DataTableFrame, Button, Pagination, Input, StatusBadge, SummaryPanel, Workspace, WorkspacePanel } from "@/components/ui";
import { useCustomerTerminology } from "../../i18n/customer-copy";

import { Info } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { TeamWalletExchangeRate, TeamWalletExchangeRateHistory } from "@/features/admin/core/usage-report-types";
import type { ApiContext } from "../core/types";
import { languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";

const exchangeRatePath = "/api/admin/team-wallet/exchange-rate";

export function validSettlementRate(value: string) {
  return /^\d{1,18}(?:\.\d{1,6})?$/.test(value) && /[1-9]/.test(value);
}

function normalizedRate(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return `${whole.replace(/^0+(?=\d)/, "")}.${fraction.replace(/0+$/, "")}`;
}

export function SettlementSettingsView({ api }: { api: ApiContext }) {
  const ui = useCustomerTerminology();
  const [rate, setRate] = useState<TeamWalletExchangeRate>();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const pendingSave = useRef(false);
  const [history, setHistory] = useState<TeamWalletExchangeRateHistory>();
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyPage, setHistoryPage] = useState({ offset: 0, revision: 0 });

  useEffect(() => {
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError("");
    setHistory(undefined);
    async function loadHistory() {
      try {
        const response = await adminFetch(api, `${exchangeRatePath}/history?limit=50&offset=${historyPage.offset}`, { signal: controller.signal });
        if (!response.ok) throw new Error(await readAdminError(response, tx("汇率保存历史加载失败")));
        const payload = await response.json() as TeamWalletExchangeRateHistory;
        if (!controller.signal.aborted) setHistory(payload);
      } catch (reason) {
        if (!controller.signal.aborted && !isAuthExpiredError(reason)) setHistoryError(reason instanceof Error ? reason.message : tx("汇率保存历史加载失败"));
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [api, historyPage]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setRate(undefined);
    setInput("");
    setNotice("");
    async function load() {
      try {
        const response = await adminFetch(api, exchangeRatePath, { signal: controller.signal });
        if (!response.ok) throw new Error(await readAdminError(response, tx("结算汇率加载失败")));
        const payload = await response.json() as TeamWalletExchangeRate;
        if (controller.signal.aborted) return;
        setRate(payload);
        setInput(payload.configured ? payload.usd_to_cny : "");
      } catch (reason) {
        if (controller.signal.aborted || isAuthExpiredError(reason)) return;
        setError(reason instanceof Error ? reason.message : tx("结算汇率加载失败"));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, revision]);

  const valid = validSettlementRate(input);
  const unchanged = rate?.configured && normalizedRate(input) === normalizedRate(rate.usd_to_cny);
  const canSave = Boolean(rate) && valid && !unchanged && !loading && !saving;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSave || pendingSave.current) return;
    pendingSave.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await adminFetch(api, exchangeRatePath, { method: "PUT", body: JSON.stringify({ usd_to_cny: input }) });
      if (!response.ok) throw new Error(await readAdminError(response, tx("结算汇率保存失败")));
      const payload = await response.json() as TeamWalletExchangeRate;
      setRate(payload);
      setInput(payload.usd_to_cny);
      setNotice(tx("结算汇率已保存"));
      setHistoryPage(page => ({ offset: 0, revision: page.revision + 1 }));
    } catch (reason) {
      if (!isAuthExpiredError(reason)) setError(reason instanceof Error ? reason.message : tx("结算汇率保存失败"));
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  }

  const rateHelp = tx("请输入大于零的十进制数，整数部分 1–18 位，小数最多 6 位。");
  return (
    <Workspace className="settings-view settlement-settings">
      <WorkspacePanel stack>
        <SummaryPanel
          heading={tx("结算汇率")}
          aria-label={tx("结算汇率")}
          aria-busy={loading || saving}
          description={tx("当前结算按 1:1 计价，保存的汇率不参与扣费。此配置保留供后续使用。")}
          actions={<ActionBar>
            <StatusBadge tone={rate?.configured ? "success" : "neutral"}>
              {loading ? tx("加载中") : rate ? rate.configured ? tx("汇率已配置") : tx("汇率未配置") : tx("结算汇率加载失败")}
            </StatusBadge>
            {!loading && !rate ? <Button variant="secondary" onClick={() => setRevision(value => value + 1)} type="button">{tx("重试")}</Button> : null}
          </ActionBar>}
        >
          {error ? <Alert compact>{error}</Alert> : null}
          {notice ? <Alert variant="success">{notice}</Alert> : null}
          <form onSubmit={event => void save(event)}>
            <label htmlFor="settlement-usd-to-cny">{tx("美元兑人民币汇率")}</label>
            <div className="settlement-rate-field">
              <span>1 USD =</span>
              <Input id="settlement-usd-to-cny" type="text" inputMode="decimal" autoComplete="off" value={input} disabled={!rate || loading || saving}
                aria-describedby="settlement-rate-help" aria-invalid={input !== "" && !valid}
                onChange={event => { setInput(event.target.value); setNotice(""); }} />
              <span>CNY</span>
            </div>
            {input !== "" && !valid
              ? <Alert id="settlement-rate-help" compact>{rateHelp}</Alert>
              : <p id="settlement-rate-help" className="muted">{rateHelp}</p>}
            <Button variant="primary" className="settlement-rate-save" type="submit" disabled={!canSave}>{saving ? tx("保存中") : tx("保存配置")}</Button>
          </form>
        </SummaryPanel>
        <SummaryPanel
          className="settlement-history"
          heading={tx("汇率保存历史")}
          aria-label={tx("汇率保存历史")}
          aria-busy={historyLoading}
          description={tx("历史从功能上线后的成功保存开始记录，既有缺失记录无法恢复。")}
        >
          {historyLoading ? <p role="status">{tx("加载中")}</p> : historyError ? <div>
            <Alert compact>{historyError}</Alert>
            <Button variant="secondary" type="button" onClick={() => setHistoryPage(page => ({ ...page, revision: page.revision + 1 }))}>{tx("重试")}</Button>
          </div> : history ? <>
            {history.entries.length ? <DataTableFrame label={tx("汇率历史表")}><table className="settlement-history-table">
              <thead><tr><th>{tx("汇率")}</th><th>{tx("保存时间")}</th><th>{tx("操作人")}</th></tr></thead>
              <tbody>{history.entries.map(entry => <tr key={entry.id}>
                <td data-label={tx("汇率")}>1 USD = {entry.usd_to_cny} CNY</td>
                <td data-label={tx("保存时间")}><time dateTime={entry.created_at}>{new Intl.DateTimeFormat(languageLocale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }).format(new Date(entry.created_at))}</time></td>
                <td data-label={tx("操作人")}>{entry.actor_name || entry.actor_user_id}</td>
              </tr>)}</tbody>
            </table></DataTableFrame> : <p>{tx("暂无汇率保存记录")}</p>}
            {history.total > 50 || history.offset > 0 ? <Pagination alwaysVisible navigation="steps" label={tx("汇率历史分页")}
              summaryTemplate={tx("第 {page} 页，共 {total} 条")} totalItems={history.total}
              pagination={{
                page: Math.floor(history.offset / history.limit) + 1,
                pageSize: history.limit,
                pageCount: Math.max(1, Math.ceil(history.total / history.limit)),
                startIndex: history.offset,
                endIndex: Math.min(history.offset + history.entries.length, history.total),
                setPage: (page) => setHistoryPage(current => ({ ...current, offset: (page - 1) * history.limit })),
              }} /> : null}
          </> : null}
        </SummaryPanel>
        <SummaryPanel heading={tx("汇率生效规则")} aria-label={tx("汇率生效规则")}>
          <div className="settlement-rules-body">
            <div className="system-settings-note settlement-rules-note" role="note"><Info size={18} aria-hidden="true" /><span>{tx("新汇率仅用于后续调用预扣；进行中的预扣请求继续使用原汇率快照。")}</span></div>
            <p className="muted settlement-rules-footnote">{ui("保存汇率不会重算历史账单，也不会直接改变团队余额。")}</p>
          </div>
        </SummaryPanel>
      </WorkspacePanel>
    </Workspace>
  );
}

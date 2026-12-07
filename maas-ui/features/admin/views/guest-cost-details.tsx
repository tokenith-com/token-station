import { Alert, RefreshButton, FilterBar, Select } from "@/components/ui";
import { Activity, Coins, Receipt, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import type { ApiContext, AppData, UsageBreakdownRow } from "../core/types";
import type { UsageRange } from "../core/usage-report-types";
import { apiKeyAuditLabel } from "../domain/entities";
import { compactNumber, formatNumber } from "../domain/formatting";
import { languageLocale, tx } from "../i18n/runtime";
import { usePaymentHistory, type PaymentOrder } from "../resources/payment-history";
import { PaymentHistoryTable } from "../shared/payment-history-table";
import { formatRechargeFen, formatWalletMicros, walletRequest, type Wallet as WalletData } from "../resources/wallet";
import { SimpleTable } from "../shared/ui";
import { useUsageReport } from "./use-usage-report";

type WalletUsage = {
  request_id: string;
  model: string;
  status: string;
  charged_micros: number;
  created_at?: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
};
type HistoryTab = "orders" | "usage";
const historyTabs = [{ key: "orders", label: "充值记录" }, { key: "usage", label: "消费流水" }] as const;

const ranges: UsageRange[] = ["today", "7d", "30d", "all"];

function rangeLabel(range: UsageRange) {
  return { today: tx("今日"), "7d": tx("7 天"), "30d": tx("30 天"), all: tx("全部") }[range];
}

function usageMoney(value: number) {
  return new Intl.NumberFormat(languageLocale(), { style: "currency", currency: "USD", currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value);
}

function formatPercent(value: number) {
  return new Intl.NumberFormat(languageLocale(), { style: "percent", maximumFractionDigits: 1 }).format(value);
}

function formatDate(value: number | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(languageLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value * 1000));
}

export function GuestCostDetailsView({ api, data }: { api: ApiContext; data: AppData }) {
  const [range, setRange] = useState<UsageRange>("today");
  const { report, error, refreshing, refresh } = useUsageReport(api, range);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [walletError, setWalletError] = useState("");
  const [historyTab, setHistoryTab] = useState<HistoryTab>("orders");
  const orderHistory = usePaymentHistory<PaymentOrder>(api, "/api/admin/recharge/orders", historyTab === "orders");
  const usageHistory = usePaymentHistory<WalletUsage>(api, "/api/admin/wallet/usage", historyTab === "usage");
  const refreshUsage = usageHistory.refresh;
  const { rows: orders, error: ordersError, refresh: loadOrders } = orderHistory;

  const loadWallet = useCallback(async () => {
    setWalletError("");
    try {
      const next = await walletRequest<WalletData>(api, "/api/admin/wallet");
      setWallet(next);
      window.dispatchEvent(new Event("tokenstation-wallet-updated"));
    } catch (reason) {
      setWalletError(reason instanceof Error ? reason.message : tx("余额加载失败"));
    }
  }, [api]);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  const refreshAll = useCallback(() => {
    refresh();
    void loadWallet();
    if (historyTab === "orders") loadOrders();
    else refreshUsage();
  }, [historyTab, loadOrders, loadWallet, refresh, refreshUsage]);

  const summary = report?.summary;
  return (
    <section className="cost-details" aria-label={tx("费用明细")}>
      <header className="cost-header">
        <FilterBar>
          <Select aria-label={tx("费用时间范围")} value={range} onChange={event => setRange(event.target.value as UsageRange)}>
            {ranges.map(value => <option key={value} value={value}>{rangeLabel(value)}</option>)}
          </Select>
          <RefreshButton onClick={refreshAll} refreshing={refreshing} />
        </FilterBar>
      </header>

      {error ? <Alert>{tx("费用明细加载失败")}</Alert> : null}
      {walletError ? <Alert>{walletError}</Alert> : null}

      <div className="cost-kpis">
        <Kpi tone="balance" icon={<Wallet size={18} />} label={tx("账户余额")} value={wallet ? formatWalletMicros(wallet.available_micros) : "—"} />
        <Kpi tone="purple" icon={<Receipt size={18} />} label={tx("估算成本")} value={summary ? usageMoney(summary.estimated_cost_usd) : "—"} />
        <Kpi tone="blue" icon={<Activity size={18} />} label={tx("请求数")} value={summary ? formatNumber(summary.request_count) : "—"} />
        <Kpi tone="green" icon={<Coins size={18} />} label={tx("总 Token")} value={summary ? compactNumber(summary.total_tokens) : "—"} />
      </div>

      <div className="cost-details-grid">
        <CostTable title={tx("模型成本")} label={tx("模型")} rows={report?.breakdown.models ?? []} paginationKey="cost-models" name={row => row.id} />
        <CostTable title={tx("API Key 成本")} label="API Key" rows={report?.breakdown.api_keys ?? []} paginationKey="cost-api-keys" name={row => apiKeyAuditLabel(data, row.id)} />
      </div>

      <section className="cost-panel cost-history">
        <FilterBar>
          <Select aria-label={tx("费用明细")} value={historyTab} onChange={event => setHistoryTab(event.target.value as HistoryTab)}>
            {historyTabs.map(tab => <option key={tab.key} value={tab.key}>{tx(tab.label)}</option>)}
          </Select>
        </FilterBar>
        <div className="cost-panel-body" hidden={historyTab !== "orders"}>
          {ordersError ? <Alert>{ordersError}</Alert> : null}
          <PaymentHistoryTable label={tx("充值记录")} columns={[tx("充值时间"), tx("支付方式"), tx("金额"), tx("状态")]} pagination={orderHistory.pagination} total={orderHistory.total} loading={orderHistory.loading} rows={orders.map(order => [
            formatDate(order.created_at),
            tx(order.channel === "alipay" ? "支付宝" : "微信支付"),
            <span key="amount" className="cost-money">{formatRechargeFen(order.amount_fen ?? 0)}</span>,
            <span key="status" className="payment-history-status" data-status={order.status}>{order.status === "succeeded" ? tx("已支付") : tx(order.status === "closed" ? "订单已关闭" : order.status === "refunded" ? "已退款" : order.status === "refund_pending" ? "退款处理中" : "待支付")}</span>,
          ])} />
        </div>
        <div className="cost-panel-body cost-history-usage" hidden={historyTab !== "usage"}>
          {usageHistory.error ? <Alert>{usageHistory.error}</Alert> : null}
          <PaymentHistoryTable label={tx("消费流水")} columns={[tx("时间"), tx("模型"), tx("输入"), tx("输出"), tx("合计 Token"), tx("扣费"), tx("状态"), tx("请求 ID")]}
            pagination={usageHistory.pagination} total={usageHistory.total} loading={usageHistory.loading}
            rows={usageHistory.rows.map(entry => [
              formatDate(entry.created_at),
              entry.model,
              formatNumber(entry.input_tokens ?? 0),
              formatNumber(entry.output_tokens ?? 0),
              formatNumber(entry.total_tokens ?? 0),
              entry.status === "settled" ? <strong key="amount">{formatWalletMicros(entry.charged_micros)}</strong> : "—",
              <span key="status" className="payment-history-status" data-status={entry.status}>{tx(walletUsageStatusLabel(entry.status))}</span>,
              <code key="request" className="cost-request-id" title={entry.request_id}>{entry.request_id}</code>,
            ])} />
        </div>
      </section>
    </section>
  );
}

function walletUsageStatusLabel(status: string) {
  return { settled: "已结算", released: "未扣费", pending: "待结算", pending_review: "待核对" }[status] ?? "处理中";
}

function Kpi({ tone, icon, label, value }: { tone: string; icon: ReactNode; label: string; value: string }) {
  return (
    <div className={`cost-kpi is-${tone}`}>
      <span className="cost-kpi-icon" aria-hidden="true">{icon}</span>
      <div className="cost-kpi-body">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

function CostPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="cost-panel">
      <h2>{title}</h2>
      <div className="cost-panel-body">{children}</div>
    </section>
  );
}

function CostTable({ title, label, rows, name, paginationKey }: {
  title: string; label: string; rows: UsageBreakdownRow[]; name: (row: UsageBreakdownRow) => string; paginationKey: string;
}) {
  const total = rows.reduce((sum, row) => sum + row.estimated_cost_usd, 0);
  const sorted = [...rows].sort((a, b) => b.estimated_cost_usd - a.estimated_cost_usd);
  return (
    <CostPanel title={title}>
      <SimpleTable columns={[label, "请求", "Token", "成本", "占比"]} paginationKey={paginationKey} rows={sorted.map(row => {
        const share = total > 0 ? row.estimated_cost_usd / total : 0;
        return [
          <span key="name" className="cost-name">{name(row)}</span>,
          formatNumber(row.request_count),
          compactNumber(row.total_tokens),
          <span key="cost" className="cost-money">{usageMoney(row.estimated_cost_usd)}</span>,
          <span key="share" className="cost-share">
            <span className="cost-share-track"><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
            <small>{formatPercent(share)}</small>
          </span>,
        ];
      })} />
    </CostPanel>
  );
}

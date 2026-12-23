import { Alert, Button } from "@/components/ui";
import { Wallet } from "lucide-react";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { languageLocale, tx } from "../i18n/runtime";
import { useTeamWallet } from "../resources/team-wallet";
import { walletMoney } from "./wallet-contract";

export function TeamWalletSummary({ teamID }: { teamID: string }) {
  const ui = useCustomerTerminology();
  const { data, error, retry, balanceMicros, availableOnly } = useTeamWallet();
  const wallet = data?.wallet;
  const locale = languageLocale();
  return <section className="team-wallet-summary" aria-label={ui("团队钱包")}>
    <div className="team-wallet-heading"><span className="team-wallet-icon"><Wallet size={20} aria-hidden="true" /></span><strong>{ui("团队钱包")}</strong></div>
    {!teamID ? <span>{ui("未关联团队，无法读取钱包")}</span> : error ? (
      <Alert actions={<Button variant="secondary" type="button" onClick={retry}>{tx("重试")}</Button>}>{ui("团队钱包加载失败")} · {error}</Alert>
    ) : !wallet ? <span role="status">{ui("正在加载团队钱包…")}</span> : <>
      <span className="team-wallet-balance">
        {availableOnly ? tx("可用余额（USD）") : tx("账面余额（USD）")}
        <strong>{walletMoney(balanceMicros, locale)}</strong>
      </span>
      {!availableOnly && <dl className="team-wallet-breakdown">
        <div><dt>{tx("预留金额（USD）")}</dt><dd>{walletMoney(wallet.reserved_micros, locale)}</dd></div>
        <div><dt>{tx("可用余额（USD）")}</dt><dd>{walletMoney(wallet.balance_micros, locale)}</dd></div>
      </dl>}
      <span className={`team-wallet-status ${data.paid_calls_enabled ? "is-enabled" : "is-unavailable"}`}>
        <i aria-hidden="true" />{data.paid_calls_enabled ? tx("付费调用可用")
          : wallet.balance_micros > 0 ? tx("结算配置未完成，请联系管理员")
          : availableOnly ? tx("暂无可用余额")
          : wallet.reserved_micros ? tx("余额已全部预留") : tx("余额不足，请充值后继续")}
      </span>
    </>}
  </section>;
}

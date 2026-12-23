import { UnstyledButton } from "@/components/ui";
import { Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { type ApiContext, type ViewKey } from "../core/types";
import { tx } from "../i18n/runtime";
import { adminFetch } from "../resources/payloads";
import { useTeamWallet } from "../resources/team-wallet";
import { formatWalletMicros } from "../resources/wallet";

function usePersonalBalance(api: ApiContext, activeView: ViewKey, enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [balance, setBalance] = useState<{ api: ApiContext; micros: number }>();
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener("tokenstation-wallet-updated", refresh);
    return () => window.removeEventListener("tokenstation-wallet-updated", refresh);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !api.adminToken) return;
    const controller = new AbortController();
    adminFetch(api, "/api/admin/wallet", { signal: controller.signal })
      .then(async resp => {
        if (!resp.ok) return;
        const { available_micros: micros } = await resp.json();
        if (!controller.signal.aborted && Number.isSafeInteger(micros)) setBalance({ api, micros });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, activeView, enabled, revision]);
  return balance?.api === api ? balance.micros : undefined;
}

export function BalanceCard({ api, activeView, teamID, onSelectView }: { api: ApiContext; activeView: ViewKey; teamID?: string; onSelectView: (view: ViewKey) => void }) {
  const team = teamID !== undefined;
  const { balanceMicros, availableOnly } = useTeamWallet();
  const personal = usePersonalBalance(api, activeView, !team);
  const micros = team ? balanceMicros : personal;
  const label = !team ? tx("账户余额") : availableOnly ? tx("团队可用余额") : tx("团队余额");
  return (
    <UnstyledButton className="console-topbar-balance" onClick={() => onSelectView(team ? "usage" : "balance-recharge")} title={team ? tx("资金流水") : tx("余额充值")} type="button">
      <Wallet size={15} />
      <span>{label}</span>
      <strong>{micros === undefined ? "--" : formatWalletMicros(micros)}</strong>
    </UnstyledButton>
  );
}

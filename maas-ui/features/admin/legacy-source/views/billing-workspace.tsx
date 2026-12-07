import { Tab as TabButton, Workspace, WorkspacePanel, WorkspaceTabs } from "@/components/ui";
import { useState, type ReactNode } from "react";
import type { ApiContext } from "../core/types";
import { tx } from "../i18n/runtime";
import { BillingStatements } from "./billing-statements";
import { RechargeSettings } from "../../views/recharge-settings";
import { WalletOperations } from "../../views/wallet-operations";

type Tab = "statements" | "wallet" | "recharge" | "management";

export function BillingWorkspace({ api, role, children }: { api: ApiContext; role: string; children: ReactNode }) {
  const [active, setActive] = useState<Tab>("statements");
  const [visited, setVisited] = useState<Tab[]>(["statements"]);
  if (role !== "admin") return children;
  const tabs: { id: Tab; label: string }[] = [
    { id: "statements", label: tx("费用对账单") },
    { id: "wallet", label: tx("支付与钱包对账") },
    { id: "recharge", label: tx("充值设置") },
    { id: "management", label: tx("计费管理") },
  ];
  function select(id: Tab) {
    setActive(id);
    setVisited(current => current.includes(id) ? current : [...current, id]);
  }
  return <Workspace className="billing-workspace">
    <WorkspaceTabs aria-label={tx("成本账单")}>
      {tabs.map(tab => <TabButton key={tab.id} id={`billing-tab-${tab.id}`} aria-selected={active === tab.id}
        aria-controls={`billing-panel-${tab.id}`} onClick={() => select(tab.id)}>{tab.label}</TabButton>)}
    </WorkspaceTabs>
    {tabs.map(tab => <WorkspacePanel className="billing-workspace-panel" key={tab.id} id={`billing-panel-${tab.id}`} role="tabpanel" aria-labelledby={`billing-tab-${tab.id}`} hidden={active !== tab.id}>
      {visited.includes(tab.id) && (tab.id === "statements" ? <BillingStatements api={api} /> : tab.id === "wallet" ? <WalletOperations api={api} /> : tab.id === "recharge" ? <RechargeSettings api={api} /> : children)}
    </WorkspacePanel>)}
  </Workspace>;
}

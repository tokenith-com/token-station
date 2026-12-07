import { useCustomerTerminology } from "../i18n/customer-copy";
import { tx } from "../i18n/runtime";

export function UnavailableAccountService({ service }: { service: "recharge" | "invoices" }) {
  const ui = useCustomerTerminology();
  const title = service === "recharge" ? "余额充值" : "发票开具";
  return (
    <section className="guest-cost-view" aria-label={ui(title)}>
      <div className="compact-empty">{tx("服务暂未开放，请联系管理员")}</div>
    </section>
  );
}

export { RechargeView } from "./recharge";

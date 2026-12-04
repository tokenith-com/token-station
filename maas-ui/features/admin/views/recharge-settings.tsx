import { RequiredMark, Alert, FormSection, ActionBar, Button, DataTable, EmptyState, Input } from "@/components/ui";
import { useEffect, useId, useState } from "react";
import type { ApiContext } from "../core/types";
import { formatTranslationTemplate, tx } from "../i18n/runtime";
import { PaymentsDisabledError, walletRequest } from "../resources/wallet";
import { DataSection } from "../shared/ui";

type Plan = { id: string; name: string; amount_fen: number; disabled: boolean };
type Settings = { plans: Plan[]; custom_enabled: boolean; min_fen: number; max_fen: number };

export function RechargeSettings({ api }: { api: ApiContext }) {
  const formId = useId();
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [disabled, setDisabled] = useState(false);
  const [saved, setSaved] = useState(false);
  const { baseURL, adminToken } = api;
  useEffect(() => {
    const controller = new AbortController();
    void walletRequest<Settings>({ baseURL, adminToken }, "/api/admin/recharge/settings", { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { setSettings(value); setDisabled(false); setError(""); }
    }).catch(err => {
      if (!controller.signal.aborted) handleError(err);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [baseURL, adminToken]);
  function handleError(error: unknown) {
    setDisabled(error instanceof PaymentsDisabledError);
    setError(error instanceof PaymentsDisabledError ? "" : error instanceof Error ? error.message : tx("请求失败"));
  }
  async function request(save: boolean) {
    setBusy(true); setError(""); setSaved(false);
    try {
      const value = await walletRequest<Settings>(api, "/api/admin/recharge/settings", save ? { method: "PUT", body: JSON.stringify(settings) } : undefined);
      setSettings(value); setSaved(save);
    } catch (err) { handleError(err); }
    finally { setBusy(false); }
  }
  function updatePlan(index: number, patch: Partial<Plan>) {
    setSaved(false);
    setSettings(value => value && ({ ...value, plans: value.plans.map((plan, i) => i === index ? { ...plan, ...patch } : plan) }));
  }
  const actions = !disabled && settings ? (
    <ActionBar><Button variant="primary" form={formId} type="submit" disabled={busy}>{tx("保存充值设置")}</Button></ActionBar>
  ) : undefined;
  return <div className="billing-recharge" role="region" aria-label={tx("充值设置")}>
    <DataSection list>
      {disabled ? <Alert variant="info" title={tx("支付与充值未启用")}>
        <p>{tx("请联系平台管理员配置支付服务。")}</p>
        <p>{formatTranslationTemplate(tx("将 {variable} 设为有效的支付配置文件路径，然后重启服务。"), { variable: "TOKENHUB_PAYMENT_CONFIG_FILE" })}</p>
      </Alert> : <>
      {actions}
      {error && <Alert>{error}</Alert>}
      {saved && <Alert variant="success">{tx("充值设置已保存")}</Alert>}
      {!settings ? <div role="status"><EmptyState compact title={busy ? tx("加载中") : tx("加载失败")}
        action={busy ? undefined : <Button variant="secondary" onClick={() => void request(false)}>{tx("重试")}</Button>} /></div> :
        <form id={formId} onChange={() => setSaved(false)} onSubmit={event => { event.preventDefault(); void request(true); }}>
          <FormSection disabled={busy} className="billing-fields" heading={tx("基础充值规则")}>
            <label className="billing-switch"><input type="checkbox" checked={settings.custom_enabled} onChange={event => setSettings({ ...settings, custom_enabled: event.target.checked })} /><span aria-hidden="true" />{tx("允许自定义充值金额")}</label>
            <div className="billing-limit-fields">
              <label className="field"><span>{tx("最低金额（元）")}<RequiredMark /></span><Input size="md" required type="number" min="0.01" max="1000000" step="0.01" value={settings.min_fen / 100} onChange={event => setSettings({ ...settings, min_fen: Math.round(Number(event.target.value) * 100) })} /></label>
              <label className="field"><span>{tx("最高金额（元）")}<RequiredMark /></span><Input size="md" required type="number" min={settings.min_fen / 100} max="1000000" step="0.01" value={settings.max_fen / 100} onChange={event => setSettings({ ...settings, max_fen: Math.round(Number(event.target.value) * 100) })} /></label>
            </div>
          </FormSection>
          <FormSection disabled={busy} className="billing-fields billing-plans" aria-labelledby="recharge-plans-heading">
            <div className="billing-panel-heading">
              <h3 id="recharge-plans-heading">{tx("充值档位配置")}</h3>
              <ActionBar>
                <Button variant="secondary" type="button" disabled={settings.plans.length >= 100} onClick={() => {
                  const plan = { id: crypto.randomUUID(), name: "", amount_fen: 100, disabled: false };
                  setSaved(false);
                  setSettings({ ...settings, plans: [...settings.plans, plan] });
                }}>{tx("新增充值档位")}</Button>
              </ActionBar>
            </div>
            <DataTable label={tx("充值档位")} rows={settings.plans.map((plan, index) => ({ ...plan, index }))} rowKey={plan => plan.id}
              empty={tx("暂无充值档位")} columns={[
                {
                  key: "name", header: tx("档位名称"),
                  cell: plan => <Input size="md" aria-label={tx("档位名称")} required maxLength={40} value={plan.name}
                    onChange={event => updatePlan(plan.index, { name: event.target.value })} />,
                },
                {
                  key: "amount", header: tx("金额（元）"),
                  cell: plan => <Input size="md" aria-label={tx("金额（元）")} required type="number" min="0.01" max="1000000" step="0.01"
                    value={plan.amount_fen / 100} onChange={event => updatePlan(plan.index, { amount_fen: Math.round(Number(event.target.value) * 100) })} />,
                },
                {
                  key: "enabled", header: tx("启用"),
                  cell: plan => <label className="billing-switch">
                    <input aria-label={tx("启用")} type="checkbox" checked={!plan.disabled} onChange={event => updatePlan(plan.index, { disabled: !event.target.checked })} />
                    <span aria-hidden="true" />
                  </label>,
                },
                {
                  key: "actions", header: tx("操作"),
                  cell: plan => <Button variant="ghost" size="sm" className="text-button danger" type="button" onClick={() => {
                    setSaved(false);
                    setSettings({ ...settings, plans: settings.plans.filter((_, index) => index !== plan.index) });
                  }}>{tx("删除")}</Button>,
                },
              ]} />
          </FormSection>
        </form>}
      </>}
    </DataSection>
  </div>;
}

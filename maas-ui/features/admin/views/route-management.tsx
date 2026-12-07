import { Alert, DataList, Button, Select, UnstyledButton, ModalFrame, RowActionButton } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { Plus, Settings2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AppData, Model } from "../core/types";
import { modelRoutesFor, routeProjectScopeSummary } from "../domain/entities";
import { modelRuntimeState } from "../domain/model-directory";
import { routeSummarySources, routeSummaryStrategy } from "../domain/route-summary";
import { countRatioWithUnit, formatLocaleNumber, formatTranslationTemplate, tx } from "../i18n/runtime";
import { usePagination } from "../shared/pagination";
import { ConfirmDialog, StatusPill } from "../shared/ui";

export function RouteSummaryTable({ models, empty, filters, data, loading, onConfigure }: {
  models: Model[];
  empty?: ReactNode;
  filters?: ReactNode;
  data: AppData;
  loading: boolean;
  onConfigure: (model: Model) => void;
}) {
  const ui = useCustomerTerminology();
  const pagination = usePagination(models.length, JSON.stringify(models.map(model => model.name)));
  const rows = models.slice(pagination.startIndex, pagination.endIndex).map(model => {
    const routes = modelRoutesFor(model, data);
    return { model, routes, active: routes.filter(route => route.status === "active").length };
  });
  return <DataList
    label={tx("路由策略")}
    filters={filters}
    layoutClassName="route-management"
    pagination={{ pagination, totalItems: models.length, alwaysVisible: true }}
    rows={rows}
    rowKey={({ model }) => model.name}
    empty={empty}
    columns={[
      { key: "model", header: tx("对外模型"), cell: ({ model }) => <div className="stacked-cell"><strong>{model.name}</strong><small>{model.modality || "chat"}</small></div> },
      { key: "strategy", header: tx("路由方式"), cell: ({ routes }) => routeSummaryStrategy(routes) },
      { key: "sources", header: tx("模型来源"), cell: ({ routes, active }) => {
        const sources = routeSummarySources(routes, data);
        const restricted = routes.filter(route => route.project_scope === "include" || route.project_scope === "exclude");
        return <div className="stacked-cell">
          <span title={sources.join(", ")}>{sources.slice(0, 2).join(", ") || "—"}{sources.length > 2 ? ` +${formatLocaleNumber(sources.length - 2)}` : ""}</span>
          {routes.length > 0 && <small>{countRatioWithUnit(active, routes.length, "条启用线路", "active route", "件の有効ルート")}</small>}
          {restricted.length > 0 && <small title={restricted.map(route => routeProjectScopeSummary(route, data, ui)).join("; ")}>{ui("含项目范围限制")}</small>}
        </div>;
      } },
      { key: "status", header: tx("状态"), cell: ({ model, routes, active }) => {
        const runtime = modelRuntimeState(model, data);
        const enabled = active > 0 && model.status === "active";
        return <div className="stacked-cell">
          <StatusPill status={enabled ? "active" : "disabled"} label={!routes.length ? tx("未配置") : enabled ? tx("已启用") : tx("已停用")} />
          {enabled && (runtime === "unavailable" || runtime === "degraded") && <small className="route-summary-warning">{tx(runtime === "degraded" ? "部分线路异常" : "线路需检查")}</small>}
        </div>;
      } },
    ]}
    rowActions={({ model }) => <RowActionButton aria-label={formatTranslationTemplate(tx("配置路由：{model}"), { model: model.name })}
      disabled={loading} onClick={() => onConfigure(model)}><Settings2 size={14} aria-hidden="true" />{tx("配置")}</RowActionButton>}
  />;
}

export function RouteConfigurationDialog({ model, models, loading, error, onClose, onSelect, onCreate, children }: {
  model: Model;
  models: Model[];
  loading: boolean;
  error?: string;
  onClose: () => void;
  onSelect: (model: Model) => void;
  onCreate: () => void;
  children: (controls: { onDirtyChange: (dirty: boolean) => void; guard: (action: () => void) => void; revision: number }) => ReactNode;
}) {
  const [dirty, setDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<(() => void) | null>(null);
  function guard(action: () => void) {
    if (loading) return;
    if (dirty) setPending(() => action);
    else action();
  }
  return (
    <>
      <div className="modal-backdrop route-configuration-backdrop" role="presentation">
        <ModalFrame onDismiss={() => guard(onClose)} className="route-configuration-dialog modal-frame" aria-label={tx("配置模型路由")}>
          <header className="route-configuration-header modal-fixed">
            <div><span>{tx("配置模型路由")}</span><h2>{model.name}</h2></div>
            <UnstyledButton className="icon-button" aria-label={tx("关闭")} disabled={loading} onClick={() => guard(onClose)} type="button"><X size={20} /></UnstyledButton>
          </header>
          <div className="route-configuration-toolbar modal-fixed">
            <label><span>{tx("对外模型")}</span><Select aria-label={tx("切换路由模型")} value={model.name} disabled={loading} onChange={(event) => { const next = models.find((item) => item.name === event.target.value); if (next) guard(() => onSelect(next)); }}>{models.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</Select></label>
            <Button variant="secondary" disabled={loading} onClick={() => guard(onCreate)} type="button"><Plus size={15} />{tx("添加线路")}</Button>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <div className="route-configuration-body modal-scroll-body">{children({ onDirtyChange: setDirty, guard, revision })}</div>
        </ModalFrame>
      </div>
      {pending ? <ConfirmDialog title="放弃路由更改？" message="尚未应用的路由更改将丢失。" confirmLabel="放弃更改" loading={false} onCancel={() => setPending(null)} onConfirm={() => { const action = pending; setPending(null); setDirty(false); setRevision((value) => value + 1); action(); }} /> : null}
    </>
  );
}

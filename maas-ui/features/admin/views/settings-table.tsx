import { EmptyState, Alert, DataTableFrame, EmptyTableRow, Button, FormSection, Select, Workspace, ModalFrame } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { X, Gauge, Inbox, Search } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { type AdminResource, type AdminUser, type ApiContext, type APIKey, type AppData, type ModalState, type Model, type ModelRoute, type ResourceAction, type ResourceConfig, type ViewKey } from "../core/types";
import { readPath, rowID } from "../domain/entities";
import { formatNumber } from "../domain/formatting";
import { countWithLabel, displayText, translatedCell, tx } from "../i18n/runtime";
import { defaultFormValues, testProviderEgress } from "../resources/payloads";
import { apiKeyStatusAction, APIKeyDownloadMenu, APIKeyStatusSwitch } from "../resources/project-key-config";
import { groupGatewaySettingFields, systemSettingConfig } from "../resources/settings-config";
import { useModalFocus } from "../shared/modal-focus";
import { ConfirmDialog, FieldInput, StatusPill } from "../shared/ui";
import { identityProviderInitialFormValues, identityProviderTemplatesFromData } from "../shared/auth";
import { IdentityProviderEditModal } from "./modals";
import { ModelCreateModal } from "./model-create-modal";
import { AdminUIRouteDetailPanels } from "./admin-ui-route-detail-panels";
import { SystemSettingsPanel } from "./system-settings-panel";

export function SettingsView({
  data,
  onRestoreModelCatalog,
  catalogSyncing,
  catalogSyncedAt,
  onEdit,
}: {
  data: AppData;
  onRestoreModelCatalog: () => void;
  catalogSyncing?: boolean;
  catalogSyncedAt?: Date;
  onEdit: (config: ResourceConfig<AdminResource>, item: AdminResource) => void;
}) {
  const config = systemSettingConfig();
  return (
    <Workspace className="settings-view">
      <SystemSettingsPanel
        config={config}
        data={data}
        items={config.list(data)}
        catalogSyncing={catalogSyncing}
        catalogSyncedAt={catalogSyncedAt}
        onRestoreModelCatalog={onRestoreModelCatalog}
        onEdit={item => onEdit(config, item)}
      />
    </Workspace>
  );
}

export function APIKeyFlowHint({ data }: { data: AppData }) {
  const ui = useCustomerTerminology();
  return (
    <div className="workflow-hint">
      <div>
        <strong>{tx("Key 归属逻辑")}</strong>
        <span>{ui("内部应用配置项目下发放的 Key；额度、模型白名单、用量和成本都会归属到该项目。")}</span>
      </div>
      <div className="workflow-hint-stats">
        <span>{countWithLabel(data.projects.length, "个项目")}</span>
        <span>{countWithLabel(data.keys.length, "个 Key")}</span>
      </div>
    </div>
  );
}

export function RouteStrategyHint({ data }: { data: AppData }) {
  const activeRoutes = data.routes.filter((route) => route.status === "active").length;
  return (
    <div className="workflow-hint">
      <div>
        <strong>{tx("对外模型 → Provider 上游模型")}</strong>
        <span>{tx("添加线路时只能选择 Provider 已引入的模型。渠道成本来自 Provider 模型，对外统一价格来自模型目录；这里仅决定映射和流量策略。")}</span>
      </div>
      <div className="workflow-hint-stats">
        <span>{countWithLabel(activeRoutes, "条启用线路")}</span>
        <span>{countWithLabel(data.providerModels.length, "个可选上游模型")}</span>
      </div>
    </div>
  );
}

export function EntityTable<T>({
  config,
  data,
  apiBaseURL,
  items,
  footer,
  empty,
  loading = false,
  query = "",
  onEdit,
  onDelete,
  onAction,
  onRowClick,
  rowOpenLabel,
  selectedRowID,
  currentUser = null,
}: {
  config: ResourceConfig<T>;
  data: AppData;
  apiBaseURL?: string;
  items: T[];
  footer?: React.ReactNode;
  empty?: React.ReactNode;
  loading?: boolean;
  query?: string;
  onEdit: (item: T) => void;
  onDelete: (item: T) => void;
  onAction: (action: ResourceAction<T>, item: T) => void;
  onRowClick?: (item: T) => void;
  rowOpenLabel?: string;
  selectedRowID?: string;
  currentUser?: AdminUser | null;
}) {
  const ui = useCustomerTerminology();
  if (loading && items.length === 0) {
    return <TableSkeleton columns={Math.max(3, config.columns.length + 1)} rows={5} />;
  }
  return (
    <DataTableFrame label={ui(config.title)} footer={footer}>
      <table>
        <thead>
          <tr>
            {config.columns.map((column) => (
              <th data-column={column.key} key={column.key}>{ui(column.label)}</th>
            ))}
            <th data-column="actions">{tx("操作")}</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && <EmptyTableRow columns={config.columns.length + 1}>{empty ?? <ResourceEmptyState config={config} query={query} />}</EmptyTableRow>}
          {items.map((item) => {
            const canUpdate = config.canUpdate?.(item, currentUser, data) ?? true;
            return (
              <tr
                className={`${onRowClick ? "clickable-row" : ""} ${selectedRowID === rowID(item) ? "selected-row" : ""}`}
                key={rowID(item)}
                onClick={onRowClick ? () => onRowClick(item) : undefined}
              >
                {config.columns.map((column) => (
                  <td data-column={column.key} key={column.key}>
                    {config.view === "api-keys" && column.key === "status" ? (
                      canUpdate ? (
                        <APIKeyStatusSwitch
                          item={item as APIKey}
                          onToggle={(nextStatus) => onAction(apiKeyStatusAction(nextStatus) as unknown as ResourceAction<T>, item)}
                        />
                      ) : (
                        <StatusPill status={(item as APIKey).status} />
                      )
                    ) : column.render ? (
                      translatedCell(column.render(item, data))
                    ) : (
                      displayCellValue(readPath(item, column.key))
                    )}
                  </td>
                ))}
                <td data-column="actions">
                  <div className="row-actions" onClick={(event) => event.stopPropagation()}>
                    {config.view === "api-keys" && apiBaseURL ? <APIKeyDownloadMenu baseURL={apiBaseURL} data={data} item={item as APIKey} /> : null}
                    {onRowClick && rowOpenLabel ? (
                      <Button variant="ghost" size="sm" className="text-button" onClick={() => onRowClick(item)} type="button">
                        {ui(rowOpenLabel)}
                      </Button>
                    ) : null}
                    {(config.actions ?? [])
                      .filter((action) => action.visible?.(item, currentUser, data) ?? true)
                      .map((action) => action.href ? (
                        <Link className="text-button row-action-link" href={action.href(item)} key={action.label} title={ui(action.title ?? action.label)}>
                          {ui(action.label)}
                        </Link>
                      ) : (
                        <Button variant="ghost" size="sm" className="text-button" disabled={loading} key={action.label} onClick={() => onAction(action, item)} title={ui(action.title ?? action.label)} type="button">
                          {ui(action.label)}
                        </Button>
                      ))}
                    {config.update && canUpdate ? (
                      <Button variant="ghost" size="sm" className="text-button" onClick={() => onEdit(item)} type="button">
                        {tx("编辑")}
                      </Button>
                    ) : null}
                    {config.remove && (config.canRemove?.(item, currentUser, data) ?? true) ? (
                      <Button variant="ghost" size="sm" className="text-button danger" onClick={() => onDelete(item)} type="button" title={tx("删除")}>
                        {tx("删除")}
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </DataTableFrame>
  );
}

export function displayCellValue(value: unknown) {
  if (typeof value === "string") return displayText(value);
  return value as React.ReactNode;
}

export function ResourceEmptyState<T>({
  config,
  query,
}: {
  config: ResourceConfig<T>;
  query: string;
}) {
  const ui = useCustomerTerminology();
  const filtered = Boolean(query.trim());
  const copy = resourceEmptyCopy(config.view, filtered);
  return <EmptyState icon={filtered ? <Search size={18} /> : config.view === "quota-policies" ? <Gauge size={18} /> : <Inbox size={18} />}
    title={ui(copy.title)} description={ui(copy.description)} />;
}

export function resourceEmptyCopy(view: ViewKey, filtered: boolean) {
  if (filtered) {
    return {
      title: "没有匹配结果",
      description: "清空搜索或换一个关键词再试。",
    };
  }
  switch (view) {
    case "providers":
      return {
        title: "还没有 Provider",
        description: "先接入上游服务商，再为模型配置路由。",
      };
    case "routes":
      return {
        title: "还没有模型路由",
        description: "路由决定模型请求会被转发到哪个 Provider。",
      };
    case "quota-policies":
      return { title: tx("还没有额度策略"), description: tx("为项目、团队或用户设置请求、Token、成本和并发上限。") };
    case "projects":
      return {
        title: "还没有项目空间",
        description: "项目是 Key、额度、成员和成本归属的基本单元。",
      };
    case "api-keys":
      return {
        title: "还没有 Key",
        description: "为项目发放 Key 后，业务应用才能调用网关。",
      };
    case "users":
      return {
        title: "还没有用户",
        description: "可以手动创建，也可以从 CSV 批量导入。",
      };
    case "identity-providers":
      return {
        title: "还没有身份源",
        description: "接入企业 OAuth/OIDC 后，用户可以使用 SSO 登录。",
      };
    default:
      return {
        title: "暂无数据",
        description: "当前视图还没有可展示的记录。",
      };
  }
}

export function TableSkeleton({ columns, rows }: { columns: number; rows: number }) {
  return (
    <DataTableFrame aria-busy="true" label={tx("查看数据表")} className="skeleton-table">
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div className="skeleton-row" key={rowIndex} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }).map((__, columnIndex) => (
            <span key={columnIndex} />
          ))}
        </div>
      ))}
    </DataTableFrame>
  );
}

export function resultCountLabel(totalItems: number, query: string) {
  return query.trim() ? `${formatNumber(totalItems)} ${tx("条匹配")}` : `${formatNumber(totalItems)} ${tx("条记录")}`;
}

export function EditModal<T>({
  state,
  data,
  api,
  currentUser,
  loading,
  error = "",
  submitError = error,
  onClose,
  onSave,
}: {
  state: ModalState<T>;
  data: AppData;
  api: ApiContext;
  currentUser?: AdminUser | null;
  loading: boolean;
  error?: string;
  submitError?: string;
  onClose: () => void;
  onSave: (values: Record<string, string>) => void;
}) {
  const ui = useCustomerTerminology();
  const initial = {
    ...(state.item ? state.config.toForm?.(state.item) ?? {} : defaultFormValues(state.config, data, currentUser)),
    ...(state.initialValues ?? {}),
  };
  const [values, setValues] = useState<Record<string, string>>(
    state.config.view === "identity-providers" ? identityProviderInitialFormValues(initial, !state.item, identityProviderTemplatesFromData(data)) : initial,
  );
  const [initialRouteValues] = useState(initial);
  const [confirmClose, setConfirmClose] = useState(false);
  const routeDirty = state.config.view === "routes" && Object.keys({ ...initialRouteValues, ...values }).some((key) => (initialRouteValues[key] ?? "") !== (values[key] ?? ""));
  function close() {
    if (loading) return;
    if (routeDirty) setConfirmClose(true);
    else onClose();
  }
  const focus = useModalFocus<HTMLFormElement>(close);
  const [proxyTestProviderID, setProxyTestProviderID] = useState(data.providers.find((provider) => provider.status === "active")?.id ?? data.providers[0]?.id ?? "");
  const [proxyTestState, setProxyTestState] = useState<{ status: "idle" | "testing" | "success" | "error"; message?: string }>({ status: "idle" });

  async function runProxyTest() {
    if (!proxyTestProviderID) return;
    setProxyTestState({ status: "testing" });
    try {
      const result = await testProviderEgress(api, proxyTestProviderID, values);
      setProxyTestState({ status: "success", message: `${tx("代理连接测试通过")} · ${formatNumber(result.latency_ms ?? 0)} ms` });
    } catch (error) {
      setProxyTestState({ status: "error", message: error instanceof Error ? error.message : tx("代理连接测试失败") });
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(values);
  }

  if (state.config.view === "identity-providers") {
    return (
      <IdentityProviderEditModal
        state={state as unknown as ModalState<AdminResource>}
        data={data}
        currentUser={currentUser}
        values={values}
        setValues={setValues}
        loading={loading}
        onClose={onClose}
        onSave={onSave}
      />
    );
  }

  if (state.config.view === "models" && !state.item) {
    return (
      <ModelCreateModal
        submitError={submitError}
        config={state.config as unknown as ResourceConfig<Model>}
        data={data}
        currentUser={currentUser}
        values={values}
        setValues={setValues}
        loading={loading}
        error={error}
        onClose={onClose}
        onSave={onSave}
      />
    );
  }

  const visibleFields = state.config.fields.filter(field => (!state.item || !field.createOnly) && (field.visible?.(values, data, currentUser) ?? true));
  const localizedSettingValue = (key: string, value: string) => {
    if (state.config.view !== "settings") return value;
    if (key === "name" && value === "Gateway Base Settings") return tx("网关基础设置");
    if (key === "description" && value === "Public model API address, request timeout, and audit retention period.") return tx("模型 API 对外地址、请求超时和审计保留周期");
    return value;
  };
  const renderField = (field: typeof visibleFields[number]) => (
    <FieldInput
      key={field.key}
      field={field.key === "provider_synthetic_dns_enabled" && values[field.key] !== "true" ? { ...field, help: undefined } : field}
      data={data}
      currentUser={currentUser}
      values={values}
      value={localizedSettingValue(field.key, values[field.key] ?? "")}
      editing={Boolean(state.item)}
      onChange={(value) => setValues((prev) => ({
        ...prev,
        [field.key]: value,
        ...(state.config.view === "routes" && field.key === "provider_id" && prev.provider_id !== value ? { provider_model: "" } : {}),
      }))}
    />
  );
  const proxyTest = values.provider_egress_mode === "configured_proxy" ? (
    <div className="settings-proxy-test">
      <label className="field">
        <span>{tx("测试目标 Provider")}</span>
        <Select value={proxyTestProviderID} onChange={(event) => setProxyTestProviderID(event.target.value)}>
          <option value="">{tx("请选择")}</option>
          {data.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </Select>
        <small>{tx("使用当前未保存配置，只验证代理连接、认证、CONNECT 和目标 TLS；不会携带 Provider 凭据或发送模型请求。")}</small>
      </label>
      <Button variant="secondary" disabled={!proxyTestProviderID || proxyTestState.status === "testing"} onClick={() => void runProxyTest()} type="button">
        {tx(proxyTestState.status === "testing" ? "正在测试代理" : "测试代理连接")}
      </Button>
      {proxyTestState.message ? <Alert variant={proxyTestState.status === "error" ? "error" : "success"} compact>{proxyTestState.message}</Alert> : null}
    </div>
  ) : null;

  return (
    <>
    <div className="modal-backdrop" role="presentation">
      <ModalFrame as="form" className="modal" onSubmit={submit} aria-label={ui(state.config.title)} {...focus}>
        <div className="modal-header">
          <div>
            <h2>{ui(state.config.title)}</h2>
          </div>
          <Button variant="ghost" aria-label={tx("关闭")} disabled={loading} onClick={close} type="button" title={tx("关闭")}><X size={16} /></Button>
        </div>
        <div className={state.config.view === "settings" ? "modal-body settings-modal-body" : "modal-body"}>
          {submitError ? <Alert>{submitError}</Alert> : null}
          {state.config.view === "settings" ? (
            groupGatewaySettingFields(visibleFields).map(group => (
              <FormSection key={group.title} heading={tx(group.title)}>
                {group.fields.map(renderField)}
                {group.fields.some(field => field.key === "provider_egress_mode") && proxyTest}
              </FormSection>
            ))
          ) : visibleFields.map(renderField)}
          {state.config.view === "routes" && state.item ? (
            <AdminUIRouteDetailPanels api={api} data={data} route={state.item as unknown as ModelRoute} />
          ) : null}
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={loading} onClick={close} type="button">{tx("取消")}</Button>
          <Button variant="primary" disabled={loading} type="submit">{tx(state.config.view === "routes" && !state.item ? "添加路由" : "保存")}</Button>
        </div>
      </ModalFrame>
    </div>
    {confirmClose ? <ConfirmDialog title="放弃路由更改？" message="尚未应用的路由更改将丢失。" confirmLabel="放弃更改" loading={loading} onCancel={() => setConfirmClose(false)} onConfirm={() => { setConfirmClose(false); onClose(); }} /> : null}
    </>
  );
}
export { PaginationControls, usePagination, type PaginationState } from "../shared/pagination";

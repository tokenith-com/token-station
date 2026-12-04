import { RequiredMark, DataTableFrame, EmptyState, EmptyTableRow, Textarea, Button, Select, Input, StatusBadge, UnstyledButton, ModalFrame, SectionHeading, type DataTableLayout } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { useId, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import ReactSelect, { type MultiValue } from "react-select";
import { type AdminUser, type AppData, type FieldConfig, type Model } from "../core/types";
import { modelCategory, modelCategoryLabel } from "../domain/catalog";
import { modelDisplayName } from "../domain/model-display-name";
import { findProvider, modelRoutesFor } from "../domain/entities";
import { compactNumber, routeStrategyLabel } from "../domain/formatting";
import { enumOptionLabel, enumValueLabel, providerTypeLabel, splitList } from "../domain/labels";
import { providerCatalogEntriesFromPluginCapabilities } from "../domain/provider-plugin-catalog";
import { clearCustomValidity, formatLocaleNumber, formatTranslationTemplate, handleRequiredFieldInvalid, selectedModelsText, selectedOptionsText, translatedCell, tx } from "../i18n/runtime";
import { PaginationControls, usePagination } from "./pagination";
import { useModalFocus } from "./modal-focus";

function HiddenSelectIndicator() {
  return null;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = "删除",
  confirmClassName = "danger-confirm",
  loading,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  confirmClassName?: string;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ui = useCustomerTerminology();
  const focus = useModalFocus(loading ? undefined : onCancel);
  return (
    <div className="modal-backdrop" role="presentation">
      <ModalFrame className="confirm-modal" aria-label={ui(title)} {...focus}>
        <h2 className="modal-fixed">{ui(title)}</h2>
        <div className="modal-scroll-body"><p>{tx(message)}</p></div>
        <div className="modal-actions">
          <Button onClick={onCancel} disabled={loading}>{tx("取消")}</Button>
          <Button variant={confirmClassName === "danger-confirm" ? "danger" : "primary"} onClick={onConfirm} disabled={loading}>{tx(confirmLabel)}</Button>
        </div>
      </ModalFrame>
    </div>
  );
}

export function issuedKeyCloseCountdownLabel(seconds: number) {
  return formatTranslationTemplate(tx("{seconds}s 后可关闭"), {
    seconds: formatLocaleNumber(seconds),
  });
}

export function FieldInput({
  field,
  data,
  currentUser,
  values,
  value,
  editing,
  onChange,
}: {
  field: FieldConfig;
  data: AppData;
  currentUser?: AdminUser | null;
  values?: Record<string, string>;
  value: string;
  editing: boolean;
  onChange: (value: string) => void;
}) {
  const ui = useCustomerTerminology();
  const [filter, setFilter] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [optionPage, setOptionPage] = useState(1);
  const [multiSelectExpanded, setMultiSelectExpanded] = useState(false);
  const multiSelectId = useId();
  const collapsible = field.type === "multi-select" && field.multiSelectCollapsible;
  const optionsOpen = !collapsible || multiSelectExpanded;
  const readOnly = editing && field.readOnlyOnEdit;
  const autoComplete = field.autoComplete ?? "off";
  const inputName = `tokenhub-${field.key}`;
  let options = optionsOpen
    ? field.optionsFromData?.(data, currentUser, values) ?? (field.options ?? []).map((option) => ({ value: option, label: ui(enumOptionLabel(field.key, option)) }))
    : [];
  if (field.type !== "multi-select" && field.type !== "tag-select" && value && !options.some((option) => option.value === value)) {
    options = [...options, { value, label: value }];
  }
  if (field.type === "tag-select") {
    const translatedOptions = options.map((option) => ({ ...option, label: tx(option.label) }));
    const optionsByValue = new Map(translatedOptions.map((option) => [option.value, option]));
    const selected = splitList(value).map((item) => optionsByValue.get(item) ?? { value: item, label: item });
    return (
      <div className="field tag-select-field" data-field-key={field.key}>
        <label htmlFor={inputName}><span>{ui(field.label)}{field.required && <RequiredMark />}</span></label>
        <ReactSelect
          className="tag-select"
          classNamePrefix="tag-select"
          components={{ ClearIndicator: HiddenSelectIndicator, DropdownIndicator: HiddenSelectIndicator, IndicatorSeparator: HiddenSelectIndicator }}
          inputId={inputName}
          instanceId={inputName}
          isDisabled={readOnly}
          isMulti
          isSearchable
          noOptionsMessage={() => tx("没有匹配的选项")}
          onChange={(next: MultiValue<{ value: string; label: string }>) => onChange(next.map((option) => option.value).join(", "))}
          openMenuOnFocus
          options={translatedOptions}
          placeholder={tx(field.placeholder ?? "请选择")}
          required={field.required}
          styles={{ control: (base) => ({ ...base, outline: undefined }) }}
          value={selected}
        />
        {field.help ? <small>{ui(field.help)}</small> : null}
      </div>
    );
  }
  if (field.type === "multi-select" && (!editing || field.multiSelectOnEdit)) {
    const selected = new Set(splitList(value));
    const normalizedFilter = filter.trim().toLowerCase();
    const filteredOptions = normalizedFilter
      ? options.filter((option) => `${option.label} ${option.value}`.toLowerCase().includes(normalizedFilter))
      : options;
    const pageSize = 8;
    const pageCount = Math.max(1, Math.ceil(filteredOptions.length / pageSize));
    const page = Math.min(optionPage, pageCount);
    const startIndex = collapsible ? (page - 1) * pageSize : 0;
    const visibleOptions = filteredOptions.slice(startIndex, collapsible ? startIndex + pageSize : visibleLimit);
    const remainingCount = filteredOptions.length - visibleOptions.length;
    const selectedCount = selected.size;
    const updateSelected = (next: Set<string>) => onChange(Array.from(next).join(", "));
    const label = <span>{ui(field.label)}{field.required && <RequiredMark />}</span>;
    const searchLabel = tx(field.placeholder ?? (field.key === "model_name" ? "搜索模型" : "搜索选项"));
    const selectionText = selectedCount > 0
      ? (field.key === "model_name" ? selectedModelsText(selectedCount) : selectedOptionsText(selectedCount))
      : tx(field.emptySelectionText ?? (field.key === "model_name" ? "请选择至少一个统一模型" : "请选择至少一个选项"));
    const content = optionsOpen ? (
      <>
        <div className="multi-select-tools">
          <Input size="md"
            value={filter}
            onChange={(event) => { setFilter(event.target.value); setOptionPage(1); setVisibleLimit(40); }}
            aria-label={searchLabel}
            placeholder={searchLabel}
            type="search"
          />
          <Button variant="secondary" size="sm"
            className="secondary-button"
            onClick={() => updateSelected(new Set([...selected, ...filteredOptions.map((option) => option.value)]))}
            type="button"
          >
            {tx("全选")}
          </Button>
          <Button variant="secondary" size="sm" className="secondary-button" onClick={() => onChange("")} type="button">
            {tx("清空")}
          </Button>
        </div>
        <div className="multi-select-list">
          {filteredOptions.length === 0 ? (
            <div className="empty">{tx(options.length === 0 && field.emptyOptionsText ? field.emptyOptionsText : (field.key === "model_name" ? "没有匹配的模型" : "没有匹配的选项"))}</div>
          ) : (
            <>
              {visibleOptions.map((option) => (
                <label className="multi-select-option" key={option.value}>
                  <input
                    checked={selected.has(option.value)}
                    onChange={(event) => {
                      const next = new Set(selected);
                      if (event.target.checked) {
                        next.add(option.value);
                      } else {
                        next.delete(option.value);
                      }
                      updateSelected(next);
                    }}
                    type="checkbox"
                  />
                  <span>{tx(option.label)}</span>
                </label>
              ))}
              {!collapsible && remainingCount > 0 ? (
                <UnstyledButton
                  className="multi-select-more"
                  onClick={() => setVisibleLimit((limit) => limit + 40)}
                  type="button"
                >
                  {formatTranslationTemplate(tx("显示更多（剩余 {count} 项）"), { count: formatLocaleNumber(remainingCount) })}
                </UnstyledButton>
              ) : null}
            </>
          )}
        </div>
        {collapsible && pageCount > 1 && <PaginationControls
          alwaysVisible
          label={searchLabel}
          navigation="steps"
          pagination={{ page, pageSize, pageCount, startIndex, endIndex: startIndex + visibleOptions.length, setPage: setOptionPage }}
          totalItems={filteredOptions.length}
        />}
      </>
    ) : null;
    return (
      <div className="field multi-select-field" data-field-key={field.key}>
        {collapsible ? (
          <>
            <Button
              className="multi-select-disclosure"
              aria-expanded={multiSelectExpanded}
              aria-controls={multiSelectId}
              onClick={() => setMultiSelectExpanded((expanded) => !expanded)}
            >
              {label}
              <small>{selectionText}</small>
              <ChevronDown size={15} aria-hidden="true" />
            </Button>
            <div id={multiSelectId} className="multi-select-disclosure-content" hidden={!multiSelectExpanded}>
              {content}
            </div>
          </>
        ) : (
          <>
            {label}
            {content}
            <small>{selectionText}</small>
          </>
        )}
        {field.help ? <small>{ui(field.help)}</small> : null}
      </div>
    );
  }
  if (field.type === "select" || field.type === "multi-select") {
    return (
      <label className="field" data-field-key={field.key}>
        <span>{ui(field.label)}{field.required && <RequiredMark />}</span>
        <Select value={value} onChange={(event) => { clearCustomValidity(event); onChange(event.target.value); }} onInvalid={handleRequiredFieldInvalid} required={field.required} disabled={readOnly}>
          <option value="">{tx("请选择")}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>{tx(option.label)}</option>
          ))}
        </Select>
        {field.help ? <small>{ui(field.help)}</small> : null}
      </label>
    );
  }
  if (field.type === "textarea") {
    return (
      <label className="field" data-field-key={field.key}>
        <span>{ui(field.label)}{field.required && <RequiredMark />}</span>
        <Textarea
          autoComplete={autoComplete}
          data-1p-ignore={autoComplete === "off" || autoComplete === "new-password" ? "true" : undefined}
          data-lpignore={autoComplete === "off" || autoComplete === "new-password" ? "true" : undefined}
          name={inputName}
          value={value}
          onChange={(event) => { clearCustomValidity(event); onChange(event.target.value); }}
          onInvalid={handleRequiredFieldInvalid}
          placeholder={ui(field.placeholder)}
          required={field.required}
          readOnly={readOnly}
        />
        {field.help ? <small>{ui(field.help)}</small> : null}
      </label>
    );
  }
  if (field.type === "boolean") {
    const checked = value === "true";
    return (
      <label className="field" data-field-key={field.key}>
        <span>{ui(field.label)}</span>
        <div className="boolean-toggle" role="radiogroup" aria-label={ui(field.label)}>
          <UnstyledButton
            aria-checked={checked}
            className={checked ? "active" : ""}
            disabled={readOnly}
            onClick={() => onChange("true")}
            role="radio"
            type="button"
          >
            {tx("开启")}
          </UnstyledButton>
          <UnstyledButton
            aria-checked={!checked}
            className={!checked ? "active" : ""}
            disabled={readOnly}
            onClick={() => onChange("false")}
            role="radio"
            type="button"
          >
            {tx("关闭")}
          </UnstyledButton>
        </div>
        {field.help ? <small>{ui(field.help)}</small> : null}
      </label>
    );
  }
  return (
    <label className="field" data-field-key={field.key}>
      <span>{ui(field.label)}{field.required && <RequiredMark />}</span>
      <Input size="md"
        autoComplete={autoComplete}
        data-1p-ignore={autoComplete === "off" || autoComplete === "new-password" ? "true" : undefined}
        data-lpignore={autoComplete === "off" || autoComplete === "new-password" ? "true" : undefined}
        name={inputName}
        value={value}
        type={field.type === "number" ? "number" : field.type === "password" ? "password" : "text"}
        onChange={(event) => { clearCustomValidity(event); onChange(event.target.value); }}
        onInvalid={handleRequiredFieldInvalid}
        placeholder={ui(field.placeholder)}
        required={field.required}
        readOnly={readOnly}
      />
      {field.help ? <small>{ui(field.help)}</small> : null}
    </label>
  );
}

export function DataSection({
  title,
  actions,
  label,
  list,
  children,
}: {
  title?: string;
  actions?: React.ReactNode;
  label?: string;
  list?: boolean;
  children: React.ReactNode;
}) {
  const ui = useCustomerTerminology();
  return (
    <section className={list ? "section section-list" : "section"} aria-label={label ? ui(label) : undefined}>
      {title && <SectionHeading list={list} title={ui(title)} actions={actions} />}
      <div className="section-body">{children}</div>
    </section>
  );
}

export function SimpleTable({
  columns,
  rows,
  paginationKey,
  numericColumns,
  tableLayout,
}: {
  columns: string[];
  rows: React.ReactNode[][];
  paginationKey?: string;
  numericColumns?: readonly number[];
  tableLayout?: DataTableLayout;
}) {
  const ui = useCustomerTerminology();
  if (paginationKey) {
    return <PaginatedSimpleTable columns={columns} rows={rows} paginationKey={paginationKey} numericColumns={numericColumns} tableLayout={tableLayout} />;
  }
  return (
    <DataTableFrame label={tx("查看数据表")}>
      <table data-table-layout={tableLayout}>
        <thead>
          <tr>{columns.map((column, index) => <th key={column} data-numeric={numericColumns?.includes(index) || undefined}>{ui(column)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length === 0 && <EmptyTableRow columns={columns.length}><EmptyState title={tx("暂无数据")} /></EmptyTableRow>}
          {rows.map((row, index) => (
            <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex} data-numeric={numericColumns?.includes(cellIndex) || undefined}>{translatedCell(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </DataTableFrame>
  );
}

export function PaginatedSimpleTable({
  columns,
  rows,
  paginationKey,
  numericColumns,
  tableLayout,
}: {
  columns: string[];
  rows: React.ReactNode[][];
  paginationKey: string;
  numericColumns?: readonly number[];
  tableLayout?: DataTableLayout;
}) {
  const ui = useCustomerTerminology();
  const pagination = usePagination(rows.length, paginationKey);
  const visibleRows = useMemo(
    () => rows.slice(pagination.startIndex, pagination.endIndex),
    [rows, pagination.startIndex, pagination.endIndex],
  );
  return (
    <DataTableFrame label={tx("查看数据表")} footer={<PaginationControls pagination={pagination} totalItems={rows.length} />}>
      <table data-table-layout={tableLayout}>
        <thead>
          <tr>{columns.map((column, index) => <th key={column} data-numeric={numericColumns?.includes(index) || undefined}>{ui(column)}</th>)}</tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 && <EmptyTableRow columns={columns.length}><EmptyState title={tx("暂无数据")} /></EmptyTableRow>}
          {visibleRows.map((row, index) => (
            <tr key={pagination.startIndex + index}>{row.map((cell, cellIndex) => <td key={cellIndex} data-numeric={numericColumns?.includes(cellIndex) || undefined}>{translatedCell(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </DataTableFrame>
  );
}

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const ui = useCustomerTerminology();
  const normalized = String(status).toLowerCase();
  const kind =
    normalized === "active" || normalized === "healthy" || normalized === "ok" || normalized === "confirmed" || normalized === "approved"
      ? "ok"
      : normalized === "warning" || normalized === "degraded" || normalized === "pending"
        ? "warn"
        : normalized === "error" || normalized === "down" || normalized === "disabled" || normalized === "rejected" || normalized === "failed" || normalized === "revoked" || normalized === "expired"
          ? "error"
          : "";
  const tone = kind === "ok" ? "success" : kind === "warn" ? "warning" : kind === "error" ? "danger" : "neutral";
  return <StatusBadge className={`pill ${kind}`} tone={tone}>{label ? ui(label) : enumValueLabel(status)}</StatusBadge>;
}

export function ModelNameCell({ model, data }: { model: Model; data?: Pick<AppData, "plugins" | "providerAdapters"> }) {
  const title = modelDisplayName(model.metadata, model.name);
  const category = modelCategory(model, data);
  return (
    <div className="model-name-cell">
      <strong>{title}</strong>
      <span>{title !== model.name ? `${model.name} · ` : ""}{modelCategoryLabel(category, data)} · {model.family || "-"} · {model.modality || "chat"} · {model.context_window ? `${compactNumber(model.context_window)} ctx` : "ctx -"}</span>
    </div>
  );
}

export function ModelRouteProviders({ model, data }: { model: Model; data: AppData }) {
  const routes = modelRoutesFor(model, data);
  if (routes.length === 0) {
    return <span className="muted-inline">{tx("未配置线路")}</span>;
  }
  return (
    <div className="route-provider-list">
      {routes.slice(0, 4).map((route) => {
        const provider = findProvider(data, route.provider_id);
        return (
          <div className="route-provider-chip" key={route.id}>
            <span className={route.status === "active" ? "route-dot ok" : "route-dot"} />
            <strong>{provider?.name || route.provider_id}</strong>
            <em>{route.provider_model}</em>
            <small>{routeStrategyLabel(route.strategy)} · P{route.priority} · W{route.weight}</small>
          </div>
        );
      })}
      {routes.length > 4 ? <span className="route-overflow">+{routes.length - 4}</span> : null}
    </div>
  );
}

export type ProviderTypeOption = {
  value: string;
  label: string;
  supportsCustomHeaders: boolean;
  apiKeyRequired?: boolean;
  managedHeaders?: string[];
  authModes?: string[];
  routeProtocols?: string[];
  systemPromptTransformDefault?: string;
  claudeCodeAttributionDefault?: string;
  reasoningConfigurable?: boolean;
  defaultBaseURL?: string;
  defaultCatalogProviderType?: boolean;
  modelDiscovery?: {
    path?: string;
    auth?: string;
    apiKeyQueryParam?: string;
    headers?: Record<string, string>;
  };
};

export function providerTypeOptionsFromData(data: Pick<AppData, "plugins" | "providerCatalog" | "providerAdapters" | "providers">, values?: Record<string, string>) {
  const types = new Set<string>();
  const labelByType = new Map<string, string>();
  const policyByType = new Map<string, boolean>();
  const apiKeyRequiredByType = new Map<string, boolean>();
  const managedHeadersByType = new Map<string, Set<string>>();
  const authModesByType = new Map<string, Set<string>>();
  const routeProtocolsByType = new Map<string, Set<string>>();
  const systemPromptTransformDefaultByType = new Map<string, string>();
  const reasoningConfigurableByType = new Map<string, boolean>();
  const defaultBaseURLByType = new Map<string, string>();
  const defaultCatalogProviderTypeByType = new Map<string, boolean>();
  const modelDiscoveryByType = new Map<string, ProviderTypeOption["modelDiscovery"]>();
  for (const adapter of data.providerAdapters ?? []) {
    if (!adapter.type) continue;
    types.add(adapter.type);
    const pluginLabel = providerAdapterPluginLabel(data.plugins, adapter.plugin_id);
    if (pluginLabel) labelByType.set(adapter.type, pluginLabel);
    policyByType.set(adapter.type, adapter.provider_policy?.supports_custom_headers ?? true);
    apiKeyRequiredByType.set(adapter.type, adapter.provider_policy?.api_key_required ?? true);
    for (const header of adapter.provider_policy?.managed_headers ?? []) {
      addProviderManagedHeader(managedHeadersByType, adapter.type, header);
    }
    const systemPromptTransformDefault = adapter.provider_policy?.system_prompt_transform_default || adapter.provider_policy?.claude_code_attribution_default;
    if (systemPromptTransformDefault) {
      systemPromptTransformDefaultByType.set(adapter.type, systemPromptTransformDefault);
    }
    if (typeof adapter.provider_policy?.reasoning_configurable === "boolean") {
      reasoningConfigurableByType.set(adapter.type, adapter.provider_policy.reasoning_configurable);
    }
    if (adapter.provider_policy?.default_base_url?.trim()) {
      defaultBaseURLByType.set(adapter.type, adapter.provider_policy.default_base_url.trim().replace(/\/+$/, ""));
    }
    if (adapter.provider_policy?.default_catalog_provider_type) {
      defaultCatalogProviderTypeByType.set(adapter.type, true);
    }
    const modelDiscovery = providerTypeModelDiscoveryFromAdapter(adapter.provider_policy?.model_discovery);
    if (modelDiscovery) modelDiscoveryByType.set(adapter.type, modelDiscovery);
    for (const authMode of adapter.provider_policy?.auth_modes ?? []) {
      addProviderAuthMode(authModesByType, adapter.type, authMode);
    }
    for (const protocol of adapter.provider_policy?.route_protocols ?? []) {
      addProviderRouteProtocol(routeProtocolsByType, adapter.type, protocol);
    }
  }
  for (const plugin of data.plugins ?? []) {
    for (const capability of plugin.capabilities ?? []) {
      if (capability.kind === "provider") {
        const providerType = String(capability.subject || capability.name || "").trim();
        if (providerType) types.add(providerType);
        if (providerType && plugin.name) labelByType.set(providerType, plugin.name);
      }
      if (capability.kind === "provider_policy" && capability.name === "supports_custom_headers") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        policyByType.set(providerType, capability.value !== "false");
      }
      if (capability.kind === "provider_policy" && capability.name === "api_key_required") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        apiKeyRequiredByType.set(providerType, capability.value !== "false");
      }
      if (capability.kind === "provider_policy" && capability.name === "managed_header") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        addProviderManagedHeader(managedHeadersByType, providerType, capability.value);
      }
      if (capability.kind === "provider_policy" && capability.name === "route_protocol") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        addProviderRouteProtocol(routeProtocolsByType, providerType, capability.value);
      }
      if (capability.kind === "provider_policy" && capability.name === "auth_mode") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        addProviderAuthMode(authModesByType, providerType, capability.value);
      }
      if (capability.kind === "provider_policy" && capability.name === "default_base_url") {
        const providerType = String(capability.subject || "").trim();
        const baseURL = String(capability.value || "").trim().replace(/\/+$/, "");
        if (!providerType || !baseURL) continue;
        types.add(providerType);
        defaultBaseURLByType.set(providerType, baseURL);
      }
      if (capability.kind === "provider_policy" && capability.name === "default_catalog_provider_type") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        defaultCatalogProviderTypeByType.set(providerType, capability.value !== "false");
      }
      if (capability.kind === "provider_policy" && capability.name.startsWith("model_discovery_")) {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        applyProviderModelDiscoveryCapability(modelDiscoveryByType, providerType, capability.name, capability.value);
      }
      if (capability.kind === "provider_policy" && (capability.name === "system_prompt_transform_default" || capability.name === "claude_code_attribution_default")) {
        const providerType = String(capability.subject || "").trim();
        const policy = String(capability.value || "").trim();
        if (!providerType || !policy) continue;
        types.add(providerType);
        if (capability.name === "system_prompt_transform_default" || !systemPromptTransformDefaultByType.has(providerType)) {
          systemPromptTransformDefaultByType.set(providerType, policy);
        }
      }
      if (capability.kind === "provider_policy" && capability.name === "reasoning_configurable") {
        const providerType = String(capability.subject || "").trim();
        if (!providerType) continue;
        types.add(providerType);
        reasoningConfigurableByType.set(providerType, capability.value !== "false");
      }
    }
  }
  for (const entry of [...providerCatalogEntriesFromPluginCapabilities(data.plugins), ...(data.providerCatalog ?? [])]) {
    if (!entry.type) continue;
    types.add(entry.type);
    const label = String(entry.display_name || entry.name || entry.type).trim();
    if (label) labelByType.set(entry.type, label);
    if (entry.base_url?.trim() && !defaultBaseURLByType.has(entry.type)) {
      defaultBaseURLByType.set(entry.type, entry.base_url.trim().replace(/\/+$/, ""));
    }
  }
  for (const provider of data.providers ?? []) {
    if (provider.type) {
      types.add(provider.type);
    }
  }
  if (values?.type) types.add(values.type);
  return [...types].map((value) => ({
    value,
    label: providerTypeOptionLabel(value, labelByType),
    supportsCustomHeaders: policyByType.get(value) ?? defaultProviderTypeSupportsCustomHeaders(),
    apiKeyRequired: apiKeyRequiredByType.get(value) ?? true,
    managedHeaders: providerManagedHeaderList(managedHeadersByType.get(value)),
    authModes: providerAuthModeList(authModesByType.get(value)),
    routeProtocols: providerRouteProtocolList(routeProtocolsByType.get(value)),
    systemPromptTransformDefault: systemPromptTransformDefaultByType.get(value),
    claudeCodeAttributionDefault: systemPromptTransformDefaultByType.get(value),
    reasoningConfigurable: reasoningConfigurableByType.get(value),
    defaultBaseURL: defaultBaseURLByType.get(value),
    defaultCatalogProviderType: defaultCatalogProviderTypeByType.get(value),
    modelDiscovery: modelDiscoveryByType.get(value),
  }));
}

function providerTypeOptionLabel(providerType: string, labels: Map<string, string>) {
  if (providerType === "mock") return providerTypeLabel(providerType);
  return labels.get(providerType) ?? providerTypeLabel(providerType);
}

function providerAdapterPluginLabel(plugins: Pick<AppData, "plugins">["plugins"] | undefined, pluginID: string | undefined) {
  if (!pluginID) return "";
  const plugin = (plugins ?? []).find((item) => item.id === pluginID);
  return String(plugin?.name || "").trim();
}

function applyProviderModelDiscoveryCapability(
  policies: Map<string, ProviderTypeOption["modelDiscovery"]>,
  providerType: string,
  name: string,
  rawValue: string | undefined,
) {
  const value = String(rawValue || "").trim();
  if (!value) return;
  const policy = { ...(policies.get(providerType) ?? {}) };
  if (name === "model_discovery_path") policy.path = value;
  if (name === "model_discovery_auth") policy.auth = value;
  if (name === "model_discovery_api_key_query_param") policy.apiKeyQueryParam = value;
  if (name === "model_discovery_headers") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        policy.headers = Object.fromEntries(Object.entries(parsed).map(([key, item]) => [key, String(item)]));
      }
    } catch {
      return;
    }
  }
  policies.set(providerType, policy);
}

export function providerTypeSupportsCustomHeaders(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.supportsCustomHeaders ?? defaultProviderTypeSupportsCustomHeaders();
}

export function providerTypeRequiresAPIKey(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.apiKeyRequired ?? true;
}

export function providerTypeManagedHeaders(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.managedHeaders ?? [];
}

export function providerTypeRouteProtocols(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.routeProtocols ?? [];
}

export function providerTypeAuthModes(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.authModes ?? [];
}

export function providerTypePreferredAuthMode(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  const modes = providerTypeAuthModes(providerTypeOptions, providerType);
  return modes.includes("x-api-key") ? "x-api-key" : modes[0] ?? "";
}

export function providerTypeModelDiscovery(providerTypeOptions: ProviderTypeOption[], providerType: string) {
  return providerTypeOptions.find((option) => option.value === providerType)?.modelDiscovery;
}

function defaultProviderTypeSupportsCustomHeaders() {
  return true;
}

function addProviderManagedHeader(policies: Map<string, Set<string>>, providerType: string, rawValue: string | undefined) {
  const value = String(rawValue || "").trim().toLowerCase();
  if (!value) return;
  const headers = policies.get(providerType) ?? new Set<string>();
  headers.add(value);
  policies.set(providerType, headers);
}

function providerManagedHeaderList(headers?: Set<string>) {
  return Array.from(headers ?? []).sort();
}

function providerTypeModelDiscoveryFromAdapter(policy?: {
  path?: string;
  auth?: string;
  api_key_query_param?: string;
  headers?: Record<string, string>;
}): ProviderTypeOption["modelDiscovery"] {
  if (!policy) return undefined;
  const result = {
    path: stringOrUndefined(policy.path),
    auth: stringOrUndefined(policy.auth),
    apiKeyQueryParam: stringOrUndefined(policy.api_key_query_param),
    headers: providerModelDiscoveryHeaders(policy.headers),
  };
  if (!result.path && !result.auth && !result.apiKeyQueryParam && !result.headers) return undefined;
  return result;
}

function providerModelDiscoveryHeaders(headers?: Record<string, string>) {
  if (!headers) return undefined;
  const normalized = Object.fromEntries(Object.entries(headers)
    .map(([key, value]) => [key.trim(), value.trim()])
    .filter(([key, value]) => key && value));
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function stringOrUndefined(value?: string) {
  const text = value?.trim();
  return text || undefined;
}

function addProviderAuthMode(authModesByType: Map<string, Set<string>>, providerType: string, authMode?: string) {
  authMode = String(authMode || "").trim();
  if (!providerType || !authMode) return;
  const authModes = authModesByType.get(providerType) ?? new Set<string>();
  authModes.add(authMode);
  authModesByType.set(providerType, authModes);
}

function addProviderRouteProtocol(protocolsByType: Map<string, Set<string>>, providerType: string, protocol?: string) {
  protocol = String(protocol || "").trim().toLowerCase();
  if (!providerType || !protocol) return;
  const protocols = protocolsByType.get(providerType) ?? new Set<string>();
  protocols.add(protocol);
  protocolsByType.set(providerType, protocols);
}

function providerAuthModeList(authModes?: Set<string>) {
  return authModes ? [...authModes].sort() : undefined;
}

function providerRouteProtocolList(protocols?: Set<string>) {
  return protocols ? [...protocols].sort() : undefined;
}

import { Alert, Button, UnstyledButton } from "@/components/ui";
import { useEffect, useMemo, useState } from "react";
import { useModalError } from "../shared/modal-error";
import type { AdapterDescriptor, ApiContext, PluginDescriptor, Provider, ProviderResource } from "../core/types";
import { providerReasoningFieldConfigs, providerReasoningOverrideFormValues, providerTypeSupportsReasoningConfig } from "../domain/provider-reasoning";
import { effectiveProviderHeaderEntries, parseProviderHeaderEntries, providerHeaderEntryErrors, providerHeadersFormValue } from "../domain/provider-headers";
import { isProviderAccountResourceForData } from "../domain/provider-resource-types";
import { tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, providerResourceToForm, providerResourceUpdatePayload, readAdminError } from "../resources/payloads";
import { providerTypeManagedHeaders, providerTypeSupportsCustomHeaders, type ProviderTypeOption } from "../shared/ui";
import { ProviderInlineField } from "./provider-editor-fields";
import { ProviderCustomHeaders } from "./provider-custom-headers";

const emptyProviderAdapters: AdapterDescriptor[] = [];
const emptyPlugins: PluginDescriptor[] = [];

export function ProviderResourceReasoningSettings({
  api,
  provider,
  providerType,
  providerTypeOptions = [],
  providerAdapters = emptyProviderAdapters,
  plugins = emptyPlugins,
  resources,
  onSaved,
}: {
  api: ApiContext;
  provider: Provider;
  providerType: string;
  providerTypeOptions?: ProviderTypeOption[];
  providerAdapters?: AdapterDescriptor[];
  plugins?: PluginDescriptor[];
  resources: ProviderResource[];
  onSaved: () => Promise<void> | void;
}) {
  const resourceTypeData = useMemo(() => ({ plugins, providerAdapters, providers: [provider] }), [plugins, providerAdapters, provider]);
  const scopedResources = useMemo(
    () => resources.filter((resource) => resource.provider_id === provider.id && !isProviderAccountResourceForData(resourceTypeData, resource)),
    [provider.id, resourceTypeData, resources],
  );
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [busyID, setBusyID] = useState("");
  const closeOnError = useModalError();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savedID, setSavedID] = useState("");

  useEffect(() => {
    setDrafts((current) => Object.fromEntries(scopedResources.map((resource) => [
      resource.id,
      current[resource.id] ?? {
        ...providerReasoningOverrideFormValues(resource.options, provider.options),
        custom_headers: providerHeadersFormValue(resource.headers, resource.sensitive_headers),
      },
    ])));
  }, [provider.options, scopedResources]);

  function update(resourceID: string, key: string, value: string) {
    setDrafts((current) => ({
      ...current,
      [resourceID]: { ...current[resourceID], [key]: value },
    }));
    setErrors((current) => ({ ...current, [resourceID]: "" }));
    setSavedID("");
  }

  async function save(resource: ProviderResource) {
    const draft = drafts[resource.id] ?? providerReasoningOverrideFormValues(resource.options, provider.options);
    const managedHeaders = providerTypeManagedHeaders(providerTypeOptions, providerType);
    setBusyID(resource.id);
    setSavedID("");
    setErrors((current) => ({ ...current, [resource.id]: "" }));
    let savePending = false;
    try {
      const headerErrors = providerHeaderEntryErrors(effectiveProviderHeaderEntries(parseProviderHeaderEntries(providerHeadersFormValue(provider.headers, provider.sensitive_headers)), parseProviderHeaderEntries(draft.custom_headers)), managedHeaders);
      if (headerErrors.length > 0) throw new Error(tx(headerErrors[0]));
      const payload = providerResourceUpdatePayload({ ...providerResourceToForm(resource, provider.options), ...draft });
      savePending = true;
      const response = await adminFetch(api, `/api/admin/provider-resources/${encodeURIComponent(resource.id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("保存 Provider 资源推理兼容设置")));
      const updated = await response.json() as ProviderResource;
      savePending = false;
      setDrafts((current) => ({
        ...current,
        [resource.id]: {
          ...providerReasoningOverrideFormValues(updated.options, provider.options),
          custom_headers: providerHeadersFormValue(updated.headers, updated.sensitive_headers),
        },
      }));
      setSavedID(resource.id);
      await onSaved();
    } catch (error) {
      if (isAuthExpiredError(error)) return;
      if (savePending) closeOnError(error, tx("保存失败"));
      setErrors((current) => ({ ...current, [resource.id]: error instanceof Error ? error.message : tx("保存失败") }));
    } finally {
      setBusyID("");
    }
  }

  if (scopedResources.length === 0) return null;
  const showReasoning = providerTypeSupportsReasoningConfig(providerTypeOptions, providerType);
  const managedHeaders = providerTypeManagedHeaders(providerTypeOptions, providerType);
  return (
    <section className="provider-quota-panel">
      <div className="wizard-panel-head">
        <h3>{tx("Provider Resource 高级设置")}</h3>
        <p>{tx("为每个上游端点配置自定义请求头；Resource 同名项覆盖 Provider 默认值。")}</p>
      </div>
      <div className="provider-quota-list">
        {scopedResources.map((resource) => {
          const values = drafts[resource.id] ?? {
            ...providerReasoningOverrideFormValues(resource.options, provider.options),
            custom_headers: providerHeadersFormValue(resource.headers, resource.sensitive_headers),
          };
          const overridden = values._reasoning_override === "true";
          return (
            <details open className="provider-account-runtime" key={resource.id} data-resource-id={resource.id}>
              <summary>
                <strong>{resource.name}</strong>
                <span>{resource.resource_type} · {resource.base_url || tx("继承 Provider Base URL")} · {tx(overridden ? "自定义覆盖" : "继承 Provider")}</span>
              </summary>
              {showReasoning ? <div className="provider-reasoning-scope">
                <span>{tx("配置来源")}</span>
                <div className="boolean-toggle" role="radiogroup" aria-label={tx("配置来源")}>
                  <UnstyledButton aria-checked={!overridden} className={!overridden ? "active" : ""} onClick={() => update(resource.id, "_reasoning_override", "false")} role="radio" type="button">
                    {tx("继承 Provider")}
                  </UnstyledButton>
                  <UnstyledButton aria-checked={overridden} className={overridden ? "active" : ""} onClick={() => update(resource.id, "_reasoning_override", "true")} role="radio" type="button">
                    {tx("自定义覆盖")}
                  </UnstyledButton>
                </div>
                <small>{tx(overridden ? "保存后，该资源使用下面的完整规则覆盖 Provider 默认规则。" : "当前使用 Provider 默认规则；保存后会清除已有资源级覆盖。")}</small>
              </div> : null}
              {showReasoning && overridden ? (
                <div className="provider-account-fields">
                  {providerReasoningFieldConfigs().map((field) => (
                    <ProviderInlineField
                      field={field}
                      key={`${resource.id}-${field.key}`}
                      onChange={(value) => update(resource.id, field.key, value)}
                      value={values[field.key] ?? ""}
                      values={values}
                    />
                  ))}
                </div>
              ) : null}
              <ProviderCustomHeaders
                disabled={!providerTypeSupportsCustomHeaders(providerTypeOptions, providerType)}
                inheritedValue={providerHeadersFormValue(provider.headers, provider.sensitive_headers)}
                managedHeaders={managedHeaders}
                onChange={(value) => update(resource.id, "custom_headers", value)}
                validationErrors={resource.header_validation_errors}
                value={values.custom_headers ?? "[]"}
              />
              {errors[resource.id] ? <Alert compact>{errors[resource.id]}</Alert> : null}
              {savedID === resource.id ? <p className="provider-credential-note">{tx("Provider Resource 高级设置已保存。")}</p> : null}
              <div className="provider-form-actions">
                <Button variant="secondary" disabled={busyID === resource.id} onClick={() => void save(resource)} type="button">
                  {tx(busyID === resource.id ? "保存中" : "保存资源设置")}
                </Button>
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

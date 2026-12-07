import { Alert, Button, Input } from "@/components/ui";
import { useMemo } from "react";
import {
  effectiveProviderHeaderEntries,
  parseProviderHeaderEntries,
  providerHeaderEntryErrors,
  providerHeaderMask,
  serializeProviderHeaderEntries,
  type ProviderHeaderEntry,
} from "../domain/provider-headers";
import { tx } from "../i18n/runtime";

export function ProviderCustomHeaders({
  value,
  onChange,
  inheritedValue = "",
  disabled = false,
  managedHeaders = [],
  validationErrors = [],
}: {
  value: string;
  onChange: (value: string) => void;
  inheritedValue?: string;
  disabled?: boolean;
  managedHeaders?: string[];
  validationErrors?: string[];
}) {
  const entries = useMemo(() => parseProviderHeaderEntries(value), [value]);
  const inherited = useMemo(() => parseProviderHeaderEntries(inheritedValue), [inheritedValue]);
  const effective = useMemo(() => effectiveProviderHeaderEntries(inherited, entries), [entries, inherited]);
  const errors = Array.from(new Set([...providerHeaderEntryErrors(entries, managedHeaders), ...providerHeaderEntryErrors(effective, managedHeaders)]));
  const locked = disabled && validationErrors.length === 0;

  function changeEntry(index: number, patch: Partial<ProviderHeaderEntry>) {
    onChange(serializeProviderHeaderEntries(entries.map((entry, current) => current === index ? { ...entry, ...patch, ...(patch.name !== undefined && patch.name !== entry.name ? { retained: false } : {}) } : entry)));
  }

  function removeEntry(index: number) {
    onChange(serializeProviderHeaderEntries(entries.filter((_, current) => current !== index)));
  }

  function addEntry() {
    onChange(serializeProviderHeaderEntries([...entries, { name: "", value: "", sensitive: false }]));
  }

  return (
    <div className="provider-custom-headers">
      <div className="provider-custom-headers-head">
        <h3>{tx("自定义请求头")}</h3>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={addEntry} type="button">{tx("新增请求头")}</Button>
        <p className="field-help">{tx("仅发送管理员保存的固定请求头；Resource 的同名项覆盖 Provider 默认值。")}</p>
      </div>
      {validationErrors.length > 0 ? <Alert>{tx("已保存的请求头配置不合规，修正或删除后才能生效。")}</Alert> : null}
      {disabled ? <p className="provider-credential-note">{tx("此适配器管理自己的客户端身份，暂不支持自定义请求头。")}</p> : null}
      {entries.length === 0 ? <p className="provider-custom-headers-empty">{tx("尚未配置自定义请求头。")}</p> : (
        <div className="provider-custom-header-list">
          {entries.map((entry, index) => (
            <div className="provider-custom-header-row" key={index}>
              <label className="field">
                <span>{tx("请求头名称")}</span>
                <Input disabled={locked} placeholder="User-Agent" value={entry.name} onChange={(event) => changeEntry(index, { name: event.target.value })} />
              </label>
              <label className="field">
                <span>{tx("请求头值")}</span>
                <Input
                  autoComplete="new-password"
                  disabled={locked}
                  placeholder={entry.sensitive ? providerHeaderMask : "TokenStation-Custom-Client/1.0"}
                  type={entry.sensitive ? "password" : "text"}
                  value={entry.value}
                  onChange={(event) => changeEntry(index, { value: event.target.value })}
                />
              </label>
              <label className="provider-custom-header-sensitive">
                <input checked={entry.sensitive} disabled={locked} type="checkbox" onChange={(event) => changeEntry(index, { sensitive: event.target.checked })} />
                <span>{tx("敏感值")}</span>
              </label>
              <Button variant="ghost" size="sm" className="text-button danger" disabled={locked} onClick={() => removeEntry(index)} type="button">{tx("删除")}</Button>
            </div>
          ))}
        </div>
      )}
      {errors.length > 0 ? <Alert><ul>{errors.map((error) => <li key={error}>{tx(error)}</li>)}</ul></Alert> : null}
      {effective.length > 0 ? (
        <details open className="provider-custom-header-preview">
          <summary>{tx("最终请求头预览")}</summary>
          <div>
            {effective.map((entry) => (
              <code key={entry.name}>{entry.name}: {entry.sensitive ? providerHeaderMask : entry.value}</code>
            ))}
          </div>
        </details>
      ) : null}
      <small>{tx("Authorization、API Key、Content-Type、Host 和逐跳传输头由 TokenStation 管理，不能覆盖。敏感值保存后仅显示遮盖；留空保留，删除整行才会清除。")}</small>
    </div>
  );
}

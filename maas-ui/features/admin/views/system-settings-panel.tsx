import { ActionBar, Button, EmptyState, SettingsGroup, SettingsPanel, WorkspacePanel } from "@/components/ui";
import { Edit3, Inbox, RefreshCw } from "lucide-react";
import { type AdminResource, type AppData, type FieldConfig, type ResourceConfig } from "../core/types";
import { stringifyValue } from "../domain/entities";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { formatLocaleNumber, formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { groupGatewaySettingFields } from "../resources/settings-config";

export function SystemSettingsPanel({
  config,
  data,
  items,
  catalogSyncing,
  catalogSyncedAt,
  onRestoreModelCatalog,
  onEdit,
}: {
  config: ResourceConfig<AdminResource>;
  data: AppData;
  items: AdminResource[];
  catalogSyncing?: boolean;
  catalogSyncedAt?: Date;
  onRestoreModelCatalog: () => void;
  onEdit: (item: AdminResource) => void;
}) {
  const ui = useCustomerTerminology();
  const current = items.find(item => item.id === "cfg_gateway") ?? items[0];
  const fields = config.fields.filter(field => !["name", "description", "status"].includes(field.key));
  const values = Object.fromEntries(fields.map(field => [field.key, stringifyValue(current?.fields?.[field.key])]));
  const groups = groupGatewaySettingFields(fields);
  const edit = current ? (
    <Button variant="primary" onClick={() => onEdit(current)} type="button">
      <Edit3 size={16} aria-hidden="true" />{tx("编辑配置")}
    </Button>
  ) : null;

  return (
    <WorkspacePanel as="section" className="system-settings-section">
      <SettingsPanel heading={tx("网关基础设置")} actions={edit && <ActionBar>{edit}</ActionBar>}>
        {current ? (
          groups.map(group => (
            <SettingsGroup heading={tx(group.title)} key={group.title}>
              {group.fields.filter(field => field.visible?.(values) ?? true).map(field => (
                <div key={field.key}>
                  <dt>{ui(field.label)}</dt>
                  <dd>{settingValue(field, values, data)}</dd>
                </div>
              ))}
            </SettingsGroup>
          ))
        ) : (
          <EmptyState compact icon={<Inbox size={18} />} title={tx("未找到基础设置")}
            description={tx("系统启动时会初始化默认网关配置；请刷新数据或检查初始化脚本。")} />
        )}
      </SettingsPanel>
      <SettingsPanel
        heading={tx("模型参考目录")}
        description={tx("从配置文件同步模型名称、能力和价格等参考信息。")}
        actions={<ActionBar>
          <small role="status">
            {catalogSyncing ? tx("正在同步目录") : catalogSyncedAt ? (
              <time dateTime={catalogSyncedAt.toISOString()}>{formatTranslationTemplate(tx("上次同步：{time}"), {
                time: new Intl.DateTimeFormat(languageLocale(), { dateStyle: "medium", timeStyle: "short" }).format(catalogSyncedAt),
              })}</time>
            ) : tx("可手动同步")}
          </small>
          <Button variant="secondary" disabled={catalogSyncing} onClick={onRestoreModelCatalog}>
            <RefreshCw size={16} aria-hidden="true" />{tx("同步模型参考目录")}
          </Button>
        </ActionBar>}
      />
    </WorkspacePanel>
  );
}

function settingValue(field: FieldConfig, values: Record<string, string>, data: AppData) {
  const value = values[field.key].trim();
  if (field.key === "provider_egress_mode" && value === "inherit_environment") {
    return tx("沿用系统环境网络（未启用统一代理）");
  }
  if (!value || field.type === "password") return "—";
  if (field.type === "boolean") {
    if (value === "true") return tx("已开启");
    if (value === "false") return tx("已关闭");
    return "—";
  }
  if (field.type === "select") {
    const option = field.optionsFromData?.(data, undefined, values).find(option => option.value === value);
    return option ? tx(option.label) : "—";
  }
  if (field.type === "number") return formatLocaleNumber(Number(value));
  return value;
}

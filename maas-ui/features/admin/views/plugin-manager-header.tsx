import { Button, Select } from "@/components/ui";
import { ExternalLink, Upload } from "lucide-react";
import { pluginManagerTabs, type PluginManagerTabKey } from "../domain/plugin-management";
import { tx } from "../i18n/runtime";

export function PluginManagerHeader({
  activeTab,
  marketplaceWebsiteURL,
  onTabChange,
  onLocalInstall,
}: {
  activeTab: PluginManagerTabKey;
  marketplaceWebsiteURL: string;
  onTabChange: (tab: PluginManagerTabKey) => void;
  onLocalInstall?: () => void;
}) {
  return (
    <div className="plugin-manager-topbar">
      <Select aria-label={tx("插件管理模块")} value={activeTab} onChange={event => onTabChange(event.target.value as PluginManagerTabKey)}>
        {pluginManagerTabs.map(tab => <option key={tab.key} value={tab.key}>{tx(tab.label)}</option>)}
      </Select>
      <div className="plugin-manager-actions">
        {marketplaceWebsiteURL ? <a className="secondary-button plugin-marketplace-link" href={marketplaceWebsiteURL} rel="noreferrer" target="_blank">
          <ExternalLink size={14} aria-hidden="true" />
          <span>{tx("插件市场")}</span>
        </a> : null}
        {onLocalInstall && <Button variant="secondary" size="md" className="secondary-button plugin-local-install-button" onClick={onLocalInstall} type="button">
          <Upload size={14} aria-hidden="true" />
          <span>{tx("安装本地插件")}</span>
        </Button>}
      </div>
    </div>
  );
}

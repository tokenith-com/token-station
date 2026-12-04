import { ActionBar, Alert, Button, RefreshButton, DataTable, EmptyState, FilterBar, Input, InputShell, Select } from "@/components/ui";
import { Download, ExternalLink, PackageOpen, Search, Settings2, Upload } from "lucide-react";
import { startTransition, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type ApiContext, type AppData, type PluginDescriptor } from "../core/types";
import {
  pluginExtensionCategories,
  pluginManagerTabs,
  pluginMarketplaceWebsiteURL,
  pluginStatusFilters,
  type PluginExtensionCategoryKey,
  type PluginManagerTabKey,
  type PluginStatusFilterKey,
} from "../domain/plugin-management";
import { isSystemPlugin, pluginManagerDisplayState, pluginManagerDistributionReady, pluginManagerLifecycleState, type PluginManagerDisplayState } from "../domain/plugin-manager";
import { localizedPluginName } from "../domain/plugin-localization";
import { type PluginDetailSection } from "../domain/plugin-detail-route";
import { type PluginPermissionDiffPreviewPayload } from "../domain/plugin-permission-diff";
import { formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";
import { PaginationControls, usePagination } from "../shared/pagination";
import { StatusPill } from "../shared/ui";
import { emptyInstallDraft, PluginInstallDialog, pluginInstallRequestBody, type PluginInstallDraft } from "./plugin-install-form";
import { PluginDeleteControl, PluginLifecycleActions, pluginWithLifecycleDraft, type PluginDeleteDraft, type PluginRollbackDraft, type PluginStateDraft } from "./plugin-manager-controls";
import { emptyPermissionPreviewDraft, type PluginPermissionDiffPreviewDraft } from "./plugin-permission-diff-preview";

type PluginUpdateDraft = {
  busy: boolean;
  error: string;
  result: string;
};

export function PluginsView({
  api,
  data,
  onReload,
  onOpenMarketplaceSettings,
  onSelectPlugin,
  activeTab: controlledActiveTab,
  onActiveTabChange,
  installOpen: controlledInstallOpen,
  onInstallOpenChange,
}: {
  api: ApiContext;
  data: AppData;
  onReload?: () => Promise<void>;
  onOpenMarketplaceSettings?: () => void;
  onSelectPlugin?: (pluginID: string, section?: PluginDetailSection) => void;
  activeTab?: PluginManagerTabKey;
  onActiveTabChange?: (tab: PluginManagerTabKey) => void;
  installOpen?: boolean;
  onInstallOpenChange?: (open: boolean) => void;
}) {
  const plugins = data.plugins;
  const [pluginStateDrafts, setPluginStateDrafts] = useState<Record<string, PluginStateDraft>>({});
  const [pluginUpdateDrafts, setPluginUpdateDrafts] = useState<Record<string, PluginUpdateDraft>>({});
  const [pluginDeleteDrafts, setPluginDeleteDrafts] = useState<Record<string, PluginDeleteDraft>>({});
  const [pluginRollbackDrafts, setPluginRollbackDrafts] = useState<Record<string, PluginRollbackDraft>>({});
  const [installDraft, setInstallDraft] = useState<PluginInstallDraft>(emptyInstallDraft());
  const installPreviewKey = JSON.stringify([installDraft.source, installDraft.downloadURL, installDraft.checksumSHA256]);
  const [installPreviewResult, setInstallPreviewResult] = useState<PluginPermissionDiffPreviewDraft & { key: string }>({ ...emptyPermissionPreviewDraft(), key: "" });
  const installPermissionPreview = installPreviewResult.key === installPreviewKey ? installPreviewResult : emptyPermissionPreviewDraft();
  const installPreviewRequest = useRef(0);
  const [localActiveTab, setLocalActiveTab] = useState<PluginManagerTabKey>("installed");
  const activeTab = controlledActiveTab ?? localActiveTab;
  const [activeExtensionCategory, setActiveExtensionCategory] = useState<"all" | PluginExtensionCategoryKey>("all");
  const [statusFilter, setStatusFilter] = useState<PluginStatusFilterKey>("managed");
  const [pluginQuery, setPluginQuery] = useState("");
  const [browseQuery, setBrowseQuery] = useState("");
  const [localInstallOpen, setLocalInstallOpen] = useState(false);
  const installOpen = controlledInstallOpen ?? localInstallOpen;
  const setInstallOpen = onInstallOpenChange ?? setLocalInstallOpen;
  const locale = languageLocale();
  const marketplaceWebsiteURL = pluginMarketplaceWebsiteURL(data);
  const marketplaceConfigured = Boolean(marketplaceWebsiteURL || data.pluginMarketplaceSourceURL);
  const marketplaceByPluginID = useMemo(() => new Map(data.pluginMarketplace.map((entry) => [entry.plugin.id, entry])), [data.pluginMarketplace]);
  // The console never polls the plugin list, so an enable or disable that has been
  // accepted by the server is only visible through its draft until the reload lands.
  const effectivePlugins = useMemo(
    () => plugins.map((plugin) => pluginWithLifecycleDraft(plugin, pluginStateDrafts[plugin.id] ?? {})),
    [plugins, pluginStateDrafts],
  );
  const installedPlugins = useMemo(
    () => effectivePlugins.filter((plugin) => pluginManagerDisplayState({ plugin }).installed),
    [effectivePlugins],
  );
  const availablePlugins = useMemo(
    () => {
      const available = new Map(effectivePlugins
        .filter((plugin) => !pluginManagerDisplayState({ plugin }).installed)
        .map((plugin) => [plugin.id, plugin]));
      for (const entry of data.pluginMarketplace) {
        if (!entry.installed && !available.has(entry.plugin.id)) {
          available.set(entry.plugin.id, { ...entry.plugin, installed: false, available: true });
        }
      }
      return Array.from(available.values()).sort((left, right) => localizedPluginName(left, locale).localeCompare(localizedPluginName(right, locale), locale));
    },
    [data.pluginMarketplace, effectivePlugins, locale],
  );
  const filteredPlugins = useMemo(() => {
    const normalizedQuery = pluginQuery.trim().toLocaleLowerCase(locale);
    return installedPlugins.filter((plugin) => {
      const lifecycle = pluginManagerDisplayState({ plugin, marketplace: marketplaceByPluginID.get(plugin.id) });
      const unconfiguredAdapter = isUnconfiguredAdapter(plugin, lifecycle);
      const matchesStatus = statusFilter === "all"
        || (statusFilter === "managed" && !unconfiguredAdapter)
        || (statusFilter === "adapters" && unconfiguredAdapter)
        || (statusFilter === "enabled" && lifecycle.enabled && !unconfiguredAdapter)
        || (statusFilter === "disabled" && !lifecycle.enabled && !unconfiguredAdapter)
        || (statusFilter === "updates" && lifecycle.actions.update.available);
      const matchesCategory = activeExtensionCategory === "all" || pluginExtensionCategory(plugin) === activeExtensionCategory;
      if (!matchesStatus || !matchesCategory || !normalizedQuery) return matchesStatus && matchesCategory;
      const searchable = [
        localizedPluginName(plugin, locale),
        plugin.id,
        plugin.version,
        ...plugin.kinds,
        ...plugin.capabilities.map((capability) => `${capability.kind} ${capability.name}`),
      ].join(" ").toLocaleLowerCase(locale);
      return searchable.includes(normalizedQuery);
    });
  }, [activeExtensionCategory, installedPlugins, locale, marketplaceByPluginID, pluginQuery, statusFilter]);
  const installedPagination = usePagination(filteredPlugins.length, `${activeExtensionCategory}:${statusFilter}:${pluginQuery}`, 20);
  const paginatedPlugins = useMemo(
    () => filteredPlugins.slice(installedPagination.startIndex, installedPagination.endIndex),
    [filteredPlugins, installedPagination.endIndex, installedPagination.startIndex],
  );
  const hiddenPackageResults = Object.entries({ ...pluginUpdateDrafts, ...pluginDeleteDrafts }).filter(([pluginID, draft]) =>
    (draft.error || draft.result) && !paginatedPlugins.some(plugin => plugin.id === pluginID),
  );
  const filteredAvailablePlugins = useMemo(() => {
    const query = browseQuery.trim().toLocaleLowerCase(locale);
    return availablePlugins.filter(plugin => `${localizedPluginName(plugin, locale)} ${plugin.id}`.toLocaleLowerCase(locale).includes(query));
  }, [availablePlugins, browseQuery, locale]);
  const availablePagination = usePagination(filteredAvailablePlugins.length, browseQuery);
  const paginatedAvailablePlugins = useMemo(
    () => filteredAvailablePlugins.slice(availablePagination.startIndex, availablePagination.endIndex),
    [availablePagination.endIndex, availablePagination.startIndex, filteredAvailablePlugins],
  );
  useEffect(() => {
    setInstallPreviewResult({ ...emptyPermissionPreviewDraft(), key: installPreviewKey });
    return () => { installPreviewRequest.current += 1; };
  }, [installPreviewKey]);
  // A draft only covers the gap between a state change and the reloaded list. Once the
  // server reports the status the draft was holding, the descriptor owns both the status
  // and the restart flag again. A draft that still disagrees is kept, so a failed reload
  // cannot revert the row.
  useEffect(() => {
    setPluginStateDrafts((drafts) => {
      const settled = Object.keys(drafts).filter((pluginID) => {
        const status = drafts[pluginID].status;
        const plugin = plugins.find((item) => item.id === pluginID);
        return Boolean(status) && plugin !== undefined && pluginManagerLifecycleState(plugin).rawStatus === status;
      });
      if (settled.length === 0) return drafts;
      const next = { ...drafts };
      for (const pluginID of settled) next[pluginID] = { ...next[pluginID], status: undefined, restartRequired: false };
      return next;
    });
  }, [plugins]);
  const pluginStateDraft = (plugin: PluginDescriptor) => pluginStateDrafts[plugin.id] ?? {};
  const pluginUpdateDraft = (plugin: PluginDescriptor) => pluginUpdateDrafts[plugin.id] ?? { busy: false, error: "", result: "" };
  const pluginDeleteDraft = (plugin: PluginDescriptor) => pluginDeleteDrafts[plugin.id] ?? { busy: false, error: "", result: "" };
  const pluginRollbackDraft = (plugin: PluginDescriptor) => pluginRollbackDrafts[plugin.id] ?? { busy: false, error: "", result: "" };

  function selectManagerTab(tab: PluginManagerTabKey) {
    startTransition(() => {
      if (tab === "installed") setActiveExtensionCategory("all");
      setLocalActiveTab(tab);
      onActiveTabChange?.(tab);
    });
  }

  function prepareMarketplacePlugin(plugin: PluginDescriptor) {
    if (plugin.source === "built_in") {
      void updatePluginState(plugin, "enabled");
      return;
    }
    setInstallDraft(draft => ({
      ...draft, source: "url", packageFile: null, error: "", result: "",
      downloadURL: plugin.distribution?.download_url ?? "", checksumSHA256: plugin.distribution?.checksum_sha256 ?? "",
    }));
    setInstallOpen(true);
  }

  async function reloadPlugins() {
    try {
      await onReload?.();
    } catch {
      // The console reports load failures; an accepted mutation still stands.
    }
  }

  async function updatePluginState(plugin: PluginDescriptor, status: string) {
    if (status === "disabled" && isSystemPlugin(plugin)) return;
    const current = pluginStateDraft(plugin);
    // The row shows the requested status while the request is in flight; the catch below
    // restores the draft the click started from, so a rejected request rolls it back.
    setPluginStateDrafts((drafts) => ({
      ...drafts,
      [plugin.id]: { ...current, status, busy: true, error: "", restartRequired: false },
    }));
    try {
      const response = await adminFetch(api, `/api/admin/plugins/${encodeURIComponent(plugin.id)}/state`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("更新插件状态")));
      const payload = await response.json() as { data?: { status?: string; restart_required?: boolean } };
      setPluginStateDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: { status: payload.data?.status ?? status, busy: true, error: "", restartRequired: Boolean(payload.data?.restart_required) },
      }));
      // The row stays busy until the reloaded list arrives, so a second click cannot race
      // the refetch. A reload that fails leaves the draft in place rather than reverting.
      await reloadPlugins();
      setPluginStateDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: { ...(drafts[plugin.id] ?? {}), busy: false },
      }));
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setPluginStateDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: { ...current, busy: false, error: reason instanceof Error ? reason.message : tx("更新插件状态失败") },
      }));
    }
  }

  async function installPlugin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInstallDraft((draft) => ({ ...draft, busy: true, error: "", result: "" }));
    try {
      const response = await adminFetch(api, "/api/admin/plugins/install", {
        method: "POST",
        body: pluginInstallRequestBody(installDraft),
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("安装插件")));
      const payload = await response.json() as { data?: { plugin?: { id?: string }; restart_required?: boolean } };
      await reloadPlugins();
      const pluginID = payload.data?.plugin?.id ?? tx("插件");
      setInstallDraft((draft) => ({
        ...draft,
        busy: false,
        error: "",
        result: payload.data?.restart_required
          ? formatTranslationTemplate(tx("{plugin} 安装完成，重启后生效"), { plugin: pluginID })
          : formatTranslationTemplate(tx("{plugin} 安装完成"), { plugin: pluginID }),
      }));
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setInstallDraft((draft) => ({
        ...draft,
        busy: false,
        error: reason instanceof Error ? reason.message : tx("安装插件失败"),
        result: "",
      }));
    }
  }

  async function previewInstallPluginPermissions() {
    const request = ++installPreviewRequest.current;
    const setPreview = (draft: PluginPermissionDiffPreviewDraft) => {
      if (request === installPreviewRequest.current) setInstallPreviewResult({ ...draft, key: installPreviewKey });
    };
    setPreview({ busy: true, error: "", preview: null });
    try {
      const response = await adminFetch(api, "/api/admin/plugins/permission-diff", {
        method: "POST",
        body: JSON.stringify({
          download_url: installDraft.downloadURL,
          checksum_sha256: installDraft.checksumSHA256,
        }),
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("预览权限")));
      const payload = await response.json() as { data?: PluginPermissionDiffPreviewPayload };
      setPreview({ busy: false, error: "", preview: payload.data ?? null });
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setPreview({
        busy: false,
        error: reason instanceof Error ? reason.message : tx("权限预览失败"),
        preview: null,
      });
    }
  }

  async function updatePlugin(plugin: PluginDescriptor) {
    setPluginUpdateDrafts((drafts) => ({
      ...drafts,
      [plugin.id]: { ...(drafts[plugin.id] ?? { busy: false, error: "", result: "" }), busy: true, error: "", result: "" },
    }));
    try {
      const distribution = marketplaceByPluginID.get(plugin.id)?.plugin.distribution ?? plugin.distribution;
      const response = await adminFetch(api, `/api/admin/plugins/${encodeURIComponent(plugin.id)}/update`, {
        method: "POST",
        body: distribution?.download_url && distribution.checksum_sha256
          ? JSON.stringify({
            download_url: distribution.download_url,
            checksum_sha256: distribution.checksum_sha256,
            ...(distribution.signature_url ? { signature_url: distribution.signature_url } : {}),
            ...(distribution.signature_key_id ? { signature_key_id: distribution.signature_key_id } : {}),
          })
          : undefined,
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("更新插件包")));
      const payload = await response.json() as { data?: { plugin?: { version?: string; name?: string }; restart_required?: boolean } };
      await reloadPlugins();
      const label = payload.data?.plugin?.version ?? tx("插件");
      setPluginUpdateDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          busy: false,
          error: "",
          result: payload.data?.restart_required
            ? formatTranslationTemplate(tx("插件已更新至 {version}，重启后生效"), { version: label })
            : formatTranslationTemplate(tx("插件已更新至 {version}"), { version: label }),
        },
      }));
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setPluginUpdateDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          busy: false,
          error: reason instanceof Error ? reason.message : tx("更新插件失败"),
          result: "",
        },
      }));
    }
  }

  async function deletePlugin(plugin: PluginDescriptor) {
    const current = pluginDeleteDraft(plugin);
    setPluginDeleteDrafts((drafts) => ({
      ...drafts,
      [plugin.id]: { ...current, busy: true, error: "", result: "" },
    }));
    try {
      const response = await adminFetch(api, `/api/admin/plugin-packages/${encodeURIComponent(plugin.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("卸载插件")));
      const payload = await response.json() as { data?: { plugin_id?: string; restart_required?: boolean } };
      await reloadPlugins();
      const pluginID = payload.data?.plugin_id ?? plugin.id;
      setPluginDeleteDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          busy: false,
          error: "",
          result: payload.data?.restart_required
            ? formatTranslationTemplate(tx("插件 {plugin} 已卸载，重启后生效"), { plugin: pluginID })
            : formatTranslationTemplate(tx("插件 {plugin} 已卸载"), { plugin: pluginID }),
        },
      }));
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setPluginDeleteDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          ...current,
          busy: false,
          error: reason instanceof Error ? reason.message : tx("卸载插件失败"),
          result: "",
        },
      }));
    }
  }

  async function rollbackPlugin(plugin: PluginDescriptor) {
    const current = pluginRollbackDraft(plugin);
    setPluginRollbackDrafts((drafts) => ({
      ...drafts,
      [plugin.id]: { ...current, busy: true, error: "", result: "" },
    }));
    try {
      const response = await adminFetch(api, `/api/admin/plugins/${encodeURIComponent(plugin.id)}/rollback`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await readAdminError(response, tx("回滚插件")));
      const payload = await response.json() as { data?: { plugin?: { version?: string }; rollback_version?: string; restart_required?: boolean } };
      await reloadPlugins();
      const rollbackVersion = payload.data?.rollback_version ?? payload.data?.plugin?.version ?? plugin.version ?? plugin.id;
      setPluginRollbackDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          busy: false,
          error: "",
          result: payload.data?.restart_required
            ? formatTranslationTemplate(tx("插件已回滚至 {version}，重启后生效"), { version: rollbackVersion })
            : formatTranslationTemplate(tx("插件已回滚至 {version}"), { version: rollbackVersion }),
        },
      }));
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      setPluginRollbackDrafts((drafts) => ({
        ...drafts,
        [plugin.id]: {
          ...current,
          busy: false,
          error: reason instanceof Error ? reason.message : tx("回滚插件失败"),
          result: "",
        },
      }));
    }
  }

  const installedLifecycle = (plugin: PluginDescriptor) => pluginManagerDisplayState({
    plugin, marketplace: marketplaceByPluginID.get(plugin.id),
  });

  const moduleSelect = (
    <Select
      size="md"
      aria-label={tx("插件管理模块")}
      value={activeTab}
      onChange={(event) => selectManagerTab(event.target.value as PluginManagerTabKey)}
    >
      {pluginManagerTabs.map((tab) => (
        <option key={tab.key} value={tab.key}>{tx(tab.label)}</option>
      ))}
    </Select>
  );

  const managerToolbarActions = (
    <ActionBar className="plugin-toolbar-actions">
      {marketplaceWebsiteURL ? (
        <a className="secondary-button plugin-marketplace-link" href={marketplaceWebsiteURL} rel="noreferrer" target="_blank">
          <ExternalLink size={14} aria-hidden="true" />
          <span>{tx("插件市场")}</span>
        </a>
      ) : null}
      <Button variant="secondary" size="md" className="secondary-button plugin-local-install-button" onClick={() => setInstallOpen(true)} type="button">
        <Upload size={14} aria-hidden="true" />
        <span>{tx("安装本地插件")}</span>
      </Button>
      {onReload ? (
        <RefreshButton onClick={() => void reloadPlugins()} />
      ) : null}
    </ActionBar>
  );

  return (
    <div className="plugins-view">
      {activeTab === "installed" ? (
        <section className="list-card plugin-installed-section" aria-label={tx("已安装插件")} data-plugin-manager-section="registry">
          <FilterBar className="plugin-filter-bar list-card-toolbar">
            {moduleSelect}
            <Select
              size="md"
              aria-label={tx("插件类型")}
              value={activeExtensionCategory}
              onChange={(event) => setActiveExtensionCategory(event.target.value as "all" | PluginExtensionCategoryKey)}
            >
              <option value="all">{tx("全部类型")}</option>
              {pluginExtensionCategories.map((category) => (
                <option key={category.key} value={category.key}>{tx(category.label)}</option>
              ))}
            </Select>
            <Select
              size="md"
              aria-label={tx("插件状态筛选")}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as PluginStatusFilterKey)}
            >
              {pluginStatusFilters.map((filter) => (
                <option key={filter.key} value={filter.key}>{tx(filter.label)}</option>
              ))}
            </Select>
            <InputShell as="label" className="search-box plugin-search-field">
              <Search size={15} aria-hidden="true" />
              <Input
                size="md"
                aria-label={tx("搜索插件")}
                onChange={(event) => setPluginQuery(event.currentTarget.value)}
                placeholder={tx("搜索插件名称或 ID")}
                type="search"
                value={pluginQuery}
              />
            </InputShell>
            {managerToolbarActions}
          </FilterBar>
          {hiddenPackageResults.map(([pluginID, draft]) => (
            <div className="stacked-cell plugin-update-notice" key={pluginID}>
              <strong>{localizedPluginName(effectivePlugins.find((plugin) => plugin.id === pluginID), locale) || pluginID}</strong>
              {draft.error ? <Alert compact>{draft.error}</Alert> : null}
              {draft.result ? <Alert variant="success" compact>{draft.result}</Alert> : null}
            </div>
          ))}
          <DataTable
            label={tx("已安装插件")}
            rows={paginatedPlugins}
            rowKey={plugin => plugin.id}
            empty={<EmptyState compact icon={<PackageOpen size={20} />} title={tx(pluginQuery.trim() ? "没有匹配的插件" : "暂无插件")} />}
            pagination={filteredPlugins.length ? {
              pagination: { ...installedPagination, setPageSize: undefined },
              totalItems: filteredPlugins.length,
              alwaysVisible: true,
            } : undefined}
            columns={[
              {
                key: "name", header: tx("插件名称与描述"), cell: plugin => <>
                  <InstalledPluginTitle plugin={plugin} />
                  {pluginUpdateDraft(plugin).error && <Alert compact>{pluginUpdateDraft(plugin).error}</Alert>}
                  {pluginUpdateDraft(plugin).result && <Alert compact variant="success">{pluginUpdateDraft(plugin).result}</Alert>}
                  {pluginDeleteDraft(plugin).error && <Alert compact>{pluginDeleteDraft(plugin).error}</Alert>}
                  {pluginDeleteDraft(plugin).result && <Alert compact variant="success">{pluginDeleteDraft(plugin).result}</Alert>}
                </>,
              },
              {
                key: "source", header: tx("来源与版本"), cell: plugin => <div className="stacked-cell">
                  <span>{isSystemPlugin(plugin) ? tx("系统内置") : pluginSourceLabel(plugin.source)}</span>
                  {plugin.version && plugin.version !== "built-in" && <small>{plugin.version}</small>}
                </div>,
              },
              {
                key: "state", header: tx("状态"), cell: plugin => <InstalledPluginState
                  plugin={plugin} lifecycle={installedLifecycle(plugin)} draft={pluginStateDraft(plugin)} rollback={pluginRollbackDraft(plugin)}
                />,
              },
              {
                key: "actions", header: tx("操作"), align: "end", cell: plugin => {
                  const lifecycle = installedLifecycle(plugin);
                  return <ActionBar className="plugin-installed-actions" size="sm">
                    {onSelectPlugin ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => onSelectPlugin(plugin.id)} type="button">
                          <PackageOpen size={14} aria-hidden="true" />
                          <span>{tx("详情")}</span>
                        </Button>
                        {plugin.has_settings ? (
                          <Button variant="secondary" size="sm" onClick={() => onSelectPlugin(plugin.id, "settings")} type="button">
                            <Settings2 size={14} aria-hidden="true" />
                            <span>{tx("设置")}</span>
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                    <PluginLifecycleActions
                      draft={pluginStateDraft(plugin)}
                      lifecycle={lifecycle}
                      onRollback={rollbackPlugin}
                      onUpdate={updatePluginState}
                      plugin={plugin}
                      rollbackDraft={pluginRollbackDraft(plugin)}
                    />
                    {lifecycle.actions.update.available && (
                      <Button variant="secondary" size="sm" disabled={pluginUpdateDraft(plugin).busy} onClick={() => updatePlugin(plugin)} type="button">
                        <Download size={14} aria-hidden="true" />
                        <span>{tx(pluginUpdateDraft(plugin).busy ? "更新中" : "更新")}</span>
                      </Button>
                    )}
                    {lifecycle.actions.uninstall.available ? (
                      <PluginDeleteControl
                        plugin={plugin}
                        draft={pluginDeleteDraft(plugin)}
                        onDelete={deletePlugin}
                      />
                    ) : null}
                  </ActionBar>;
                },
              },
            ]}
          />
        </section>
      ) : null}


      {activeTab === "install" ? (
        <section className="list-card plugin-installed-section" data-plugin-manager-section="browse">
          <FilterBar className="plugin-filter-bar list-card-toolbar">
            {moduleSelect}
            {availablePlugins.length > 0 && (
              <InputShell as="label" className="search-box plugin-search-field">
                <Search size={15} aria-hidden="true" />
                <Input size="md" aria-label={tx("搜索插件")} placeholder={tx("搜索插件名称或 ID")} type="search" value={browseQuery} onChange={event => setBrowseQuery(event.target.value)} />
              </InputShell>
            )}
            {managerToolbarActions}
          </FilterBar>
          <div className="section-body">
            {filteredAvailablePlugins.length === 0 ? (
              <EmptyState
                icon={<PackageOpen size={20} />}
                title={tx(availablePlugins.length ? "没有匹配的插件" : "暂无可安装插件")}
                description={availablePlugins.length ? undefined : data.pluginMarketplaceError
                  ? tx("插件市场目录暂时无法加载。")
                  : !marketplaceConfigured
                    ? tx("尚未配置插件市场地址，配置后即可在线浏览与安装插件。")
                    : undefined}
                action={!availablePlugins.length && !marketplaceConfigured && onOpenMarketplaceSettings
                  ? <Button variant="secondary" onClick={onOpenMarketplaceSettings}>{tx("前往基础设置")}</Button>
                  : undefined}
              />
            ) : (
              <div className="plugin-installed-list">
                {paginatedAvailablePlugins.map((plugin) => (
                  <article className="plugin-installed-row plugin-browse-row" key={plugin.id}>
                    <div className="plugin-installed-main">
                      <InstalledPluginTitle plugin={plugin} />
                      <div className="plugin-installed-state"><StatusPill status="unknown" label={tx("未安装")} /></div>
                    </div>
                    <div className="plugin-installed-actions">
                      {onSelectPlugin ? (
                        <Button variant="secondary" size="sm" onClick={() => onSelectPlugin(plugin.id)} type="button">
                          <PackageOpen size={14} aria-hidden="true" /><span>{tx("详情")}</span>
                        </Button>
                      ) : null}
                      {plugin.source === "built_in" || pluginManagerDistributionReady(plugin) ? (
                        <Button variant="primary" size="sm"
                          className="primary-button compact-button"
                          disabled={installDraft.busy}
                          onClick={() => prepareMarketplacePlugin(plugin)}
                          type="button"
                        >
                          <Download size={14} aria-hidden="true" /><span>{tx(plugin.source === "built_in" ? "安装" : "准备安装")}</span>
                        </Button>
                      ) : null}
                    </div>
                  </article>
                ))}
                <PaginationControls pagination={availablePagination} totalItems={filteredAvailablePlugins.length} />
              </div>
            )}
          </div>
        </section>
      ) : null}
      {installOpen && (
        <PluginInstallDialog
          draft={installDraft}
          onClose={() => setInstallOpen(false)}
          onInstall={installPlugin}
          onPermissionPreview={previewInstallPluginPermissions}
          permissionPreviewDraft={installPermissionPreview}
          setDraft={setInstallDraft}
        />
      )}
    </div>
  );
}

function pluginExtensionCategory(plugin: PluginDescriptor): PluginExtensionCategoryKey {
  const categories = new Set(plugin.marketplace?.categories?.map((category) => category.trim().toLowerCase()) ?? []);
  if (categories.has("provider") || categories.has("provider_integration")) return "provider";
  if (categories.has("request_pipeline") || categories.has("gateway_chain")) return "chain";
  if (categories.has("ui_template") || categories.has("admin_ui") || categories.has("sim")) return "ui";
  if (plugin.category === "provider_integration" || plugin.kinds.includes("provider")) return "provider";
  if (plugin.category === "request_pipeline" || plugin.placements.includes("gateway_chain")) return "chain";
  if (plugin.category === "ui_template" || plugin.kinds.includes("sim") || plugin.kinds.includes("admin_ui") || plugin.placements.includes("presentation")) return "ui";
  return "jobs";
}

function pluginExtensionCategoryLabel(category: PluginExtensionCategoryKey) {
  return pluginExtensionCategories.find((item) => item.key === category)?.label ?? "自动化";
}

function pluginListSummary(plugin: PluginDescriptor) {
  if (isSystemPlugin(plugin)) {
    if (plugin.id === "tokenhub.admin.core-provider") return tx("提供 Provider 高级配置与资源级系统提示词转换。");
    if (plugin.id === "tokenhub.admin.plugin-ecosystem") return tx("提供插件生态概览、插件运行指标与路由扩展信息。");
  }
  const declared = plugin.summary?.trim() || plugin.description?.trim() || plugin.marketplace?.summary?.trim();
  const upstreamName = declared?.match(/^Connect TokenStation to (.+)\.$/i)?.[1];
  if (pluginExtensionCategory(plugin) === "provider" && upstreamName && languageLocale().startsWith("zh")) {
    return formatTranslationTemplate(tx("接入 {name} 上游模型服务。"), { name: upstreamName });
  }
  if (declared && declared !== plugin.name && declared !== plugin.id) return declared;
  const category = pluginExtensionCategory(plugin);
  if (category === "provider") return tx("连接并管理此模型服务。配置在 Provider 页面完成。");
  if (category === "chain") return tx("在请求处理流程中执行此插件提供的操作。");
  if (category === "ui") return tx("为 TokenStation 管理后台提供界面和布局能力。");
  return tx("在后台执行此插件提供的自动化任务。");
}

function isUnconfiguredAdapter(plugin: PluginDescriptor, lifecycle: PluginManagerDisplayState) {
  return plugin.source === "built_in" && pluginExtensionCategory(plugin) === "provider" && lifecycle.setupRequired;
}

function InstalledPluginTitle({ plugin }: { plugin: PluginDescriptor }) {
  const name = localizedPluginName(plugin, languageLocale());
  const category = pluginExtensionCategoryLabel(pluginExtensionCategory(plugin));
  const summary = pluginListSummary(plugin);
  return (
    <div className="stacked-cell">
      <strong title={plugin.id}>{name}</strong>
      <small><span>{tx(category)}</span> · <span>{summary}</span></small>
    </div>
  );
}

function InstalledPluginState({ plugin, lifecycle, draft, rollback }: {
  plugin: PluginDescriptor;
  lifecycle: PluginManagerDisplayState;
  draft: PluginStateDraft;
  rollback: PluginRollbackDraft;
}) {
  const unconfigured = isUnconfiguredAdapter(plugin, lifecycle);
  const showLifecycle = !unconfigured || !["enabled", "disabled"].includes(lifecycle.status);
  return (
    <>
      <div className="plugin-installed-state">
        {showLifecycle && <StatusPill status={lifecycle.pillStatus} label={tx(lifecycle.labelKey)} />}
        {unconfigured && <StatusPill status="unknown" label={tx("未配置")} />}
        {!unconfigured && lifecycle.setupRequired && <StatusPill status="warning" label={tx("待配置")} />}
        {lifecycle.inUse && <StatusPill status="active" label={tx("使用中")} />}
        {isSystemPlugin(plugin) && <small>{tx("系统核心组件不可禁用")}</small>}
        {(draft.restartRequired || lifecycle.restartRequired) && <small>{tx("需重启 TokenStation 服务")}</small>}
        {lifecycle.rollbackTarget && <small>{formatTranslationTemplate(tx("回滚目标：{target}"), { target: tx(lifecycle.rollbackTargetLabelKey) })}</small>}
        {lifecycle.rollbackAvailable && lifecycle.rollbackVersion && <small>{formatTranslationTemplate(tx("回滚版本：{version}"), { version: lifecycle.rollbackVersion })}</small>}
      </div>
      {draft.error && <Alert compact>{draft.error}</Alert>}
      {rollback.error && <Alert compact>{rollback.error}</Alert>}
      {rollback.result && <Alert compact variant="success">{rollback.result}</Alert>}
    </>
  );
}

function pluginSourceLabel(source: string) {
  if (source === "built_in") return tx("内置");
  if (source === "marketplace") return tx("插件市场");
  if (source === "local_file") return tx("本地文件");
  return source;
}

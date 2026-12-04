import { Button } from "@/components/ui";
import { Power, PowerOff, RotateCcw } from "lucide-react";
import { type PluginDescriptor } from "../core/types";
import { type PluginManagerDisplayState } from "../domain/plugin-manager";
import { tx } from "../i18n/runtime";

export type PluginStateDraft = {
  status?: string;
  busy?: boolean;
  error?: string;
  restartRequired?: boolean;
};

export type PluginDeleteDraft = {
  busy: boolean;
  error: string;
  result: string;
};

export type PluginRollbackDraft = {
  busy: boolean;
  error: string;
  result: string;
};

/**
 * Applies an in-flight lifecycle draft onto a descriptor so the row reflects the state
 * the admin just asked for. The API reports the status twice — top level and nested
 * under `lifecycle` — and `pluginManagerLifecycleState` lets the nested copy win, so
 * overriding only the top-level field leaves the draft invisible.
 */
export function pluginWithLifecycleDraft(plugin: PluginDescriptor, draft: PluginStateDraft): PluginDescriptor {
  if (!draft.status) return plugin;
  return {
    ...plugin,
    status: draft.status,
    lifecycle: plugin.lifecycle
      ? {
        ...plugin.lifecycle,
        status: draft.status,
        enabled: draft.status === "enabled",
        desired_enabled: draft.status === "enabled",
        restart_required: Boolean(draft.restartRequired),
      }
      : undefined,
  };
}

export function PluginLifecycleActions({
  plugin,
  lifecycle,
  draft,
  rollbackDraft,
  onRollback,
  onUpdate,
}: {
  plugin: PluginDescriptor;
  lifecycle: PluginManagerDisplayState;
  draft: PluginStateDraft;
  rollbackDraft: PluginRollbackDraft;
  onRollback: (plugin: PluginDescriptor) => void;
  onUpdate: (plugin: PluginDescriptor, status: string) => void;
}) {
  const nextStatus = lifecycle.nextStatus;
  return (
    <>
      {nextStatus ? (
        <Button
          variant="secondary" size="sm"
          disabled={Boolean(draft.busy)}
          onClick={() => onUpdate(plugin, nextStatus)}
          title={tx(nextStatus === "enabled" ? "启用插件" : "禁用插件")}
          type="button"
        >
          {nextStatus === "enabled" ? <Power size={14} /> : <PowerOff size={14} />}
          <span>{tx(draft.busy ? "更新中" : nextStatus === "enabled" ? "启用" : "禁用")}</span>
        </Button>
      ) : null}
      {lifecycle.actions.rollback.available ? (
        <Button
          variant="secondary" size="sm"
          disabled={rollbackDraft.busy}
          onClick={() => onRollback(plugin)}
          title={tx("回滚插件")}
          type="button"
        >
          <RotateCcw size={14} />
          <span>{tx(rollbackDraft.busy ? "回滚中" : "回滚")}</span>
        </Button>
      ) : null}
    </>
  );
}

export function PluginDeleteControl({
  plugin,
  draft,
  onDelete,
}: {
  plugin: PluginDescriptor;
  draft: PluginDeleteDraft;
  onDelete: (plugin: PluginDescriptor) => void;
}) {
  return (
    <Button variant="ghost" size="sm"
        className="text-button danger compact-button"
        disabled={draft.busy}
        onClick={() => onDelete(plugin)}
        title={tx("卸载插件")}
        type="button"
      >
        <span>{tx(draft.busy ? "卸载中" : "删除")}</span>
    </Button>
  );
}

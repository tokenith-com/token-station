import { Alert, Button } from "@/components/ui";
import { localizeBuiltinContribution } from "../i18n/builtin-admin-ui";
import { Play } from "lucide-react";
import { useState } from "react";
import { type AdminUIContribution, type ApiContext, type AppData } from "../core/types";
import { formatAdminUIValue } from "../domain/admin-ui-registry";
import { tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";

type SettingsPanelField = {
  name: string;
  type: "metric" | "text" | "code_viewer";
  label: string;
  source?: string;
  value?: string | number | boolean;
  format?: "compact" | "money_usd" | "number" | "percent" | string;
  help?: string;
};

type PanelState = {
  busy: boolean;
  error: string;
  result: string;
};

export function adminUISettingsPanels(contributions: AdminUIContribution[]) {
  return contributions
    .filter((contribution) => contribution.slot === "settings.panel"
      && !(contribution.plugin_id === "tokenhub.admin.plugin-ecosystem" && contribution.id === "runtime"))
    .map(contribution => localizeBuiltinContribution(contribution))
    .map((contribution) => ({ contribution, fields: settingsPanelFields(contribution) }))
    .filter((panel) => panel.fields.length > 0 || Boolean(panel.contribution.action));
}

export function AdminUISettingsPanels({ api, data, panels }: {
  api: ApiContext;
  data: AppData;
  panels: ReturnType<typeof adminUISettingsPanels>;
}) {
  const actionKeys = new Set((data.pluginActions ?? []).map((action) => pluginActionKey(action.plugin_id, action.action_id)));
  const [states, setStates] = useState<Record<string, PanelState>>({});

  if (panels.length === 0) return null;

  function stateFor(contribution: AdminUIContribution): PanelState {
    return states[settingsPanelKey(contribution)] ?? emptyPanelState();
  }

  function updateState(contribution: AdminUIContribution, patch: Partial<PanelState>) {
    setStates((current) => {
      const key = settingsPanelKey(contribution);
      return { ...current, [key]: { ...(current[key] ?? emptyPanelState()), ...patch } };
    });
  }

  async function runPanelAction(contribution: AdminUIContribution) {
    if (!contribution.action) return;
    updateState(contribution, { busy: true, error: "", result: "" });
    try {
      const resp = await adminFetch(api, `/api/admin/plugins/${encodeURIComponent(contribution.plugin_id)}/actions/${encodeURIComponent(contribution.action)}`, {
        method: "POST",
        body: JSON.stringify({ source: "settings.panel", contribution_id: contribution.id }),
      });
      if (!resp.ok) throw new Error(await readAdminError(resp, tx("插件面板执行失败")));
      const payload = await resp.json();
      updateState(contribution, { busy: false, result: JSON.stringify(redactSettingsPanelResult(payload), null, 2) });
    } catch (reason) {
      if (isAuthExpiredError(reason)) return;
      updateState(contribution, { busy: false, error: reason instanceof Error ? reason.message : tx("插件面板执行失败") });
    }
  }

  return (
    <div className="settings-plugin-panels">
      {panels.map(({ contribution, fields }) => {
        const state = stateFor(contribution);
        const metrics = fields.filter(field => field.type !== "code_viewer");
        const registered = !contribution.action || actionKeys.has(pluginActionKey(contribution.plugin_id, contribution.action));
        return (
          <article className="settings-plugin-panel" key={settingsPanelKey(contribution)}>
            <div className="settings-plugin-row">
              <div className="system-settings-plugin-panel-head">
                <h3>{contribution.title || contribution.id}</h3>
                <p>{contribution.plugin_id}</p>
              </div>
              {metrics.length > 0 && (
                <dl className="settings-plugin-metrics">
                  {metrics.map(field => (
                    <SettingsPanelFieldView data={data} field={field} key={field.name} />
                  ))}
                </dl>
              )}
              {contribution.action && (
                <Button variant="secondary" disabled={state.busy || !registered} onClick={() => void runPanelAction(contribution)} type="button">
                  <Play size={14} />
                  {tx(state.busy ? "执行中" : "执行插件面板")}
                </Button>
              )}
            </div>
            {fields.filter(field => field.type === "code_viewer").map(field => (
              <div className="settings-plugin-code" key={field.name}>
                <span>{field.label}</span>
                <pre>{settingsPanelFieldValue(data, field)}</pre>
              </div>
            ))}
            {!registered && <Alert compact>{tx("该插件动作尚未注册。")}</Alert>}
            {state.error && <Alert compact>{state.error}</Alert>}
            {state.result && <pre className="plugin-action-result">{state.result}</pre>}
          </article>
        );
      })}
    </div>
  );
}

function SettingsPanelFieldView({ data, field }: { data: AppData; field: SettingsPanelField }) {
  return (
    <div>
      <dt>{field.label}</dt>
      <dd>{settingsPanelFieldValue(data, field)}</dd>
      {field.help && <dd className="settings-plugin-help">{field.help}</dd>}
    </div>
  );
}

export function settingsPanelFields(contribution: AdminUIContribution): SettingsPanelField[] {
  const rawFields = contribution.schema?.fields;
  if (!Array.isArray(rawFields)) return [];
  return rawFields.flatMap((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const field = raw as Record<string, unknown>;
    const type = settingsPanelFieldType(schemaString(field.type));
    const name = schemaString(field.name);
    if (!type || !name) return [];
    return [{
      name,
      type,
      label: schemaString(field.label) || name,
      source: schemaString(field.source),
      value: schemaScalar(field.value),
      format: schemaString(field.format),
      help: schemaString(field.help),
    }];
  });
}

export function settingsPanelFieldValue(data: AppData, field: SettingsPanelField) {
  const rawValue = field.value ?? settingsPanelSourceValue(data, field.source);
  return formatAdminUIValue(rawValue, field);
}

function settingsPanelFieldType(type: string): SettingsPanelField["type"] | "" {
  switch (type) {
    case "metric":
    case "text":
    case "code_viewer":
      return type;
    default:
      return "";
  }
}

function settingsPanelSourceValue(data: AppData, source?: string) {
  if (!source) return undefined;
  const segments = source.split(".").map((segment) => segment.trim()).filter(Boolean);
  let current: unknown = data;
  for (const segment of segments) {
    if (segment === "length" && Array.isArray(current)) {
      current = current.length;
      continue;
    }
    if (Array.isArray(current) && arrayIndexPattern.test(segment)) {
      current = current[Number(segment)];
      continue;
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

const arrayIndexPattern = /^\d+$/;

function settingsPanelKey(contribution: AdminUIContribution) {
  return JSON.stringify([contribution.plugin_id, contribution.slot, contribution.id]);
}

function pluginActionKey(pluginID: string, actionID?: string) {
  return JSON.stringify([pluginID, actionID ?? ""]);
}

function emptyPanelState(): PanelState {
  return { busy: false, error: "", result: "" };
}

function redactSettingsPanelResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSettingsPanelResult);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) =>
    sensitiveSettingsPanelResultKey(key) ? [key, "[redacted]"] : [key, redactSettingsPanelResult(child)],
  ));
}

function sensitiveSettingsPanelResultKey(key: string) {
  const normalized = key.toLowerCase();
  return normalized.includes("token") || normalized.includes("secret") || normalized.includes("credential") || normalized.includes("api_key");
}

function schemaString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function schemaScalar(value: unknown) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined;
}

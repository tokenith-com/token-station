import type { APIKey, AuditEvent, BillingConnector, ModelRoute, Provider, ReconciliationRule, ReconciliationRun, RequestLog } from "../../../features/admin/core/types";
import { expect } from "@playwright/test";
import type { MockAPI, MockResponse } from "../network";
import { fixedTime, model, project, shellResponses, user } from "./shell";

export const consistencyProvider = {
  id: "consistency-provider", name: "UI Consistency Provider", type: "mock",
  priority: 1, status: "active", healthy: true,
} satisfies Provider;

const route = {
  id: "consistency-route", model_name: model.name, provider_id: consistencyProvider.id,
  provider_model: model.name, status: "active", priority: 1, weight: 100,
} satisfies ModelRoute;

const request = {
  id: "consistency-log", request_id: "consistency-request", project_id: project.id,
  api_key_id: "consistency-key", model: model.name, provider_id: consistencyProvider.id, status_code: 200, latency_ms: 42, created_at: fixedTime,
} satisfies RequestLog;

export type ConsistencyView = "overview" | "notification-channels" | "identity-providers" | "models" | "routes" | "providers" | "projects" | "api-keys" | "billing" |
  "recharge-settings" | "balance-recharge" | "users" | "role-configs" | "audit" | "settings" | "playground" |
  "plugins" | "customer-reconciliation" | "security-policies" | "database-status" | "settlement-settings";

export function installConsistencyReads(
  api: MockAPI,
  view: ConsistencyView | ConsistencyView[],
  manifest?: () => MockResponse | Promise<MockResponse>,
) {
  const views = Array.isArray(view) ? view : [view];
  const has = (...keys: ConsistencyView[]) => keys.some(key => views.includes(key));
  const reads = (paths: string[]) => {
    for (const path of paths) api.respond("GET", "/api/admin/" + path, { data: [] });
  };

  if (has("models", "routes", "providers")) {
    const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, providers: [consistencyProvider] });
    api.replaceResponse("GET", "/api/admin/provider-models", {
      data: [{ id: "consistency-inventory", provider_id: consistencyProvider.id, upstream_model: model.name, status: "active" }],
    });
    api.respond("GET", "/api/admin/providers", { data: [consistencyProvider] });
    api.respond("GET", "/api/admin/routing-rules", { data: [route] });
    reads(["provider-catalog"]);
  } else if (has("settings")) {
    reads(["providers"]);
  }

  // Admins load the user directory on the request log for the account filter.
  if (has("audit")) api.respond("GET", "/api/admin/users", { data: [user] });

  if (has("overview", "providers", "audit", "projects")) {
    api.define("GET", "/api/admin/audit/requests", () => ({ json: {
      data: [request],
      pagination: { page: 1, page_size: 20, total: 21, total_pages: 2 },
      summary: { all: 21, ok: 21, error: 0, average_latency_ms: 42 },
    } }), query => expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "20", status: "all", q: "" }));
  }

  if (has("models", "routes", "providers", "plugins")) reads(["provider-adapters"]);
  if (has("overview", "models", "routes", "providers", "settings", "plugins")) {
    reads(["plugins", "plugin-actions"]);
    api.define("GET", "/api/admin/plugin-ui-manifest", manifest ?? (() => ({ json: { data: [] } })));
  }
  if (has("overview", "routes", "providers", "settings", "plugins")) reads(["plugin-background-jobs"]);
  if (has("overview", "settings", "plugins")) {
    api.respond("GET", "/api/admin/plugin-marketplace", { data: { available: true, plugins: [] } });
    api.respond("GET", "/api/admin/plugin-chain", { data: { hooks: [] } });
  }
  if (has("overview")) reads(["usage/timeseries", "resources/announcements"]);
  if (has("providers")) reads(["provider-resources", "providers/monitoring"]);
  if (has("audit")) {
    api.respond("GET", "/api/admin/audit/events", { data: [{
      id: "fixture-audit-event", actor_name: "Fixture Operator", action: "update",
      resource_id: project.id, resource_type: "project", status: "ok", created_at: fixedTime,
    } satisfies AuditEvent] });
  } else if (has("providers")) reads(["audit/events"]);

  if (has("users", "api-keys", "projects")) {
    api.respond("GET", "/api/admin/users", { data: [user] });
    reads(["resources/teams"]);
  }
  if (has("audit", "api-keys")) {
    api.respond("GET", "/api/admin/api-keys", { data: [{
      id: "consistency-key", project_id: project.id, owner_user_id: user.id, name: "Synthetic Consistency Key",
      status: "active", key_prefix: "sk_fixture", key_suffix: "1234", allowed_models: [], limits: {},
    }] });
  }
  if (has("api-keys", "projects")) reads(["resources/project-members"]);
  if (has("projects")) reads(["resources/cost-centers", "resources/quota-policies", "approvals"]);
  if (has("audit")) api.respond("GET", "/api/admin/audit/requests/" + request.request_id, { log: request, attempts: [], usage: [] });

  if (has("users", "role-configs", "settings")) {
    api.respond("GET", "/api/admin/resources/role-configs", { data: [{
      id: "consistency-role", name: "Consistency Role", status: "active", fields: { role_key: "user", assignable: true },
    }] });
  }
  if (has("settings", "identity-providers")) reads(["resources/identity-providers"]);
  if (has("notification-channels")) reads(["resources/notification-channels"]);
  if (has("settings", "plugins")) {
    api.respond("GET", "/api/admin/resources/settings", { data: [{
      id: "consistency-settings", name: "Gateway", status: "active", fields: { public_base_url: "https://gateway.example.test/v1" },
    }] });
  }
  if (has("customer-reconciliation")) {
    reads(["customer-reconciliation/jobs"]);
    api.respond("GET", "/api/admin/customer-reconciliation/customers", { data: [{
      id: "consistency-customer", name: "Consistency Customer", project_id: project.id, project_name: project.name,
    }] });
  }
  if (has("security-policies")) reads(["resources/security-policies"]);
  if (has("database-status")) {
    api.respond("GET", "/api/admin/system/db-status", { database_type: "sqlite", is_docker: false, connection_ok: true });
    api.respond("GET", "/api/admin/system/schema-status", { ready: true, schema_version: 1 });
  }
  if (has("settlement-settings")) {
    const path = "/api/admin/team-wallet/exchange-rate";
    api.respond("GET", path, { usd_to_cny: "7.123456", configured: true, paid_calls_enabled: true });
    api.define("GET", path + "/history", () => ({ json: { entries: [], total: 0, limit: 50, offset: 0 } }),
      query => expect(Object.fromEntries(query)).toEqual({ limit: "50", offset: "0" }));
  }
  if (has("playground")) {
    const models = [{ ...model, supported_parameters: ["temperature", "top_p", "response_format"] }];
    const overview = shellResponses().get("GET /api/admin/overview") as Record<string, unknown>;
    api.replaceResponse("GET", "/api/admin/overview", { ...overview, providers: [consistencyProvider], models });
    api.replaceResponse("GET", "/api/admin/models", { data: models });
    api.respond("GET", "/api/admin/providers", { data: [consistencyProvider] });
    api.respond("GET", "/api/admin/routing-rules", { data: [route] });
    api.define("GET", "/api/admin/api-keys", () => ({ json: { data: [{
      id: "playground-key", project_id: project.id, owner_user_id: user.id, name: "Consistency Playground Key",
      status: "active", key_prefix: "sk_fixture", key_suffix: "1234",
    }] } }), query => expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "1000", limit: "1000" }));
  }
  if (has("recharge-settings", "balance-recharge")) {
    const plans = [{ id: "consistency-plan", name: "Standard", amount_fen: 1000, disabled: false }];
    if (has("recharge-settings")) {
      api.respond("GET", "/api/admin/recharge/settings", { plans, custom_enabled: true, min_fen: 100, max_fen: 500000 });
    } else {
      api.respond("GET", "/api/admin/consumer/wallet", { balance_fen: 100, available_fen: 100 });
      api.respond("GET", "/api/admin/wallet", { balance_micros: 1000000, available_micros: 1000000 });
      api.respond("GET", "/api/admin/recharge/plans", { data: plans, channels: ["alipay"] });
      api.define("GET", "/api/admin/recharge/orders", () => ({ json: { data: [], total: 0 } }),
        query => expect(Object.fromEntries(query)).toEqual({ limit: "10", offset: "0" }));
    }
  }
}

export const consistencyTeam = { id: "consistency-team", name: "Consistency Team", status: "active" };
export const consistencyLeader = { ...user, role: "team_leader", team_id: consistencyTeam.id };

export function installTeamTableReads(api: MockAPI, view: "users" | "teams") {
  const teams = view === "teams" ? Array.from({ length: 11 }, (_, index) => ({
    ...consistencyTeam, id: index === 0 ? consistencyTeam.id : `team-${index + 1}`, name: `Consistency Team ${index + 1}`,
  })) : [consistencyTeam];
  const members = Array.from({ length: 11 }, (_, index) => ({
    ...user, id: `member-${index + 1}`, name: `Consistency Member ${index + 1}`,
    role: "user", team_id: consistencyTeam.id,
  }));
  api.respond("GET", "/api/admin/users", { data: members });
  api.respond("GET", "/api/admin/resources/teams", { data: teams });
  api.respond("GET", `/api/admin/teams/${consistencyTeam.id}/wallet`, {
    wallet: { team_id: consistencyTeam.id, balance_micros: 0 }, currency: "USD", paid_calls_enabled: false,
  });
  for (const kind of view === "teams" ? ["cost-centers"] : ["project-members", "role-configs"]) {
    api.respond("GET", `/api/admin/resources/${kind}`, { data: [] });
  }
}

export function installPersonalKeyReads(api: MockAPI) {
  const keys: APIKey[] = Array.from({ length: 11 }, (_, index) => ({
    id: `key-${index + 1}`, project_id: project.id, owner_user_id: user.id, name: `Personal Key ${index + 1}`,
    status: "active", key_prefix: "sk_fixture", key_suffix: "1234", allowed_models: [], limits: {},
  }));
  api.define("GET", "/api/admin/api-keys", () => ({ json: { data: keys } }),
    query => expect(Object.fromEntries(query)).toEqual({ page: "1", page_size: "1000", limit: "1000" }));
  api.respond("GET", "/api/admin/resources/project-members", { data: [] });
}

const connector = {
  id: "mock-connector", name: "Consistency Connector", type: "newapi", status: "active",
  base_url: "https://connector.example.test", schedule_interval_minutes: 0,
  credentials_configured: true, created_at: fixedTime, updated_at: fixedTime,
} satisfies BillingConnector;

const matching = {
  connector_id: connector.id, connector_type: connector.type, provider_id: "mock-provider",
  granularity: "day", match_dimensions: [], currency: "USD", usd_exchange_rate: "1",
  amount_tolerance: "0", ratio_tolerance: "0", time_window_minutes: 0, billing_delay_minutes: 0,
  timezone: "UTC", rule_hash: "synthetic-rule",
} as const satisfies Pick<ReconciliationRule,
  "connector_id" | "connector_type" | "provider_id" | "granularity" | "match_dimensions" | "currency" |
  "usd_exchange_rate" | "amount_tolerance" | "ratio_tolerance" | "time_window_minutes" |
  "billing_delay_minutes" | "timezone" | "rule_hash">;

const rules: ReconciliationRule[] = Array.from({ length: 11 }, (_, index) => ({
  ...matching, id: `rule-${index + 1}`, name: `Consistency Rule ${index + 1}`, status: "active", schedule_interval_minutes: 0,
  version: 1, created_at: fixedTime, updated_at: fixedTime,
}));

const runs: ReconciliationRun[] = rules.map(rule => ({
  ...matching, id: `run-${rule.id}`, rule_id: rule.id, trigger: "manual", status: "succeeded",
  period_start: fixedTime, period_end: fixedTime, currency: "USD", rule_version: 1,
  input_hash: "synthetic-input", provider_record_count: 51, tokenhub_record_count: 51,
  matched_count: 51, provider_only_count: 0, tokenhub_only_count: 0, amount_mismatch_count: 0,
  provider_amount: "1", tokenhub_amount: "1", difference_amount: "0", created_by: user.id, started_at: fixedTime,
}));

export function installBillingReconciliationReads(api: MockAPI) {
  api.replaceResponse("GET", "/api/admin/billing/connectors", { data: [connector] });
  api.replaceResponse("GET", "/api/admin/billing/reconciliation-rules", { data: rules });
  api.replaceResponse("GET", "/api/admin/billing/reconciliations", { data: runs });
  const run = runs[0];
  api.define("GET", `/api/admin/billing/reconciliations/${run.id}`, ({ query }) => {
    const offset = Number(query.get("offset"));
    const items = Array.from({ length: offset === 0 ? 50 : 1 }, (_, index) => ({
      id: `detail-${offset + index}`, run_id: run.id, match_key: `match-${offset + index}`, status: "matched",
      bucket_start: fixedTime, bucket_end: fixedTime, currency: "USD", provider_amount: "1", tokenhub_amount: "1",
      difference_amount: "0", difference_ratio: "0", possible_reason: "", provider_record_ids: [], tokenhub_record_ids: [],
    }));
    return { json: { run, items, total: 51, limit: 50, offset } };
  }, query => {
    expect(query.size).toBe(2);
    expect(query.get("limit")).toBe("50");
    expect(["0", "50"]).toContain(query.get("offset"));
  });
}

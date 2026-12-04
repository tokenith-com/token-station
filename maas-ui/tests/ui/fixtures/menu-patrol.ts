import { expect } from "@playwright/test";
import type { AdminUser } from "../../../features/admin/core/types";
import type { MockAPI } from "../network";
import { usageReport } from "./global-usage";
import { fixedTime } from "./shell";

export function installMenuPatrolReads(api: MockAPI, user: AdminUser, keys: unknown[] = []) {
  const prefix = "/api/admin/";
  for (const path of [
    "providers", "provider-resources", "routing-rules", "provider-catalog", "provider-adapters", "providers/monitoring",
    "plugins", "plugin-ui-manifest", "plugin-actions", "plugin-background-jobs",
    "usage/timeseries", "usage/daily", "audit/events", "alerts", "alert-deliveries", "approvals", "sqlite/backups",
    "resources/announcements", "resources/project-members", "resources/cost-centers", "resources/quota-policies",
    "resources/routing-policies", "resources/user-model-access", "resources/role-configs", "resources/identity-providers",
    "resources/reports", "resources/monitors", "resources/alert-rules", "resources/notification-channels", "resources/security-policies",
    "customer-reconciliation/jobs", "customer-reconciliation/customers",
  ]) api.respond("GET", prefix + path, { data: [] });

  api.respond("GET", prefix + "users", { data: [user] });
  api.respond("GET", prefix + "resources/teams", { data: user.team_id ? [{ id: user.team_id, name: "Patrol team", status: "active" }] : [] });
  api.respond("GET", prefix + "resources/settings", { data: [{ id: "cfg_gateway", name: "Gateway", fields: {} }] });
  api.respond("GET", prefix + "plugin-marketplace", { data: { available: true, plugins: [] } });
  api.respond("GET", prefix + "plugin-chain", { data: { hooks: [] } });
  api.respond("GET", prefix + "guardrail-policies", { data: [] });
  api.respond("GET", prefix + "system/db-status", { database_type: "sqlite", is_docker: false, connection_ok: true });
  api.respond("GET", prefix + "system/schema-status", { ready: true, schema_version: 1 });
  api.respond("GET", prefix + "team-wallet/exchange-rate", { configured: false, usd_to_cny: "", paid_calls_enabled: false });
  api.respond("GET", prefix + "wallet", { balance_micros: 1000000, available_micros: 1000000 });
  api.respond("GET", prefix + "consumer/wallet", { balance_fen: 100, available_fen: 100 });
  api.respond("GET", prefix + "recharge/plans", { data: [{ id: "patrol-plan", amount_fen: 1000 }], channels: ["alipay"] });
  if (user.team_id) {
    const walletPath = prefix + `teams/${user.team_id}/wallet`;
    api.respond("GET", walletPath, {
      wallet: { team_id: user.team_id, balance_micros: 0 }, currency: "USD", paid_calls_enabled: false,
    });
    api.define("GET", walletPath + "/ledger", () => ({
      json: { entries: [], total: 0, limit: 20, offset: 0, currency: "USD" },
    }), query => expect(Object.fromEntries(query)).toEqual({ limit: "20", offset: "0" }));
  }

  api.define("GET", prefix + "api-keys", () => ({ json: { data: keys } }), query => {
    if (query.size) {
      expect(query.get("page")).toBe("1");
      expect(query.get("page_size")).toBeTruthy();
    }
  });
  api.define("GET", prefix + "audit/requests", () => ({ json: {
    data: [], pagination: { page: 1, page_size: 20, total: 0, total_pages: 0 },
    summary: { all: 0, ok: 0, error: 0, average_latency_ms: 0 },
  } }), query => expect(query.get("status")).toBe("all"));
  api.define("GET", prefix + "usage/report", ({ query }) => {
    const range = query.get("range");
    if (range !== "all" && range !== "today" && range !== "7d" && range !== "30d") throw new Error("Unexpected usage period");
    return { json: usageReport(range, true) };
  }, query => expect(query.size).toBe(1));

  for (const path of ["recharge/orders", "wallet/usage", "team-wallet/exchange-rate/history"]) {
    api.define("GET", prefix + path, () => ({ json: { data: [], entries: [], total: 0, updated_at: fixedTime } }), query => {
      expect(query.get("limit")).toBeTruthy();
      expect(query.get("offset")).toBe("0");
    });
  }
}

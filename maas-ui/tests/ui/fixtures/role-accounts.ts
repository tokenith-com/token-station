import type { AdminUser } from "../../../features/admin/core/types";
import { user } from "./shell";

export const securityOperator: AdminUser = {
  id: "usr_ui_security", username: "patrol-security", name: "Security Patrol",
  email: "patrol-security@example.test", role: "security_admin", status: "active",
};

export const teamOperator: AdminUser = {
  id: "usr_ui_team_lead", username: "patrol-team-lead", name: "Team Patrol",
  email: "patrol-team-lead@example.test", role: "team_leader", status: "active", team_id: "team_role_patrol",
};

function personalOperator(role: "user" | "consumer"): AdminUser {
  return {
    id: `usr_ui_${role}`, username: `patrol-${role}`, name: `Patrol ${role}`,
    email: `patrol-${role}@example.test`, role, status: "active",
  };
}

export const ordinaryOperator = personalOperator("user");
export const consumerOperator = personalOperator("consumer");
export const personalOperators = [ordinaryOperator, consumerOperator];
export const allOperators: AdminUser[] = [user, securityOperator, teamOperator, ...personalOperators];

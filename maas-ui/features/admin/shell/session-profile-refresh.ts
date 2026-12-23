import { backendRequest } from "../core/api-client";
import { clearSavedSession, readSavedSession, saveSession, type SavedSession } from "../core/session";
import type { AdminUser } from "../core/types";

type ProfileResult = { kind: "refreshed"; user: AdminUser } | { kind: "unauthorized" } | { kind: "fallback" };

// Check ownership at the point of use, including for late 401s and timeouts.
export function applySessionProfile(saved: SavedSession, result: ProfileResult): SavedSession | null {
  const current = readSavedSession();
  if (!current || current.baseURL !== saved.baseURL || current.token !== saved.token || current.user.id !== saved.user.id) return null;
  if (result.kind === "unauthorized") {
    clearSavedSession();
    return null;
  }
  if (result.kind === "fallback") return current;
  const refreshed = { ...current, user: result.user };
  saveSession(refreshed);
  return refreshed;
}

async function readProfile(saved: SavedSession, signal: AbortSignal): Promise<ProfileResult> {
  // adminFetch broadcasts a 401 immediately. Bootstrap must check session ownership first.
  const response = await backendRequest("/api/admin/auth/me", {
    headers: { authorization: `Bearer ${saved.token}` }, signal,
  });
  if (response.status === 401) return { kind: "unauthorized" };
  if (!response.ok || signal.aborted) return { kind: "fallback" };
  const { user } = await response.json() as { user?: AdminUser };
  if (!user || user.id !== saved.user.id || typeof user.role !== "string" || !user.role.trim()) return { kind: "fallback" };
  return { kind: "refreshed", user };
}

export async function refreshSessionProfile(saved: SavedSession, controller: AbortController): Promise<ProfileResult> {
  const { signal } = controller;
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  // Bound both headers and body even if the transport ignores cancellation.
  const aborted = new Promise<ProfileResult>(resolve => {
    signal.addEventListener("abort", () => resolve({ kind: "fallback" }), { once: true });
  });
  try {
    return await Promise.race([readProfile(saved, signal), aborted]);
  } catch {
    // A temporary outage or an unreadable profile does not invalidate the session.
    return { kind: "fallback" };
  } finally {
    window.clearTimeout(timeout);
  }
}

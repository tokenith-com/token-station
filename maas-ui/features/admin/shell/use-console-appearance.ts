import { useCallback, useEffect, useState } from "react";
import { appearanceFromServer, appearancePayload, readSavedAppearance, saveLocalAppearance } from "../core/appearance";
import { appearanceFrom, defaultAppearance, resolvedTheme, type Appearance } from "../domain/appearance";
import { readSavedSession, saveSession } from "../core/session";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";
import { tx } from "../i18n/runtime";
import type { ApiContext, AdminUser } from "../core/types";

type AppearanceContext = { api: ApiContext; user: AdminUser | null; onError: (message: string) => void };

function readAccountAppearance({ api, user, onError }: AppearanceContext, token: string, apply: (next: Appearance) => void) {
  const snapshot = appearanceFromServer(user?.appearance);
  // The session snapshot only paints the first frame. It was written at sign-in,
  // so a preset changed since then lives only on the account; always confirm it
  // rather than treating a stale snapshot as the final answer.
  if (snapshot) apply(snapshot);
  if (!user || !token) return;
  void adminFetch({ ...api, adminToken: token }, "/api/admin/auth/appearance")
    .then(async (response) => {
      if (!response.ok) return;
      const payload = await response.json() as { appearance?: { theme?: string; preset?: string; content_width?: string } };
      const fetched = appearanceFromServer(payload.appearance);
      // An account with no stored preference leaves the snapshot in place.
      if (fetched) apply(fetched);
    })
    .catch((reason) => {
      if (!isAuthExpiredError(reason)) onError(reason instanceof Error ? reason.message : tx("读取外观设置失败"));
    });
}

// Keep the stored session in step with the account so a reload paints the new
// choice immediately instead of flashing the appearance captured at sign-in.
function rememberAppearanceInSession(next: Appearance) {
  const saved = readSavedSession();
  if (!saved) return;
  saveSession({ ...saved, user: { ...saved.user, appearance: appearancePayload(next) } });
}

function writeAccountAppearance({ api, user, onError }: AppearanceContext, next: Appearance) {
  if (!user || !api.adminToken) return;
  void adminFetch(api, "/api/admin/auth/appearance", {
    method: "PUT",
    body: JSON.stringify(appearancePayload(next)),
  }).then(async (response) => {
    if (!response.ok) throw new Error(await readAdminError(response, tx("保存外观设置失败")));
    rememberAppearanceInSession(next);
  }).catch((reason) => {
    if (!isAuthExpiredError(reason)) onError(reason instanceof Error ? reason.message : tx("保存外观设置失败"));
  });
}

// Owns the console's appearance state so the shell stays a thin consumer:
// the browser copy paints the first frame, the account copy wins once signed in,
// and every change is mirrored onto <html> and back to the account.
export function useConsoleAppearance(context: AppearanceContext) {
  const [appearance, setAppearance] = useState<Appearance>(() => readSavedAppearance());
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const theme = resolvedTheme(appearance.theme, systemPrefersDark);

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemPrefersDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (appearance.preset === defaultAppearance.preset) delete root.dataset.accent;
    else root.dataset.accent = appearance.preset;
    root.dataset.contentWidth = appearance.contentWidth;
    saveLocalAppearance(appearance);
  }, [appearance, theme]);

  const update = useCallback((next: Appearance) => {
    const normalized = appearanceFrom(next);
    setAppearance(normalized);
    writeAccountAppearance({ ...context, api: { ...context.api } }, normalized);
  }, [context]);

  // The caller passes the session token explicitly: during bootstrap the state
  // update has not reached this closure yet.
  const syncFromUser = useCallback((user: AdminUser | null, token: string) => {
    readAccountAppearance({ ...context, user }, token, setAppearance);
  }, [context]);

  const toggleTheme = useCallback(() => {
    update({ ...appearance, theme: theme === "dark" ? "light" : "dark" });
  }, [appearance, theme, update]);

  return { appearance, theme, update, syncFromUser, toggleTheme };
}

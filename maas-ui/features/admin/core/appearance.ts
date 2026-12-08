import { appearanceFrom, defaultAppearance, type Appearance, type AppearanceTheme } from "../domain/appearance";

// Appearance is synced to the account, with a browser copy so the signed-out
// pages and the first paint can render without waiting for the session.
export const appearanceStorageKey = "tokenhub.admin.appearance";

// Resolve storage lazily: this module is also evaluated during server
// rendering, where `window` does not exist.
function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

// Console versions before appearance syncing stored only "light"/"dark" under
// this key. Keep honoring it so an existing choice is not silently lost.
export const legacyThemeStorageKey = "tokenhub.theme";

export function readSavedAppearance(storage?: Pick<Storage, "getItem"> | null): Appearance {
  const store = storage ?? browserStorage();
  if (!store) return defaultAppearance;
  try {
    const raw = store.getItem(appearanceStorageKey);
    if (raw) return appearanceFrom(JSON.parse(raw) as Partial<Appearance>);
    const legacyTheme = store.getItem(legacyThemeStorageKey);
    if (legacyTheme === "dark" || legacyTheme === "light") return { ...defaultAppearance, theme: legacyTheme };
    return defaultAppearance;
  } catch {
    return defaultAppearance;
  }
}

export function saveLocalAppearance(appearance: Appearance, storage?: Pick<Storage, "setItem"> | null) {
  const store = storage ?? browserStorage();
  if (!store) return;
  try {
    store.setItem(appearanceStorageKey, JSON.stringify(appearance));
    store.setItem(legacyThemeStorageKey, appearance.theme);
  } catch {
    // Storage can be unavailable (private mode); the server copy still applies.
  }
}

// The server only knows light/dark/system; it never stores the resolved value.
export function appearancePayload(appearance: Appearance) {
  return { theme: appearance.theme, preset: appearance.preset, content_width: appearance.contentWidth };
}

// An account record with no recognized field means "no preference yet"; it must
// not reset a browser-saved choice back to the product default.
export function appearanceFromServer(value: { theme?: string; preset?: string; content_width?: string } | null | undefined): Appearance | null {
  if (!value || !(value.theme || value.preset || value.content_width)) return null;
  return appearanceFrom({
    theme: value.theme as AppearanceTheme | undefined,
    preset: value.preset as Appearance["preset"] | undefined,
    contentWidth: value.content_width as Appearance["contentWidth"] | undefined,
  });
}

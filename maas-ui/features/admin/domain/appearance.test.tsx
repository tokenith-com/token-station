import { describe, expect, it, vi } from "vitest";
import { appearanceFrom, appearanceThemes, colorPresets, contentWidths, defaultAppearance, resolvedTheme } from "./appearance";

describe("appearance catalogue", () => {
  it("exposes ten presets, three themes and three widths", () => {
    expect(colorPresets).toHaveLength(10);
    expect(appearanceThemes.map(item => item.value)).toEqual(["light", "dark", "system"]);
    expect(contentWidths.map(item => item.value)).toEqual(["compact", "standard", "full"]);
    expect(colorPresets.map(item => item.value)).toContain(defaultAppearance.preset);
  });

  it("falls back to the default palette for unknown or missing values", () => {
    expect(appearanceFrom(null)).toEqual(defaultAppearance);
    expect(appearanceFrom({ theme: "neon" as never, preset: "chartreuse" as never, contentWidth: "huge" as never })).toEqual(defaultAppearance);
    expect(appearanceFrom({ theme: "dark" })).toEqual({ ...defaultAppearance, theme: "dark" });
  });

  it("resolves the system theme against the OS preference", () => {
    expect(resolvedTheme("light", true)).toBe("light");
    expect(resolvedTheme("dark", false)).toBe("dark");
    expect(resolvedTheme("system", true)).toBe("dark");
    expect(resolvedTheme("system", false)).toBe("light");
  });
});

describe("appearance storage", () => {
  const memory = (saved: string | null) => ({
    getItem: vi.fn(() => saved),
    setItem: vi.fn(),
  });

  it("reads a saved choice and ignores malformed JSON", async () => {
    const { readSavedAppearance, appearanceStorageKey } = await import("../core/appearance");
    expect(readSavedAppearance(memory(JSON.stringify({ theme: "dark", preset: "lake-view", contentWidth: "compact" })) as never)).toEqual({
      theme: "dark", preset: "lake-view", contentWidth: "compact",
    });
    expect(readSavedAppearance(memory("{not json") as never)).toEqual(defaultAppearance);
    expect(appearanceStorageKey).toBe("tokenhub.admin.appearance");
  });

  it("maps server snake_case fields and tolerates a missing record", async () => {
    const { appearanceFromServer, appearancePayload } = await import("../core/appearance");
    expect(appearanceFromServer({ theme: "system", preset: "rose-garden", content_width: "full" })).toEqual({
      theme: "system", preset: "rose-garden", contentWidth: "full",
    });
    expect(appearanceFromServer(null)).toBeNull();
    expect(appearancePayload({ theme: "dark", preset: "violet", contentWidth: "standard" })).toEqual({
      theme: "dark", preset: "violet", content_width: "standard",
    });
  });
});

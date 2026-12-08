// Console appearance preferences. The catalogue lives here so the shell, the
// account menu and the persistence layer agree on one set of allowed values;
// the matching CSS blocks live in app/styles/tokens.css.

export type AppearanceTheme = "light" | "dark" | "system";
export type ColorPreset =
  | "violet"
  | "ocean-breeze"
  | "lavender-dream"
  | "rose-garden"
  | "lake-view"
  | "forest-whisper"
  | "sunset-glow"
  | "underground"
  | "anthropic"
  | "simple-large";
export type ContentWidth = "compact" | "standard" | "full";

export type Appearance = {
  theme: AppearanceTheme;
  preset: ColorPreset;
  contentWidth: ContentWidth;
};

// The product palette. Violet is the default and also the fallback whenever a
// saved or server-provided value is missing or unrecognized.
export const defaultAppearance: Appearance = { theme: "light", preset: "violet", contentWidth: "standard" };

export const appearanceThemes: Array<{ value: AppearanceTheme; label: string }> = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];

// Swatch colors come from the preset token blocks in tokens.css; the catalogue
// only carries the identifier and the label.
export const colorPresets: Array<{ value: ColorPreset; label: string }> = [
  { value: "violet", label: "紫罗兰" },
  { value: "ocean-breeze", label: "海洋蓝" },
  { value: "lavender-dream", label: "薰衣草" },
  { value: "rose-garden", label: "玫瑰" },
  { value: "lake-view", label: "湖光" },
  { value: "forest-whisper", label: "森林" },
  { value: "sunset-glow", label: "落日" },
  { value: "underground", label: "苔绿" },
  { value: "anthropic", label: "陶土" },
  { value: "simple-large", label: "石墨" },
];

export const contentWidths: Array<{ value: ContentWidth; label: string; maxWidth: string }> = [
  { value: "compact", label: "紧凑", maxWidth: "1200px" },
  { value: "standard", label: "标准", maxWidth: "1520px" },
  { value: "full", label: "全宽", maxWidth: "100%" },
];

const themeValues = new Set(appearanceThemes.map(item => item.value));
const presetValues = new Set(colorPresets.map(item => item.value));
const widthValues = new Set(contentWidths.map(item => item.value));

export function appearanceFrom(value: Partial<Appearance> | null | undefined): Appearance {
  const theme = value?.theme && themeValues.has(value.theme) ? value.theme : defaultAppearance.theme;
  const preset = value?.preset && presetValues.has(value.preset) ? value.preset : defaultAppearance.preset;
  const contentWidth = value?.contentWidth && widthValues.has(value.contentWidth) ? value.contentWidth : defaultAppearance.contentWidth;
  return { theme, preset, contentWidth };
}

// "system" resolves against the OS preference; every other value is literal.
export function resolvedTheme(theme: AppearanceTheme, prefersDark: boolean): "light" | "dark" {
  return theme === "system" ? (prefersDark ? "dark" : "light") : theme;
}

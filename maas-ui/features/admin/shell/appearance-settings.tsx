import { Button, Modal, ModalFooter, UnstyledButton } from "@/components/ui";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import {
  appearanceThemes,
  colorPresets,
  contentWidths,
  defaultAppearance,
  type Appearance,
  type AppearanceTheme,
  type ColorPreset,
  type ContentWidth,
} from "../domain/appearance";
import { tx } from "../i18n/runtime";

const themeIcons: Record<AppearanceTheme, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

// Right-hand appearance drawer. Each option is a preview card with a corner
// check badge, so users compare previews instead of reading inline form
// controls. The caller receives one complete next value and persists it.
export function AppearanceDrawer({ open, appearance, onChange, onClose }: {
  open: boolean;
  appearance: Appearance;
  onChange: (next: Appearance) => void;
  onClose: () => void;
}) {
  const isDefault = appearance.theme === defaultAppearance.theme
    && appearance.preset === defaultAppearance.preset
    && appearance.contentWidth === defaultAppearance.contentWidth;

  return <Modal open={open} title={tx("外观设置")} placement="end" className="appearance-drawer" onClose={onClose}
    footer={<ModalFooter auxiliary={<Button variant="secondary" disabled={isDefault} onClick={() => onChange(defaultAppearance)} type="button">{tx("恢复默认")}</Button>} />}>
    <section className="appearance-section" aria-labelledby="appearance-theme-title">
      <h3 id="appearance-theme-title" className="appearance-section-title">{tx("主题")}</h3>
      <div className="appearance-grid appearance-grid-theme" role="radiogroup" aria-label={tx("主题")}>
        {appearanceThemes.map(item => {
          const Icon = themeIcons[item.value];
          const checked = appearance.theme === item.value;
          return <UnstyledButton key={item.value} type="button" role="radio" aria-checked={checked}
            aria-label={tx(item.label)} className="appearance-card"
            onClick={() => onChange({ ...appearance, theme: item.value })}>
            <span className="appearance-card-preview" data-preview="theme" data-theme-preview={item.value}>
              <span className="appearance-mode-chip"><Icon size={15} aria-hidden="true" /></span>
              {checked ? <Check className="appearance-check" size={14} aria-hidden="true" /> : null}
            </span>
            <span className="appearance-card-label">{tx(item.label)}</span>
          </UnstyledButton>;
        })}
      </div>
    </section>

    <section className="appearance-section" aria-labelledby="appearance-preset-title">
      <h3 id="appearance-preset-title" className="appearance-section-title">{tx("颜色预设")}</h3>
      <div className="appearance-grid appearance-grid-preset" role="radiogroup" aria-label={tx("颜色预设")}>
        {colorPresets.map(item => {
          const checked = appearance.preset === item.value;
          return <UnstyledButton key={item.value} type="button" role="radio" aria-checked={checked}
            aria-label={tx(item.label)} title={tx(item.label)} className="appearance-card"
            onClick={() => onChange({ ...appearance, preset: item.value as ColorPreset })}>
            <span className="appearance-card-preview" data-preview="preset">
              <span className="appearance-swatch" data-swatch-preset={item.value} />
              {checked ? <Check className="appearance-check" size={14} aria-hidden="true" /> : null}
            </span>
            <span className="appearance-card-label">{tx(item.label)}</span>
          </UnstyledButton>;
        })}
      </div>
    </section>

    <section className="appearance-section" aria-labelledby="appearance-width-title">
      <h3 id="appearance-width-title" className="appearance-section-title">{tx("内容宽度")}</h3>
      <div className="appearance-grid appearance-grid-width" role="radiogroup" aria-label={tx("内容宽度")}>
        {contentWidths.map(item => {
          const checked = appearance.contentWidth === item.value;
          return <UnstyledButton key={item.value} type="button" role="radio" aria-checked={checked}
            aria-label={tx(item.label)} className="appearance-card"
            onClick={() => onChange({ ...appearance, contentWidth: item.value as ContentWidth })}>
            <span className="appearance-card-preview" data-preview="width">
              <span className="appearance-width-mock" data-width-preview={item.value} aria-hidden="true">
                <span />
                <span />
              </span>
              {checked ? <Check className="appearance-check" size={14} aria-hidden="true" /> : null}
            </span>
            <span className="appearance-card-label">{tx(item.label)}</span>
          </UnstyledButton>;
        })}
      </div>
    </section>
  </Modal>;
}

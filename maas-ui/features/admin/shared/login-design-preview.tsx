"use client";
import { UnstyledButton } from "@/components/ui";
import { deploymentPath } from "@/lib/deployment-path";
import { Moon, Sun } from "lucide-react";
import { type ReactNode } from "react";
import { LoginAccountFooter } from "./auth";
import { LoginHero } from "./login-hero";
import { LanguageSelect } from "../i18n/language-switcher";
import { type AppLanguage, languageLocale, tx } from "../i18n/runtime";

export type LoginDesignPreviewProps = {
  theme: "light" | "dark";
  language: AppLanguage;
  onThemeToggle: () => void;
  onLanguageChange: (language: AppLanguage) => void;
  children: ReactNode;
};

const requests = [12400, 16800, 14200, 21800, 19600, 26400, 31200];
const models = [
  { name: "Claude Sonnet", share: 38 },
  { name: "GPT-4.1", share: 29 },
  { name: "DeepSeek V3", share: 21 },
  { name: "Gemini 2.5 Pro", share: 12 },
];
const estimatedCostUSD = 24.68;
const tokens = [
  [42, 19], [54, 24], [46, 21], [61, 27], [52, 25], [66, 29], [70, 30],
];

export function LoginDesignPreview({ theme, language, onThemeToggle, onLanguageChange, children }: LoginDesignPreviewProps) {
  const locale = languageLocale();
  const number = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: "percent" });
  const cost = new Intl.NumberFormat(locale, { style: "currency", currency: "USD" });
  const date = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" });
  const days = requests.map((_, index) => date.format(new Date(Date.UTC(2026, 5, index + 1))));
  const points = requests.map((value, index) => `${16 + index * 48},${134 - value / 300}`).join(" ");
  const themeLabel = theme === "dark" ? tx("切换到浅色模式") : tx("切换到深色模式");

  return (
    <div className="tc-login-preview" data-theme={theme} lang={language}>
      <header className="tc-login-preview-header">
        <div className="tc-login-preview-brand">
          <img src={deploymentPath("/brand/tokencube-logo.svg")} width="34" height="34" alt="" />
          <strong>TokenStation</strong>
        </div>
        <nav className="tc-login-preview-actions" aria-label={tx("界面设置")}>
          <LanguageSelect className="tc-login-preview-language" language={language} onChange={onLanguageChange} />
          <UnstyledButton type="button" className="tc-login-preview-theme" onClick={onThemeToggle} aria-label={themeLabel} title={themeLabel}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </UnstyledButton>
        </nav>
      </header>

      <main className="tc-login-preview-content">
        <section className="tc-login-preview-hero" aria-labelledby="tc-login-preview-title">
          <LoginHero />
          <div className="tc-login-preview-panel">{children}</div>
        </section>

        <section className="tc-login-preview-overview" aria-label={tx("示例数据 · 非真实业务用量")}>
          <div className="tc-login-preview-charts">
            <div className="tc-login-preview-insight">
              <div className="tc-login-preview-insight-copy">
                <h3>{tx("看清每一次调用的变化")}</h3>
                <p>{tx("从每日请求趋势了解业务节奏，发现用量高峰，让模型接入后的运行情况清晰可见。")}</p>
              </div>
              <article className="tc-login-preview-chart">
                <div className="tc-login-preview-chart-head"><h3>{tx("请求趋势")}</h3><span>{tx("近 7 天")}</span></div>
                <div className="tc-login-preview-metric">{number.format(requests.reduce((total, value) => total + value, 0))}<span>{tx("次请求")}</span></div>
                <svg className="tc-login-preview-line" viewBox="0 0 320 150" role="img" aria-label={tx("七天请求量示例，整体呈上升趋势")}>
                  {[30, 78, 126].map(y => <line className="tc-login-preview-gridline" key={y} x1="0" x2="320" y1={y} y2={y} />)}
                  <polygon className="tc-login-preview-line-area" points={`16,144 ${points} 304,144`} />
                  <polyline points={points} />
                  {requests.map((value, index) => <circle key={index} cx={16 + index * 48} cy={134 - value / 300} r="3"><title>{`${days[index]}: ${number.format(value)}`}</title></circle>)}
                </svg>
                <div className="tc-login-preview-axis">{days.map(day => <span key={day}>{day}</span>)}</div>
              </article>
            </div>
            <div className="tc-login-preview-insight">
              <div className="tc-login-preview-insight-copy">
                <h3>{tx("洞察模型使用分布")}</h3>
                <p>{tx("以调用占比呈现多模型使用格局，为模型选型、资源配置与接入策略提供数据参考。")}</p>
              </div>
              <article className="tc-login-preview-chart">
                <div className="tc-login-preview-chart-head"><h3>{tx("模型调用排行")}</h3><span>{tx("示例占比")}</span></div>
                <div className="tc-login-preview-ranking">
                  {models.map(model => (
                    <div key={model.name}>
                      <div className="tc-login-preview-ranking-label"><span>{model.name}</span><span>{percent.format(model.share / 100)}</span></div>
                      <div className="tc-login-preview-bar-track"><span style={{ width: `${model.share / 38 * 100}%` }} /></div>
                    </div>
                  ))}
                </div>
              </article>
            </div>
            <div className="tc-login-preview-insight">
              <div className="tc-login-preview-insight-copy">
                <h3>{tx("让每一枚 Token 有迹可循")}</h3>
                <p>{tx("区分输入与输出 Token，直观了解用量构成，为优化提示词、控制上下文和规划预算提供依据。")}</p>
              </div>
              <article className="tc-login-preview-chart">
                <div className="tc-login-preview-chart-head"><h3>{tx("Token 用量结构")}</h3><span>{tx("近 7 天")}</span></div>
                <div className="tc-login-preview-metric">{cost.format(estimatedCostUSD)}<span>{tx("估算成本")}</span></div>
                <div className="tc-login-preview-legend"><span><i />{tx("输入 Token")}</span><span><i />{tx("输出 Token")}</span></div>
                <div className="tc-login-preview-stacks" role="img" aria-label={tx("七天 Token 结构示例：输入约七成，输出约三成")}>
                  {tokens.map(([input, output], index) => (
                    <div className="tc-login-preview-stack-column" key={index}>
                      <div className="tc-login-preview-stack"><span className="tc-login-preview-output" style={{ height: `${output}%` }} /><span className="tc-login-preview-input" style={{ height: `${input}%` }} /></div>
                    </div>
                  ))}
                </div>
                <div className="tc-login-preview-axis">{days.map(day => <span key={day}>{day}</span>)}</div>
              </article>
            </div>
            <div className="tc-login-preview-insight">
              <div className="tc-login-preview-insight-copy">
                <h3>{tx("掌握每一次请求的健康状态")}</h3>
                <p>{tx("沿时间线呈现请求的成功、告警与失败状态，让异常波动及时显现，为服务稳定性分析提供直观依据。")}</p>
              </div>
              <article className="tc-login-preview-chart">
                <div className="tc-login-preview-chart-head"><h3>{tx("请求健康时间线")}</h3><span>{tx("最近 100 条请求")}</span></div>
                <div className="tc-login-preview-metric">{percent.format(.96)}<span>{tx("成功率")}</span></div>
                <div className="tc-login-preview-health" role="img" aria-label={tx("请求健康示例：96 次成功、3 次告警、1 次失败")}>
                  {Array.from({ length: 100 }, (_, index) => <span key={index} className={index === 67 ? "failure" : [24, 52, 83].includes(index) ? "warning" : "success"} />)}
                </div>
                <div className="tc-login-preview-axis"><span>{tx("较早")}</span><span>{tx("最近")}</span></div>
                <div className="tc-login-preview-health-legend">
                  <span><i className="success" />{tx("成功")}</span><span><i className="warning" />{tx("告警")}</span><span><i className="failure" />{tx("失败")}</span>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>
      <div className="tc-login-preview-footer"><LoginAccountFooter /></div>
    </div>
  );
}

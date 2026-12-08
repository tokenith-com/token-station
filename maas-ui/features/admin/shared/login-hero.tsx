import { UnstyledButton } from "@/components/ui";
import { tx } from "../i18n/runtime";

// Brand wall rows from the previous login page. Family names are shown large
// with the provider underneath, matching the original illustration.
const brandRows = [
  [
    { name: "OpenAI", family: "GPT", style: "openai" },
    { name: "Anthropic", family: "Claude", style: "anthropic" },
    { name: "Google", family: "Gemini", style: "google" },
    { name: "xAI", family: "Grok", style: "xai" },
    { name: "Moonshot AI", family: "Kimi", style: "moonshot" },
    { name: "DeepSeek", family: "DeepSeek", style: "deepseek" },
    { name: "Z.ai", family: "GLM", style: "zai" },
  ],
  [
    { name: "ByteDance", family: "Doubao · Seed", style: "bytedance" },
    { name: "Alibaba Cloud", family: "Qwen", style: "alibaba" },
    { name: "MiniMax", family: "MiniMax", style: "minimax" },
    { name: "StepFun", family: "Step", style: "stepfun" },
    { name: "Xiaomi", family: "MiMo", style: "xiaomi" },
    { name: "Mistral AI", family: "Mistral", style: "mistral" },
    { name: "Cohere", family: "Embed · Rerank", style: "cohere" },
  ],
];

// Keep the introduction intact; the reflected wordmark is the standalone brand illustration.
export function LoginHero() {
  const wordmark = <><span className="word-token">Token</span><span className="word-station">Station</span></>;

  return (
    <div className="login-hero-stage tc-login-preview-intro">
      <div className="login-hero-copy">
        <p className="tc-login-preview-eyebrow">{tx("AI 的统一入口")}</p>
        <h1 className="login-hero-title" id="tc-login-preview-title">
          <span>{tx("多样化模型统一接入")}</span>
          <span>{tx("释放每一枚 Token 的价值")}</span>
        </h1>
        <p className="login-hero-description">{tx("一个入口连接多种模型，让团队专注创造，让用量与成本清晰可见。")}</p>
      </div>

      <div className="brand-display" aria-hidden="true">
        <svg className="brand-convergence" viewBox="0 0 600 140" fill="none" preserveAspectRatio="none">
          <path d="M0 42H125L185 18H415L475 42H600M0 98H125L185 122H415L475 98H600" />
          <path d="M0 70H150M450 70H600" />
        </svg>
        <div className="brand-wordmark">{wordmark}</div>
        <div className="brand-wordmark brand-reflection" aria-hidden="true">{wordmark}</div>
      </div>
      <div className="brand-route-labels" aria-label="API / TokenStation / Claude · GPT · DeepSeek">
        <span>API</span><span>TokenStation</span><span>Claude · GPT · DeepSeek</span>
      </div>
    </div>
  );
}

export function LoginBrandWall({ paused, onTogglePause }: { paused: boolean; onTogglePause: () => void }) {
  return (
    <section className="tc-login-preview-brands" aria-labelledby="tc-login-preview-brands-title">
      <div className="tc-login-preview-brands-head">
        <p className="tc-login-preview-eyebrow">{tx("多模型生态")}</p>
        <h2 id="tc-login-preview-brands-title">{tx("一个入口，连接主流 AI 模型")}</h2>
        <p>{tx("跨越模型边界，以统一 API 接入多元智能。")}</p>
      </div>
      <div className="tc-login-preview-brand-wall" data-paused={paused}>
        {brandRows.map((row, index) => (
          <div className="tc-login-preview-brand-lane" key={index} tabIndex={0} role="region" aria-label={tx("支持的模型")}>
            <div className="tc-login-preview-brand-track">
              {[false, true].map(duplicate => (
                <ul className="tc-login-preview-brand-group" key={String(duplicate)} aria-hidden={duplicate || undefined}>
                  {row.map(brand => (
                    <li className={`tc-login-preview-model-brand ${brand.style}`} key={brand.name}>
                      <strong>{brand.family}</strong>
                      <span>{brand.name}</span>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
          </div>
        ))}
      </div>
      <UnstyledButton className="tc-login-preview-brand-toggle" type="button" aria-pressed={paused} onClick={onTogglePause}>
        {paused ? tx("继续滚动") : tx("暂停滚动")}
      </UnstyledButton>
    </section>
  );
}

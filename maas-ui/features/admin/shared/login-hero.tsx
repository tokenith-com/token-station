import { loginBrandTagline } from "../i18n/login-home";
import { tx } from "../i18n/runtime";

const models = [
  { id: "openai", name: "OpenAI" },
  { id: "anthropic", name: "Anthropic" },
  { id: "deepseek", name: "DeepSeek" },
  { id: "gemini", name: "Gemini" },
  { id: "kimi", name: "Kimi" },
  { id: "glm", name: "GLM" },
  { id: "qwen", name: "Qwen" },
  { id: "minimax", name: "MiniMax" },
];

export function LoginHero() {
  const wordmark = <><span className="word-token">Token</span><span className="word-station">Station</span></>;

  return (
    <div className="tc-login-preview-intro">
      <div className="brand-display">
        <h1 className="brand-wordmark" id="tc-login-preview-title">{wordmark}</h1>
        <div className="brand-wordmark brand-reflection" aria-hidden="true">{wordmark}</div>
      </div>
      <p className="tc-login-preview-subtitle" lang="en" title={tx("一个网关，连接所有模型。")}>{loginBrandTagline}</p>
      <ul className="login-model-pills" role="list" aria-label={tx("支持的模型")}>
        {models.map(model => (
          <li className={`login-model-pill ${model.id}`} key={model.id}>
            <span className="login-model-icon" aria-hidden="true" />
            {model.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

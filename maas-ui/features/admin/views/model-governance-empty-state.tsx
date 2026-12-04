import { Button, EmptyState } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { Boxes, Plus, Route, ServerCog } from "lucide-react";
import { tx } from "../i18n/runtime";

export type ModelGovernanceStage = "providers" | "models" | "routes";

const governanceSteps: Array<{
  stage: ModelGovernanceStage;
  title: string;
  detail: string;
}> = [
  {
    stage: "providers",
    title: "供应商",
    detail: "引入上游模型 · 维护真实成本",
  },
  {
    stage: "models",
    title: "模型目录",
    detail: "选择目录模型 · 选择初始线路 · 设置统一价格",
  },
  {
    stage: "routes",
    title: "路由策略",
    detail: "调整优先级、权重与流量策略",
  },
];

export function ModelGovernanceFlow({ currentStage }: { currentStage?: ModelGovernanceStage }) {
  const currentIndex = governanceSteps.findIndex((step) => step.stage === currentStage);
  return (
    <ol className="model-governance-flow" aria-label={tx("供应商、模型目录和路由策略的配置流程")}>
      {governanceSteps.map((step, index) => {
        const state = currentIndex < 0 ? "" : index < currentIndex ? "is-complete" : index === currentIndex ? "is-current" : "is-upcoming";
        return (
          <li
            aria-current={index === currentIndex ? "step" : undefined}
            className={`model-governance-flow-step ${state}`.trim()}
            key={step.stage}
          >
            <span>{index + 1}</span>
            <div>
              <strong>{tx(step.title)}</strong>
              <small>{tx(step.detail)}</small>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ModelGovernanceEmptyState({
  stage,
  title,
  description,
  actionLabel,
  onAction,
  showFlow = true,
}: {
  stage: ModelGovernanceStage;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  showFlow?: boolean;
}) {
  const ui = useCustomerTerminology();
  const StageIcon = stage === "providers" ? ServerCog : stage === "models" ? Boxes : Route;
  return (
    <div className="model-governance-empty-state">
      <EmptyState icon={<StageIcon size={20} />} title={<span role="heading" aria-level={3}>{ui(title)}</span>} description={ui(description)}
        action={actionLabel && onAction ? (
          <Button variant="primary" size="md" className="button model-governance-empty-action" onClick={onAction} type="button">
            <Plus size={16} />
            {tx(actionLabel)}
          </Button>
        ) : null} />
      {showFlow ? <ModelGovernanceFlow currentStage={stage} /> : null}
    </div>
  );
}

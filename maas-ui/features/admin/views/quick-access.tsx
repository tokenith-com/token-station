import { RequiredMark, DataTableFrame, Button, Input, InputShell, Select, UnstyledButton, ModalFrame, FilterBar, Tab, Tabs } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { ArrowRight, Check, ChevronDown, CircleAlert, KeyRound, Plus, Search, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { appRole } from "../core/navigation";
import { type AdminUser, type APIKey, type ApiContext, type AppData, type Model } from "../core/types";
import { modelCategory, modelCategoryInitial, modelCategoryLabel } from "../domain/catalog";
import { modelCapabilitySummary, modelPriceSummary, projectSelectOptions } from "../domain/entities";
import { formatNumber, modelAvailabilitySummary } from "../domain/formatting";
import { tx } from "../i18n/runtime";
import { apiKeyConfig } from "../resources/project-key-config";
import { defaultFormValues } from "../resources/payloads";
import { modelBrandIconSource, modelDisplayTitle } from "./database-model-pricing";
import { accessModelType, accessOperations, accessOperationLabels, accessTypeLabels, quickAccessModels } from "../domain/quick-access-models";
import { UsageStep } from "./quick-access-usage";

type QuickAccessStep = "keys" | "models" | "usage";

export function QuickAccessView({
  api,
  data,
  user,
  loading,
  onCreateKey,
  onManageKeys,
}: {
  api: ApiContext;
  data: AppData;
  user: AdminUser;
  loading: boolean;
  onCreateKey: (values: Record<string, string>, onCreated: () => void) => void;
  onManageKeys: () => void;
}) {
  const hasKeys = data.keys.length > 0;
  const models = useMemo(() => quickAccessModels(data), [data]);
  const [openStep, setOpenStep] = useState<QuickAccessStep | null>(() => hasKeys ? "models" : "keys");
  const [previewModelName, setPreviewModelName] = useState("");
  const [confirmedModelName, setConfirmedModelName] = useState("");
  const [quickKeyOpen, setQuickKeyOpen] = useState(false);
  const previousHasKeys = useRef(hasKeys);

  useEffect(() => {
    if (!previewModelName || !models.some((model) => model.name === previewModelName)) {
      setPreviewModelName(models[0]?.name ?? "");
    }
  }, [models, previewModelName]);

  useEffect(() => {
    if (!previousHasKeys.current && hasKeys) setOpenStep("models");
    if (previousHasKeys.current && !hasKeys) {
      setOpenStep("keys");
      setConfirmedModelName("");
    }
    previousHasKeys.current = hasKeys;
  }, [hasKeys]);

  const previewModel = models.find((model) => model.name === previewModelName) ?? models[0];
  const confirmedModel = models.find((model) => model.name === confirmedModelName);

  function toggleStep(step: QuickAccessStep) {
    if (step === "usage" && !confirmedModel) return;
    setOpenStep((current) => current === step ? null : step);
  }

  useEffect(() => {
    if (confirmedModelName && !models.some(model => model.name === confirmedModelName)) {
      setConfirmedModelName("");
      setOpenStep(hasKeys ? "models" : "keys");
    }
  }, [models, confirmedModelName, hasKeys]);

  function confirmModel(name: string) {
    if (!models.some(model => model.name === name)) return;
    setConfirmedModelName(name);
    setOpenStep("usage");
  }

  return (
    <div className="quick-access">
      <div className="quick-access-steps">
        <QuickAccessStepPanel
          step="1"
          title="获取 API Key"
          completed={hasKeys}
          open={openStep === "keys"}
          onToggle={() => toggleStep("keys")}
        >
          <KeyStep keys={data.keys} onCreateKey={() => setQuickKeyOpen(true)} onManageKeys={onManageKeys} />
        </QuickAccessStepPanel>

        <QuickAccessStepPanel
          step="2"
          title="选择模型"
          completed={Boolean(confirmedModel)}
          summary={confirmedModel ? modelDisplayTitle(confirmedModel) : undefined}
          open={openStep === "models"}
          onToggle={() => toggleStep("models")}
        >
          <ModelStep
            data={data}
            models={models}
            previewModel={previewModel}
            onPreview={setPreviewModelName}
            onConfirm={confirmModel}
          />
        </QuickAccessStepPanel>

        {hasKeys ? (
          <QuickAccessStepPanel
            step="3"
            title="选择使用方式"
            disabled={!confirmedModel}
            open={openStep === "usage"}
            onToggle={() => toggleStep("usage")}
          >
            {confirmedModel ? <UsageStep key={`${confirmedModel.name}:${accessOperations(confirmedModel).join(",")}`} api={api} keyHint={maskedKey(data.keys[0])} model={confirmedModel} /> : null}
          </QuickAccessStepPanel>
        ) : null}
      </div>

      {quickKeyOpen ? (
        <QuickAPIKeyModal
          data={data}
          user={user}
          loading={loading}
          onClose={() => {
            if (!loading) setQuickKeyOpen(false);
          }}
          onCreate={(values) => onCreateKey(values, () => setQuickKeyOpen(false))}
        />
      ) : null}
    </div>
  );
}

export function QuickAPIKeyModal({
  data,
  user,
  loading,
  onClose,
  onCreate,
}: {
  data: AppData;
  user: AdminUser;
  loading: boolean;
  onClose: () => void;
  onCreate: (values: Record<string, string>) => void;
}) {
  const ui = useCustomerTerminology();
  const personalKey = ["user", "consumer"].includes(appRole(user.role));
  const projectOptions = useMemo(() => projectSelectOptions(data, user), [data, user]);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const defaults = defaultFormValues(apiKeyConfig(), data, user);
    return {
      ...defaults,
      project_id: personalKey ? "" : defaults.project_id,
      name: "",
      status: "active",
    };
  });
  const selectedProject = data.projects.find((project) => project.id === values.project_id);
  const hasCreateScope = personalKey || (projectOptions.length > 0 && Boolean(values.project_id));
  const canCreate = hasCreateScope && Boolean(values.name.trim());

  useEffect(() => {
    if (personalKey) return;
    if (projectOptions.some((option) => option.value === values.project_id)) return;
    setValues((current) => ({ ...current, project_id: projectOptions[0]?.value ?? "" }));
  }, [personalKey, projectOptions, values.project_id]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || loading) return;
    onCreate({ ...values, name: values.name.trim() });
  }

  return (
    <div className="modal-backdrop quick-key-backdrop" role="presentation">
      <ModalFrame as="form" onDismiss={loading ? undefined : onClose}
        aria-labelledby="quick-key-title"
        className={`quick-key-modal modal-frame${personalKey ? " personal-key-create-modal" : ""}`}
        onSubmit={submit}
      >
        <header className="quick-key-modal-head modal-fixed">
          {personalKey ? null : <div className="quick-key-modal-icon" aria-hidden="true"><KeyRound size={19} /></div>}
          <div>
            <h2 id="quick-key-title">{tx(personalKey ? "创建 API Key" : "快速创建 API Key")}</h2>
            {personalKey ? null : <p>{tx("填写名称即可创建，模型范围和安全额度将使用平台默认配置。")}</p>}
          </div>
          <UnstyledButton aria-label={tx("关闭")} className="icon-button subtle" disabled={loading} onClick={onClose} title={tx("关闭")} type="button">
            <X size={17} />
          </UnstyledButton>
        </header>

        {hasCreateScope ? (
          <div className="quick-key-modal-body modal-scroll-body">
            {personalKey ? (
              <section className="personal-key-create-section">
                <h3><i aria-hidden="true" />{tx("基本信息")}</h3>
                <label className="quick-key-field personal-key-name-field">
                  <span>{tx("名称")}<RequiredMark /></span>
                  <Input size="md"
                    autoFocus
                    disabled={loading}
                    maxLength={80}
                    onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))}
                    placeholder={tx("请输入")}
                    required
                    value={values.name}
                  />
                </label>
              </section>
            ) : (
              <label className="quick-key-field">
                <span>{tx("Key 名称")}<RequiredMark /></span>
                <Input size="md"
                  autoFocus
                  disabled={loading}
                  maxLength={80}
                  onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))}
                  placeholder={tx("例如：研发环境调试")}
                  required
                  value={values.name}
                />
              </label>
            )}

            {personalKey ? null : projectOptions.length > 1 ? (
              <label className="quick-key-field">
                <span>{ui("归属项目")}</span>
                <Select
                  disabled={loading}
                  onChange={(event) => setValues((current) => ({ ...current, project_id: event.target.value }))}
                  value={values.project_id}
                >
                  {projectOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </label>
            ) : (
              <div className="quick-key-project">
                <span>{ui("归属项目")}</span>
                <strong>{selectedProject?.name || projectOptions[0]?.label}</strong>
              </div>
            )}

            {personalKey ? null : (
              <div className="quick-key-defaults">
                <Check size={15} />
                <span>{tx("创建后可调用全部可路由模型，并使用平台默认安全额度。")}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="quick-key-no-project modal-scroll-body">
            <CircleAlert size={22} />
            <strong>{ui("当前没有可发放 Key 的项目")}</strong>
            <p>{ui("请联系项目负责人或管理员将你加入项目并授予发放 Key 权限。")}</p>
          </div>
        )}

        <footer className="quick-key-modal-actions modal-fixed">
          <Button variant="secondary" disabled={loading} onClick={onClose} type="button">
            {hasCreateScope ? tx("取消") : tx("关闭")}
          </Button>
          {hasCreateScope ? (
            <Button variant="primary" disabled={!canCreate || loading} type="submit">
              {loading ? tx("发放中") : tx(personalKey ? "确定" : "创建 Key")}
            </Button>
          ) : null}
        </footer>
      </ModalFrame>
    </div>
  );
}

function QuickAccessStepPanel({
  step,
  title,
  summary,
  completed = false,
  disabled = false,
  open,
  onToggle,
  children,
}: {
  step: string;
  title: string;
  summary?: string;
  completed?: boolean;
  disabled?: boolean;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const ui = useCustomerTerminology();
  return (
    <section className={`quick-access-step${open ? " open" : ""}${disabled ? " disabled" : ""}`}>
      <UnstyledButton
        aria-expanded={open}
        className="quick-access-step-toggle"
        disabled={disabled}
        onClick={onToggle}
        type="button"
      >
        <span className="quick-access-step-title">
          <strong>Step {step}</strong>
          <span>{ui(title)}</span>
          {completed ? <Check className="quick-access-complete" aria-label={tx("已完成")} size={18} strokeWidth={2.4} /> : null}
        </span>
        <span className="quick-access-step-meta">
          {summary ? <small>{summary}</small> : null}
          <ChevronDown aria-hidden="true" size={17} />
        </span>
      </UnstyledButton>
      {open ? <div className="quick-access-step-content">{children}</div> : null}
    </section>
  );
}

function KeyStep({
  keys,
  onCreateKey,
  onManageKeys,
}: {
  keys: APIKey[];
  onCreateKey: () => void;
  onManageKeys: () => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const visibleKeys = keys.filter((key) => [key.name, key.key_prefix, key.key_suffix, key.project_id]
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery));

  return (
    <div className="quick-access-key-step">
      <p>{tx("调用模型服务需要使用 API Key 进行身份鉴权。完整 Key 仅在创建时展示，请妥善保存。")}</p>
      <InputShell as="label" className="quick-access-search quick-access-key-search">
        <Search size={16} />
        <Input size="md"
          aria-label={tx("搜索 API Key")}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tx("输入 API Key 名称搜索")}
          type="search"
          value={query}
        />
      </InputShell>

      <DataTableFrame label="API Key">
        <table className="quick-access-key-table">
          <thead>
            <tr>
              <th>{tx("名称")}</th>
              <th>API Key</th>
              <th>{tx("模型范围")}</th>
              <th>{tx("IP 白名单")}</th>
              <th>{tx("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleKeys.map((key) => (
              <tr key={key.id}>
                <td><strong>{key.name}</strong><span className={`quick-access-key-status ${key.status}`}>{tx(key.status === "active" ? "启用" : "停用")}</span></td>
                <td><code>{maskedKey(key)}</code></td>
                <td>{key.allowed_models?.length ? key.allowed_models.join(", ") : tx("全部可路由模型")}</td>
                <td>{key.ip_allowlist?.length ? key.ip_allowlist.join(", ") : tx("不限")}</td>
                <td><Button variant="ghost" size="sm" className="quick-access-text-button" onClick={onManageKeys} type="button">{tx("管理")}</Button></td>
              </tr>
            ))}
            {visibleKeys.length === 0 ? (
              <tr><td className="ui-table-empty" colSpan={5}><div className="quick-access-key-empty">
                <span className="quick-access-key-empty-icon" aria-hidden="true"><KeyRound size={25} /></span>
                <strong>{keys.length ? tx("未找到匹配的 API Key") : tx("你还没有创建任何 API Key")}</strong>
                <p>{keys.length ? tx("请尝试其他名称或清空搜索条件。") : tx("创建后即可通过 API Key 调用 TokenStation 提供的模型和推理服务。")}</p>
                {!keys.length ? (
                  <Button variant="ghost" size="md" className="quick-access-text-button create" onClick={onCreateKey} type="button">
                    <Plus size={15} />{tx("创建 API Key")}
                  </Button>
                ) : null}
              </div></td></tr>
            ) : null}
          </tbody>
        </table>
      </DataTableFrame>
    </div>
  );
}

function ModelStep({
  data,
  models,
  previewModel,
  onPreview,
  onConfirm,
}: {
  data: AppData;
  models: Model[];
  previewModel?: Model;
  onPreview: (name: string) => void;
  onConfirm: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const normalizedQuery = query.trim().toLowerCase();
  const visibleModels = models.filter((model) => (type === "all" || accessModelType(model) === type) && [model.name, modelDisplayTitle(model), model.family, model.modality, ...(model.capabilities ?? [])]
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery));
  const selectedModel = visibleModels.find(model => model.name === previewModel?.name) ?? visibleModels[0];
  const availableTypes = Object.keys(accessTypeLabels).filter(key => models.some(model => accessModelType(model) === key));

  useEffect(() => {
    if (selectedModel && selectedModel.name !== previewModel?.name) onPreview(selectedModel.name);
  }, [selectedModel, previewModel?.name, onPreview]);

  return (
    <div className="quick-access-model-step">
      <p>{tx("从当前账号可用的模型中选择一个，确认后会生成对应的接入示例。")}</p>
      <div className="quick-access-model-filters">
        <Tabs aria-label={tx("模型能力筛选")} data-wrap>
          {["all", ...availableTypes].map(key => (
            <Tab key={key} aria-selected={type === key} onClick={() => setType(key)}>{key === "all" ? tx("全部") : tx(accessTypeLabels[key])}</Tab>
          ))}
        </Tabs>
        <FilterBar>
          <InputShell as="label" className="quick-access-search">
            <Search size={16} />
            <Input size="md"
              aria-label={tx("搜索模型")}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tx("搜索模型名称或能力")}
              type="search"
              value={query}
            />
          </InputShell>
        </FilterBar>
      </div>

      {models.length ? (
        <>
          <div className="quick-access-model-picker">
            <div className="quick-access-model-list" role="listbox" aria-label={tx("可用模型")}>
              {visibleModels.map((model) => (
                <ModelOption
                  key={model.id}
                  data={data}
                  model={model}
                  selected={selectedModel?.name === model.name}
                  onSelect={() => onPreview(model.name)}
                />
              ))}
              {!visibleModels.length ? <p className="quick-access-no-model-results">{tx("未找到匹配的模型")}</p> : null}
            </div>
            <div className="quick-access-model-detail">
              {selectedModel ? <ModelDetail data={data} model={selectedModel} /> : <p>{tx("请从左侧选择模型查看详情")}</p>}
            </div>
          </div>

          <div className="quick-access-model-confirm">
            <div>
              <span>{tx("已选模型")}</span>
              <strong>{selectedModel ? modelDisplayTitle(selectedModel) : "-"}</strong>
              {selectedModel ? <code>{selectedModel.name}</code> : null}
            </div>
            <Button variant="primary" disabled={!selectedModel} onClick={() => { if (selectedModel) onConfirm(selectedModel.name); }} type="button">
              {tx("选择此模型并继续")}<ArrowRight size={16} />
            </Button>
          </div>
        </>
      ) : (
        <div className="quick-access-model-empty">
          <CircleAlert size={24} />
          <strong>{tx("当前没有可用模型")}</strong>
          <p>{tx("请联系管理员启用模型目录并配置可用的 Provider 路由。")}</p>
        </div>
      )}
    </div>
  );
}

function ModelOption({ data, model, selected, onSelect }: { data: AppData; model: Model; selected: boolean; onSelect: () => void }) {
  const category = modelCategory(model, data);
  const icon = modelBrandIconSource(category, data);
  const capabilities = (model.capabilities ?? []).slice(0, 2);
  return (
    <UnstyledButton
      aria-selected={selected}
      className={`quick-access-model-option${selected ? " selected" : ""}`}
      onClick={onSelect}
      role="option"
      type="button"
    >
      <span className="quick-access-model-icon" aria-hidden="true">
        {icon ? <img alt="" src={icon} /> : modelCategoryInitial(category, model.name)}
      </span>
      <span className="quick-access-model-option-copy">
        <strong>{modelDisplayTitle(model)}</strong>
        <small>{model.name} · {tx(accessTypeLabels[accessModelType(model)])}</small>
      </span>
      <span className="quick-access-model-tags">
        {capabilities.map((capability, index) => <em key={`${capability}:${index}`}>{tx(capability)}</em>)}
      </span>
    </UnstyledButton>
  );
}

function ModelDetail({ model, data }: { model: Model; data: AppData }) {
  const category = modelCategory(model, data);
  const icon = modelBrandIconSource(category, data);
  const availability = modelAvailabilitySummary(model, data, true);
  const capabilities = modelCapabilitySummary(model);
  return (
    <div>
      <div className="quick-access-model-detail-head">
        <span className="quick-access-model-icon large" aria-hidden="true">
          {icon ? <img alt="" src={icon} /> : modelCategoryInitial(category, model.name)}
        </span>
        <div>
          <h3>{modelDisplayTitle(model)}</h3>
          <code>{model.name}</code>
        </div>
        <span className={`quick-access-availability ${availability.tone}`}>{tx(availability.label)}</span>
      </div>
      <p className="quick-access-model-description">{model.metadata?.description || tx(availability.detail)}</p>

      <dl className="quick-access-model-facts">
        <div><dt>{tx("模型系列")}</dt><dd>{model.family || modelCategoryLabel(category, data)}</dd></div>
        {accessModelType(model) === "chat" ? <div><dt>{tx("上下文窗口")}</dt><dd>{model.context_window ? `${formatNumber(model.context_window)} tokens` : "-"}</dd></div> : null}
        <div><dt>{tx("能力")}</dt><dd>{tx(accessTypeLabels[accessModelType(model)])}</dd></div>
        <div><dt>{tx("可接入操作")}</dt><dd>{accessOperations(model).map(operation => tx(accessOperationLabels[operation])).join(" / ")}</dd></div>
        <div><dt>{tx("参考价格")}</dt><dd>{modelPriceSummary(model)}</dd></div>
        <div><dt>{tx("模型能力")}</dt><dd>{capabilities || "-"}</dd></div>
      </dl>
    </div>
  );
}

function maskedKey(key?: APIKey) {
  if (!key) return "YOUR_TOKENSTATION_API_KEY";
  return `${key.key_prefix}...${key.key_suffix}`;
}

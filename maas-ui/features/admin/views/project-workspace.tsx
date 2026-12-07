import { RequiredMark, Alert, Button, Input, ModalFooter, ModalFrame, Select } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { CircleAlert, FolderKanban, Gauge, KeyRound, Pencil, Plus, ShieldCheck, UsersRound, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { type AdminResource, type ApiContext, type AppData, type Project, type ProjectTeam, type ResourceAction } from "../core/types";
import { costCenterLabel, costCenterSelectOptions, modelIsInDirectory, ownerUserLabel, projectMembersForProject, teamLabel, teamSelectOptions, userSelectOptions } from "../domain/entities";
import { formatNumber } from "../domain/formatting";
import { approvalTriggerLabel } from "../domain/labels";
import { countWithUnit, tx } from "../i18n/runtime";
import { adminFetch, pendingProjectQuotaApproval, projectQuotaIssue, projectQuotaPolicy, projectQuotaValues, readAdminError, requestProjectQuotaIncrease, saveProjectQuota } from "../resources/payloads";
import { StatusPill } from "../shared/ui";
import { ModelAccessList } from "../resources/project-key-config";
import { projectQuotaFields, type ProjectQuotaValues } from "../domain/project-quota";
import { ProjectMemberRow } from "./crud-projects";

export type ProjectWorkspaceMode = "create" | "view" | "edit";

export type ProjectTeamDraftRow = {
  key: string;
  team_id: string;
  role: ProjectTeam["role"];
};

export type ProjectWorkspaceDraft = {
  name: string;
  status: string;
  owner_user_id: string;
  cost_center: string;
  model_access_mode: "inherit" | "restricted" | "excluded";
  allowed_models: string[];
  excluded_models: string[];
  primary_team_id: string;
  primary_role: ProjectTeam["role"];
  additional_teams: ProjectTeamDraftRow[];
};

let nextTeamDraftRowID = 0;

function teamDraftRow(teamID = "", role: ProjectTeam["role"] = "viewer"): ProjectTeamDraftRow {
  nextTeamDraftRowID += 1;
  return { key: `project-team-draft-${nextTeamDraftRowID}`, team_id: teamID, role };
}

export function projectWorkspaceDraft(project?: Project): ProjectWorkspaceDraft {
  const primaryTeamID = project?.team_id || project?.teams?.find((link) => link.is_primary)?.team_id || "";
  const primaryLink = project?.teams?.find((link) => link.team_id === primaryTeamID);
  const additionalTeams = (project?.teams ?? [])
    .filter((link) => link.team_id !== primaryTeamID)
    .map((link) => teamDraftRow(link.team_id, link.role));
  return {
    name: project?.name ?? "",
    status: project?.status || "active",
    owner_user_id: project?.owner_user_id ?? "",
    cost_center: project?.cost_center ?? "",
    model_access_mode: project?.model_access_mode || ((project?.excluded_models ?? []).length > 0 ? "excluded" : (project?.allowed_models ?? []).length > 0 ? "restricted" : "inherit"),
    allowed_models: project?.allowed_models ?? [],
    excluded_models: project?.excluded_models ?? [],
    primary_team_id: primaryTeamID,
    primary_role: primaryLink?.role ?? (project?.team_id ? "team_leader" : "maintainer"),
    additional_teams: additionalTeams,
  };
}

export class ProjectWorkspaceSaveError extends Error {
  projectID?: string;

  constructor(message: string, projectID?: string) {
    super(message);
    this.name = "ProjectWorkspaceSaveError";
    this.projectID = projectID;
  }
}

export async function saveProjectWorkspaceDraft(
  api: ApiContext,
  project: Project | undefined,
  draft: ProjectWorkspaceDraft,
  mayWriteModelScope = true,
) {
  const payload = {
    name: draft.name.trim(),
    status: draft.status || "active",
    owner_user_id: draft.owner_user_id,
    cost_center: draft.cost_center,
    ...(mayWriteModelScope && {
      model_access_mode: draft.model_access_mode,
      allowed_models: draft.model_access_mode === "restricted" ? draft.allowed_models : [],
      excluded_models: draft.model_access_mode === "excluded" ? draft.excluded_models : [],
    }),
    ...(project?.id !== "prj_consumer" && { team_id: draft.primary_team_id }),
  };
  const saved = await projectJSON<Project>(
    api,
    project ? `/api/admin/projects/${encodeURIComponent(project.id)}` : "/api/admin/projects",
    project ? "PATCH" : "POST",
    payload,
    project ? "保存项目" : "创建项目",
  );

  try {
    if (project?.id !== "prj_consumer") await syncProjectTeams(api, saved, draft);
  } catch (error) {
    const detail = error instanceof Error ? error.message : tx("保存失败");
    throw new ProjectWorkspaceSaveError(`${tx("项目已保存，但部分团队设置失败")}：${detail}`, saved.id);
  }
  return saved;
}

async function syncProjectTeams(api: ApiContext, saved: Project, draft: ProjectWorkspaceDraft) {
  const desired = new Map<string, ProjectTeam["role"]>();
  desired.set(draft.primary_team_id, draft.primary_role);
  for (const row of draft.additional_teams) {
    if (row.team_id && row.team_id !== draft.primary_team_id) desired.set(row.team_id, row.role);
  }
  const current = new Map((saved.teams ?? []).map((link) => [link.team_id, link]));

  for (const [teamID, role] of desired) {
    const existing = current.get(teamID);
    if (!existing) {
      const created = await projectJSON<ProjectTeam>(
        api,
        `/api/admin/projects/${encodeURIComponent(saved.id)}/teams`,
        "POST",
        { team_id: teamID, role },
        "关联项目团队",
      );
      current.set(teamID, created);
      continue;
    }
    if (existing.role !== role) {
      const updated = await projectJSON<ProjectTeam>(
        api,
        `/api/admin/projects/${encodeURIComponent(saved.id)}/teams/${encodeURIComponent(teamID)}`,
        "PATCH",
        { role },
        "更新项目团队权限",
      );
      current.set(teamID, updated);
    }
  }

  for (const teamID of current.keys()) {
    if (desired.has(teamID)) continue;
    await projectDelete(
      api,
      `/api/admin/projects/${encodeURIComponent(saved.id)}/teams/${encodeURIComponent(teamID)}`,
      "移除项目团队",
    );
  }
}

async function projectJSON<T>(
  api: ApiContext,
  path: string,
  method: "POST" | "PATCH",
  payload: unknown,
  fallback: string,
) {
  const response = await adminFetch(api, path, { method, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error(await readAdminError(response, tx(fallback)));
  return (await response.json()) as T;
}

async function projectDelete(api: ApiContext, path: string, fallback: string) {
  const response = await adminFetch(api, path, { method: "DELETE" });
  if (!response.ok) throw new Error(await readAdminError(response, tx(fallback)));
}

export function ProjectWorkspace({
  mode,
  data,
  project,
  loading,
  onClose,
  onEdit,
  onSave,
  onIssueKey,
  onAction,
  onCreateMember,
  onEditMember,
  onDeleteMember,
  canEditModelScope = true,
}: {
  mode: ProjectWorkspaceMode;
  data: AppData;
  project?: Project;
  loading: boolean;
  onClose: () => void;
  onEdit: () => void;
  onSave: (draft: ProjectWorkspaceDraft) => void;
  onIssueKey: () => void;
  onAction: (action: ResourceAction<Project>) => void;
  onCreateMember: () => void;
  onEditMember: (member: AdminResource) => void;
  onDeleteMember: (member: AdminResource) => void;
  canEditModelScope?: boolean;
}) {
  const ui = useCustomerTerminology();
  const [draft, setDraft] = useState<ProjectWorkspaceDraft>(() => projectWorkspaceDraft(project));
  const ownerFieldID = useId();
  const editable = mode !== "view";
  const consumerProject = project?.id === "prj_consumer";

  useEffect(() => {
    setDraft(projectWorkspaceDraft(project));
  }, [mode, project]);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      ...draft,
      additional_teams: draft.additional_teams.filter((row) => row.team_id && row.team_id !== draft.primary_team_id),
    });
  }

  function changePrimaryTeam(nextTeamID: string) {
    setDraft((current) => {
      if (current.primary_team_id === nextTeamID) return current;
      const nextPrimary = current.additional_teams.find((row) => row.team_id === nextTeamID);
      const additional = current.additional_teams.filter((row) => row.team_id !== nextTeamID);
      if (current.primary_team_id && !additional.some((row) => row.team_id === current.primary_team_id)) {
        additional.unshift(teamDraftRow(current.primary_team_id, current.primary_role));
      }
      return {
        ...current,
        primary_team_id: nextTeamID,
        primary_role: nextPrimary?.role ?? "maintainer",
        additional_teams: additional,
      };
    });
  }

  const title = mode === "create" ? ui("创建项目") : project?.name || ui("项目详情");
  const teamCount = new Set([
    draft.primary_team_id,
    ...draft.additional_teams.map((row) => row.team_id),
  ].filter(Boolean)).size;

  return (
    <div className="modal-backdrop project-workspace-backdrop" role="presentation">
      <ModalFrame as="form" className="project-workspace modal-frame" onSubmit={submit} onDismiss={onClose} aria-labelledby="project-workspace-title">
        <header className="ui-modal-header">
          <div className="project-workspace-title">
            <div className="project-workspace-title-row">
              <h2 id="project-workspace-title">{title}</h2>
              {project ? <StatusPill status={project.status} /> : null}
            </div>
          </div>
          <Button variant="ghost" onClick={onClose} type="button" aria-label={tx("关闭窗口")}><X size={16} /></Button>
        </header>

        <div className="project-workspace-body modal-scroll-body">
          <div className="project-workspace-summary" aria-label={tx("当前配置")}>
            {!consumerProject ? <><span><strong>{tx("主团队")}</strong>{draft.primary_team_id ? teamLabel(data, draft.primary_team_id) : tx("待选择")}</span>
            <span><strong>{ui("团队访问")}</strong>{countWithUnit(teamCount, "个团队", "team", "チーム")}</span></> : <span>{ui("C 端默认项目无需关联团队，模型范围适用于所有 C 端用户。")}</span>}
            {project ? <>
              <span><strong>{tx("项目成员")}</strong>{countWithUnit(projectMembersForProject(data, project.id).length, "人", "member", "人")}</span>
              <span><strong>{tx("项目额度")}</strong>{projectQuotaPolicy(data, project) ? tx("已配置") : tx("未配置")}</span>
            </> : null}
          </div>
          <ProjectSection
            icon={<FolderKanban size={18} />}
            title="基本信息"
            description={ui("定义项目的名称、负责人、成本中心和启用状态。")}
          >
            {editable ? (
              <div className="project-basics-grid">
                <label className="field">
                  <span>{tx("项目名称")}<RequiredMark /></span>
                  <Input size="md" placeholder={tx("请输入项目名称")} value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} required />
                </label>
                <label className="field">
                  <span>{tx("状态")}</span>
                  <Select value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}>
                    <option value="active">{tx("启用")}</option>
                    <option value="disabled">{tx("停用")}</option>
                  </Select>
                </label>
                <label className="field">
                  <span id={ownerFieldID}>{tx("负责人")}</span>
                  <Select aria-labelledby={ownerFieldID} aria-describedby={`${ownerFieldID}-help`} value={draft.owner_user_id} onChange={(event) => setDraft((current) => ({ ...current, owner_user_id: event.target.value }))}>
                    <option value="">{tx("请选择负责人")}</option>
                    {userSelectOptions(data).map((option) => <option key={option.value} value={option.value}>{tx(option.label)}</option>)}
                  </Select>
                  <small id={`${ownerFieldID}-help`}>{ui("负责人默认拥有该项目的 Key 管理权限。")}</small>
                </label>
                <label className="field">
                  <span>{tx("成本中心")}</span>
                  <Select value={draft.cost_center} onChange={(event) => setDraft((current) => ({ ...current, cost_center: event.target.value }))}>
                    <option value="">{tx("请选择成本中心")}</option>
                    {costCenterSelectOptions(data).map((option) => <option key={option.value} value={option.value}>{tx(option.label)}</option>)}
                  </Select>
                </label>
              </div>
            ) : (
              <div className="project-readonly-grid">
                <ProjectSummaryField label={tx("项目名称")} value={project?.name || "-"} />
                <ProjectSummaryField label="状态" value={project?.status === "active" ? tx("启用") : tx("停用")} />
                <ProjectSummaryField label={ui("项目负责人")} value={ownerUserLabel(data, project?.owner_user_id ?? "")} />
                <ProjectSummaryField label="成本中心" value={costCenterLabel(data, project?.cost_center ?? "")} />
              </div>
            )}
          </ProjectSection>

          {!consumerProject ? <ProjectSection
            icon={<ShieldCheck size={18} />}
            title={ui("团队与权限")}
            description={ui("主团队承担成本、审批和责任归属；协作团队按所选角色获得项目访问权限。")}
            action={mode === "view" ? <Button variant="ghost" size="sm" className="text-button" onClick={onEdit} type="button">{ui("管理团队")}</Button> : null}
          >
            {editable ? (
              <ProjectTeamsEditor draft={draft} data={data} onChange={setDraft} onPrimaryTeamChange={changePrimaryTeam} />
            ) : project ? (
              <ProjectTeamsOverview data={data} project={project} />
            ) : null}
          </ProjectSection> : null}

          {project ? <ProjectSection
            icon={<UsersRound size={18} />}
            title={ui("项目成员")}
            description={ui("直接授权给个人；个人角色与所属团队权限按最高角色合并。")}
            action={project ? <Button variant="secondary" size="sm" onClick={onCreateMember} type="button"><Plus size={15} />{tx("添加成员")}</Button> : null}
          >
            <ProjectMembersSection data={data} project={project} onEditMember={onEditMember} onDeleteMember={onDeleteMember} />
          </ProjectSection> : null}

          <ProjectSection
            icon={<Gauge size={18} />}
            title="模型访问"
            description={ui("项目模型访问规则先于路由执行，项目内 API Key 只能在此范围内进一步收窄。")}
          >
            {editable && canEditModelScope ? (
              <div className="project-model-access">
                <label className="field project-model-access-mode">
                  <span>{tx("模型访问模式")}</span>
                  <Select value={draft.model_access_mode} onChange={(event) => setDraft((current) => ({ ...current, model_access_mode: event.target.value as ProjectWorkspaceDraft["model_access_mode"] }))}>
                    <option value="inherit">{tx("继承全部已启用模型")}</option>
                    <option value="restricted">{tx("指定模型允许列表")}</option>
                    <option value="excluded">{tx("指定模型禁用列表")}</option>
                  </Select>
                  <small>{ui("Key 的允许列表会与项目范围取交集，不能扩大项目权限。")}</small>
                </label>
                {draft.model_access_mode !== "inherit" ? (
                  <div>
                    <ModelAccessList
                      key={draft.model_access_mode}
                      label={draft.model_access_mode === "excluded" ? "项目模型禁用列表" : "项目模型允许列表"}
                      models={data.models.filter((model) => model.status === "active" && modelIsInDirectory(model, data)).map((model) => model.name)}
                      selected={draft.model_access_mode === "excluded" ? draft.excluded_models : draft.allowed_models}
                      onChange={(models) => setDraft((current) => ({ ...current, [current.model_access_mode === "excluded" ? "excluded_models" : "allowed_models"]: models }))}
                    />
                    <small>{tx(draft.model_access_mode === "excluded" ? "未禁用的已启用模型均可访问，留空表示不禁用任何模型。" : "不选择任何模型表示禁止项目访问全部模型。")}</small>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="project-readonly-grid">
                {editable && !canEditModelScope ? (
                  <Alert variant="info">{ui("项目模型范围由平台管理员统一设置。你可以通过用户模型权限和 Key 的允许列表进一步收窄，但不能扩大范围。")}</Alert>
                ) : null}
                <ProjectSummaryField label="模型访问模式" value={tx(draft.model_access_mode === "inherit" ? "继承全部已启用模型" : draft.model_access_mode === "excluded" ? "指定模型禁用列表" : "指定模型允许列表")} />
                <ProjectSummaryField label={draft.model_access_mode === "excluded" ? "项目模型禁用列表" : "模型允许列表"} value={draft.model_access_mode === "inherit" ? tx("继承上级范围") : draft.model_access_mode === "excluded" ? draft.excluded_models.join(", ") || tx("未禁用任何模型") : draft.allowed_models.join(", ") || tx("禁止全部模型")} />
              </div>
            )}
          </ProjectSection>

          {project ? <ProjectSection
            icon={<Gauge size={18} />}
            title={ui("项目额度")}
            description={ui("配置项目专属请求、Token、成本和并发额度。")}
          >
            <ProjectQuotaSection data={data} project={project} onAction={onAction} />
          </ProjectSection> : null}
        </div>

        <ModalFooter>
          <Button variant="secondary" onClick={onClose} type="button">{tx(editable ? "取消" : "关闭")}</Button>
          {editable ? <Button variant="primary" disabled={loading} type="submit">{tx(mode === "create" ? "创建项目" : "保存更改")}</Button> : project ? <>
            <Button variant="secondary" onClick={onIssueKey} type="button"><KeyRound size={15} />{tx("发放 Key")}</Button>
            <Button variant="primary" onClick={onEdit} type="button"><Pencil size={15} />{ui("编辑项目")}</Button>
          </> : null}
        </ModalFooter>
      </ModalFrame>
    </div>
  );
}

function ProjectSection({
  icon,
  title,
  description,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ui = useCustomerTerminology();
  return (
    <section className="project-workspace-section">
      <div className="project-workspace-section-head">
        <div className="project-section-heading">
          <span className="project-section-icon">{icon}</span>
          <div>
            <h3>{ui(title)}</h3>
            <p>{ui(description)}</p>
          </div>
        </div>
        {action}
      </div>
      <div className="project-workspace-section-body">{children}</div>
    </section>
  );
}

function ProjectSummaryField({ label, value }: { label: string; value: string }) {
  const ui = useCustomerTerminology();
  return (
    <div className="project-summary-field">
      <span>{ui(label)}</span>
      <strong>{value || "-"}</strong>
    </div>
  );
}

function ProjectTeamsEditor({
  draft,
  data,
  onChange,
  onPrimaryTeamChange,
}: {
  draft: ProjectWorkspaceDraft;
  data: AppData;
  onChange: React.Dispatch<React.SetStateAction<ProjectWorkspaceDraft>>;
  onPrimaryTeamChange: (teamID: string) => void;
}) {
  const ui = useCustomerTerminology();
  const options = teamSelectOptions(data);
  const selectedTeamIDs = new Set([draft.primary_team_id, ...draft.additional_teams.map((row) => row.team_id)].filter(Boolean));

  function updateAdditional(key: string, patch: Partial<ProjectTeamDraftRow>) {
    onChange((current) => ({
      ...current,
      additional_teams: current.additional_teams.map((row) => row.key === key ? { ...row, ...patch } : row),
    }));
  }

  return (
    <div className="project-teams-editor">
      <div className="project-team-editor-grid">
        <label className="field">
          <span>{tx("主团队")}<RequiredMark /></span>
          <Select value={draft.primary_team_id} onChange={(event) => onPrimaryTeamChange(event.target.value)} required>
            <option value="">{tx("请选择主团队")}</option>
            {options.map((option) => <option key={option.value} value={option.value}>{tx(option.label)}</option>)}
          </Select>
        </label>
        <TeamRoleField
          label={tx("团队角色")}
          role={draft.primary_role}
          includeLegacy={draft.primary_role === "team_leader"}
          onChange={(role) => onChange((current) => ({ ...current, primary_role: role }))}
        />
      </div>

      <div className="project-additional-teams">
        <h4>{tx("协作团队")}</h4>
        <div className="project-team-draft-list">
          {draft.additional_teams.map((row) => (
            <div className="project-team-draft-row" key={row.key}>
              <label className="field">
                <span>{tx("协作团队")}</span>
                <Select value={row.team_id} onChange={(event) => updateAdditional(row.key, { team_id: event.target.value })}>
                  <option value="">{tx("请选择协作团队")}</option>
                  {options.map((option) => (
                    <option
                      disabled={selectedTeamIDs.has(option.value) && option.value !== row.team_id}
                      key={option.value}
                      value={option.value}
                    >
                      {tx(option.label)}
                    </option>
                  ))}
                </Select>
              </label>
              <TeamRoleField
                label={tx("团队角色")}
                role={row.role}
                includeLegacy={row.role === "team_leader"}
                onChange={(role) => updateAdditional(row.key, { role })}
              />
              <Button variant="ghost" size="sm"
                className="text-button danger project-team-remove" aria-label={ui("移除团队")}
                onClick={() => onChange((current) => ({ ...current, additional_teams: current.additional_teams.filter((item) => item.key !== row.key) }))}
                title={ui("移除团队")}
                type="button"
              >
                {tx("删除")}
              </Button>
            </div>
          ))}
        </div>
        <Button variant="secondary" size="sm" className="project-add-team-button" onClick={() => onChange((current) => ({ ...current, additional_teams: [...current.additional_teams, teamDraftRow()] }))} type="button">
          <Plus size={16} />
          {tx(draft.additional_teams.length === 0 ? "添加协作团队" : "再添加一个团队")}
        </Button>
      </div>
    </div>
  );
}

function TeamRoleField({
  label,
  role,
  includeLegacy = false,
  onChange,
}: {
  label: string;
  role: ProjectTeam["role"];
  includeLegacy?: boolean;
  onChange: (role: ProjectTeam["role"]) => void;
}) {
  const ui = useCustomerTerminology();
  const labelID = useId();
  return (
    <label className="field">
      <span id={labelID}>{label}</span>
      <Select aria-labelledby={labelID} aria-describedby={`${labelID}-help`} value={role} onChange={(event) => onChange(event.target.value as ProjectTeam["role"])}>
        {includeLegacy ? <option value="team_leader">{tx("仅团队负责人（兼容）")}</option> : null}
        <option value="viewer">{tx("只读成员")}</option>
        <option value="developer">{tx("开发成员")}</option>
        <option value="maintainer">{tx("项目维护者")}</option>
      </Select>
      <small id={`${labelID}-help`}>{ui(projectTeamRoleDescription(role))}</small>
    </label>
  );
}

function projectTeamRoleDescription(role: ProjectTeam["role"]) {
  switch (role) {
    case "maintainer":
      return "可管理项目、成员和 Key，并可申请提额。";
    case "developer":
      return "可使用项目，并可为自己发放项目 Key。";
    case "viewer":
      return "可查看项目与有权查看的用量报表。";
    default:
      return "仅原团队负责人保留访问；选择新角色后可扩展到团队成员。";
  }
}

function normalizedProjectTeams(project: Project) {
  const links = project.teams?.slice() ?? [];
  if (project.team_id && !links.some((link) => link.team_id === project.team_id)) {
    links.unshift({ project_id: project.id, team_id: project.team_id, role: "team_leader", is_primary: true });
  }
  return links.map((link) => ({ ...link, is_primary: link.team_id === project.team_id || link.is_primary }));
}

function ProjectTeamsOverview({ data, project }: { data: AppData; project: Project }) {
  const ui = useCustomerTerminology();
  const links = normalizedProjectTeams(project);
  const primary = links.find((link) => link.is_primary);
  const additional = links.filter((link) => !link.is_primary);
  return (
    <div className="project-teams-overview">
      <div className={`project-primary-team-card${primary ? "" : " missing"}`}>
        <div className="project-team-card-title">
          <div>
            <strong>{tx("主团队")}</strong>
            <span className="project-team-kind">{ui("责任团队")}</span>
          </div>
          <p>{ui("负责项目成本归属、额度审批和最终责任。")}</p>
        </div>
        {primary ? <ProjectTeamAccessRow data={data} link={primary} /> : (
          <Alert variant="warning" compact><CircleAlert size={16} /><span>{ui("尚未设置主团队，请立即进入编辑模式完成配置。")}</span></Alert>
        )}
      </div>
      <div className="project-additional-teams">
        <div className="project-additional-teams-head">
          <div>
            <strong>{tx("协作团队")}</strong>
            <span>{ui("通过团队关系获得项目访问权限。")}</span>
          </div>
          <span>{countWithUnit(additional.length, "个团队", "team", "チーム")}</span>
        </div>
        {additional.length === 0 ? (
          <div className="empty project-team-empty"><UsersRound size={18} /><span>{ui("暂无协作团队。需要跨团队协作时可添加。")}</span></div>
        ) : (
          <div className="project-team-access-list">
            {additional.map((link) => <ProjectTeamAccessRow data={data} key={link.team_id} link={link} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function ProjectTeamAccessRow({ data, link }: { data: AppData; link: ProjectTeam }) {
  const ui = useCustomerTerminology();
  return (
    <div className="project-team-access-row">
      <div>
        <strong>{teamLabel(data, link.team_id)}</strong>
        <span>{ui(projectTeamRoleDescription(link.role))}</span>
      </div>
      <span className={`project-team-role role-${link.role}`}>{ui(projectTeamRoleLabel(link.role))}</span>
    </div>
  );
}

function projectTeamRoleLabel(role: ProjectTeam["role"]) {
  if (role === "team_leader") return "仅团队负责人（兼容）";
  if (role === "maintainer") return "项目维护者";
  if (role === "developer") return "开发成员";
  return "只读成员";
}

function ProjectMembersSection({
  data,
  project,
  onEditMember,
  onDeleteMember,
}: {
  data: AppData;
  project: Project;
  onEditMember: (member: AdminResource) => void;
  onDeleteMember: (member: AdminResource) => void;
}) {
  const ui = useCustomerTerminology();
  const members = projectMembersForProject(data, project.id);
  return (
    <div>
      <div className="project-access-inheritance-note">
        <UsersRound size={16} />
        <span>{ui("同一用户从多个团队或单独成员关系获得权限时，系统采用最高角色。")}</span>
      </div>
      <div className="project-member-list">
        {members.length === 0 ? (
          <div className="empty compact-empty">{ui("暂无项目成员")}</div>
        ) : members.map((member) => (
          <ProjectMemberRow
            key={member.id}
            data={data}
            member={member}
            onEdit={() => onEditMember(member)}
            onDelete={() => onDeleteMember(member)}
          />
        ))}
      </div>
    </div>
  );
}

function ProjectQuotaSection({
  data,
  project,
  onAction,
}: {
  data: AppData;
  project: Project;
  onAction: (action: ResourceAction<Project>) => void;
}) {
  const ui = useCustomerTerminology();
  const quota = projectQuotaPolicy(data, project);
  const [values, setValues] = useState<ProjectQuotaValues>(() => projectQuotaValues(quota));

  useEffect(() => {
    setValues(projectQuotaValues(quota));
  }, [project.id, quota]);

  const hasQuota = Boolean(quota);
  const quotaIssue = projectQuotaIssue(data, project);
  const pendingApproval = pendingProjectQuotaApproval(data, project);
  return (
    <div className="project-workspace-quota">
      <div className="quota-status-row">
        <div>
          <strong>{hasQuota ? ui("已配置项目专属额度") : ui("未配置项目专属额度")}</strong>
          <span>{tx("留空或填 0 表示该项不限额；Key 自身额度仍会叠加生效。")}</span>
        </div>
        <StatusPill status={values.status || "active"} />
      </div>

      {quotaIssue || pendingApproval ? (
        <div className="quota-request-banner">
          <div>
            <strong>{pendingApproval ? tx("已有额度提升申请待审批") : ui("最近触发了项目额度限制")}</strong>
            <span>
              {pendingApproval
                ? `${approvalTriggerLabel(pendingApproval.trigger)} ${pendingApproval.id}，${tx("可在审批记录中处理。")}`
                : `${formatNumber(quotaIssue?.count ?? 0)} ${tx("次额度不足，请填写希望提升后的目标额度再提交审批。")}`}
            </span>
          </div>
          {pendingApproval ? <StatusPill status="pending" label="待审批" /> : <StatusPill status="warning" label="需提升" />}
        </div>
      ) : null}

      <div className="project-quota-grid">
        {projectQuotaFields.map((field) => (
          <label className="field" key={field.key}>
            <span>{ui(field.label)}</span>
            <Input size="md"
              min="0"
              type="number"
              value={values[field.key]}
              onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
            />
          </label>
        ))}
        <label className="field">
          <span>{tx("状态")}</span>
          <Select value={values.status} onChange={(event) => setValues((current) => ({ ...current, status: event.target.value }))}>
            <option value="active">{tx("启用")}</option>
            <option value="disabled">{tx("停用")}</option>
          </Select>
        </label>
      </div>

      <div className="project-quota-actions">
        {quotaIssue && !pendingApproval ? (
          <Button
            variant="secondary"
            onClick={() => onAction({
              label: "提升额度申请",
              title: "提交项目额度提升审批",
              run: (ctx) => requestProjectQuotaIncrease(ctx, project, quota, values),
              doneMessage: () => `${project.name || project.id} 的额度提升申请已提交`,
            })}
            type="button"
          >
            {tx("提升额度申请")}
          </Button>
        ) : null}
        <Button
          variant="primary"
          onClick={() => onAction({
            label: "保存额度",
            title: "保存项目额度",
            run: (ctx) => saveProjectQuota(ctx, project, quota, values),
            doneMessage: () => `${project.name || project.id} 的额度已保存`,
          })}
          type="button"
        >
          {tx("保存额度")}
        </Button>
      </div>
    </div>
  );
}

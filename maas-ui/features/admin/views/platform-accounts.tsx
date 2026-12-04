import { RequiredMark, Alert, DataTableFrame, EmptyState, EmptyTableRow, ActionBar, Button, RefreshButton, FilterBar, Input, InputShell, Pagination, Select, ModalFooter, ModalFrame } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { type AdminUser, type AppData } from "../core/types";
import { firstActiveTeam, roleDisplayLabel, roleSelectOptions, userTeamIDs, userTeamLabels } from "../domain/entities";
import { tx } from "../i18n/runtime";
import { usePagination } from "../shared/pagination";
import { CustomerOnboardingDialog } from "./customer-onboarding";

export type PlatformAccountValues = Record<string, string>;

type AccountDialogState =
  | { mode: "create" }
  | { mode: "edit"; user: AdminUser }
  | { mode: "reset"; user: AdminUser };

export function PlatformAccountsView({
  variant,
  data,
  currentUser,
  loading,
  onReload,
  onCreate,
  onEdit,
  onResetPassword,
  onToggleStatus,
  onDelete,
  onOnboard,
}: {
  variant: "platform" | "team";
  data: AppData;
  currentUser: AdminUser;
  loading: boolean;
  onReload?: () => void;
  onCreate: (values: PlatformAccountValues) => Promise<boolean>;
  onEdit: (user: AdminUser, values: PlatformAccountValues) => Promise<boolean>;
  onResetPassword: (user: AdminUser, values: PlatformAccountValues) => Promise<boolean>;
  onToggleStatus: (user: AdminUser) => Promise<void>;
  onDelete: (user: AdminUser) => void;
  onOnboard?: (values: PlatformAccountValues) => Promise<boolean>;
}) {
  const ui = useCustomerTerminology();
  const isTeamView = variant === "team";
  const canOnboard = !isTeamView && currentUser.role.trim().toLowerCase() === "admin" && Boolean(onOnboard);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState(() => isTeamView ? "active" : "all");
  const [dialog, setDialog] = useState<AccountDialogState | null>(null);
  const roles = useMemo(() => roleSelectOptions(data), [data]);
  const filteredUsers = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return data.users.filter((user) => {
      const matchesQuery = !normalizedQuery || [user.name, user.description, user.username, ...(isTeamView ? [user.email] : [])]
        .some((value) => String(value ?? "").toLowerCase().includes(normalizedQuery));
      const matchesScope = isTeamView || scopeFilter === "all" || user.role === scopeFilter;
      const matchesStatus = statusFilter === "all" || normalizedStatus(user.status) === statusFilter;
      return matchesQuery && matchesScope && matchesStatus;
    });
  }, [data.users, isTeamView, query, scopeFilter, statusFilter]);
  const pagination = usePagination(filteredUsers.length, `${query}:${scopeFilter}:${statusFilter}`, 10);
  const visibleUsers = filteredUsers.slice(pagination.startIndex, pagination.endIndex);

  return (
    <section className={`platform-accounts-view list-card${isTeamView ? " team-accounts-view" : ""}`} aria-label={tx(isTeamView ? "团队用户列表" : "平台账户")}>
      <FilterBar className="platform-accounts-toolbar list-card-toolbar">
        <ActionBar>
          <Button variant="primary" onClick={() => setDialog({ mode: "create" })} type="button">
            <Plus size={14} />
            {tx(isTeamView ? "新增团队成员" : "新增用户")}
          </Button>
          {canOnboard ? <Button variant="primary" disabled={loading} onClick={() => setOnboardingOpen(true)} type="button"><Plus size={14} />{tx("开通客户")}</Button> : null}
        </ActionBar>

        <div className="platform-account-filters">
          <InputShell as="label" className="platform-account-search">
            <Search aria-hidden="true" size={14} />
            <Input
              aria-label={tx(isTeamView ? "搜索团队成员" : "搜索平台账号")}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tx("搜索")}
              type="search"
              value={query}
            />
          </InputShell>
          {!isTeamView ? (
            <label className="platform-account-select">
              <span>{tx("角色：")}</span>
              <Select aria-label={tx("角色筛选")} onChange={(event) => setScopeFilter(event.target.value)} value={scopeFilter}>
                <option value="all">{tx("全部角色")}</option>
                {roles.map((option) => <option key={option.value} value={option.value}>{tx(option.label)}</option>)}
              </Select>
            </label>
          ) : null}
          <label className="platform-account-select">
            <span>{tx("状态：")}</span>
            <Select aria-label={tx("状态筛选")} onChange={(event) => setStatusFilter(event.target.value)} value={statusFilter}>
              <option value="all">{tx("全部状态")}</option>
              <option value="active">{tx("已启用")}</option>
              <option value="disabled">{tx("已禁用")}</option>
            </Select>
          </label>
          {onReload && <RefreshButton onClick={onReload} refreshing={loading} />}
        </div>
      </FilterBar>

      <DataTableFrame label={tx(isTeamView ? "团队成员" : "用户管理")} footer={
        <Pagination
          alwaysVisible
          navigation="first-pages"
          pageSizeLabel={tx("每页条数")}
          pageSizeTemplate={tx("{count}/页")}
          pageSizes={[10, 20, 50]}
          pagination={pagination}
          summaryTemplate={tx("共 {total} 条数据")}
          totalItems={filteredUsers.length}
        />
      }>
        <table className="platform-account-table">
          <thead>
            <tr>
              <th>{tx("姓名")}</th>
              <th>{tx("备注")}</th>
              <th>{tx("用户名")}</th>
              {isTeamView ? <th>{tx("邮箱")}</th> : null}
              <th>{tx("角色")}</th>
              <th>{ui("团队")}</th>
              <th>{tx("状态")}</th>
              <th>{tx("创建时间")}</th>
              <th>{tx("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleUsers.length > 0 ? visibleUsers.map((user) => {
              const active = normalizedStatus(user.status) === "active";
              const isCurrentUser = user.id === currentUser.id;
              const teamsLabel = userTeamLabels(data, user);
              return (
                <tr key={user.id}>
                  <td>{user.name || "-"}</td>
                  <td>{user.description || "-"}</td>
                  <td>{user.username || "-"}</td>
                  {isTeamView ? <td>{user.email || "-"}</td> : null}
                  <td className="platform-account-role">{roleDisplayLabel(data, user.role)}</td>
                  <td title={teamsLabel}>{teamsLabel}</td>
                  <td><span className={`platform-account-status ${active ? "is-active" : "is-disabled"}`}>{tx(active ? "已启用" : "已禁用")}</span></td>
                  <td className="platform-account-created-at">{formatAccountTime(user.created_at)}</td>
                  <td>
                    <ActionBar className="platform-account-actions" size="sm">
                      <Button variant="secondary" size="sm"
                        disabled={loading || isCurrentUser}
                        onClick={() => void onToggleStatus(user)}
                        title={isCurrentUser ? tx("不能停用当前登录账号") : undefined}
                        type="button"
                      >
                        {tx(active ? "禁用" : "启用")}
                      </Button>
                      <Button variant="secondary" size="sm" disabled={loading} onClick={() => setDialog({ mode: "edit", user })} type="button">{tx("编辑")}</Button>
                      {!isTeamView ? <Button variant="secondary" size="sm" disabled={loading} onClick={() => setDialog({ mode: "reset", user })} type="button">{tx("重置密码")}</Button> : null}
                      <Button variant="ghost" size="sm" className="text-button danger" disabled={loading || isCurrentUser} onClick={() => onDelete(user)} type="button">{tx("删除")}</Button>
                    </ActionBar>
                  </td>
                </tr>
              );
            }) : (
              <EmptyTableRow columns={isTeamView ? 9 : 8}><EmptyState compact title={loading ? tx("加载中") : tx(isTeamView ? "暂无符合条件的团队成员" : "暂无符合条件的平台账号")} /></EmptyTableRow>
            )}
          </tbody>
        </table>
      </DataTableFrame>

      {onboardingOpen && canOnboard && onOnboard ? <CustomerOnboardingDialog onClose={() => setOnboardingOpen(false)} onSubmit={onOnboard} /> : null}
      {dialog ? (
        <PlatformAccountDialog
          data={data}
          currentUser={currentUser}
          loading={loading}
          variant={variant}
          state={dialog}
          onClose={() => setDialog(null)}
          onSubmit={async (values) => {
            const saved = await (dialog.mode === "create"
              ? onCreate(values)
              : dialog.mode === "edit"
                ? onEdit(dialog.user, values)
                : onResetPassword(dialog.user, values));
            setDialog(null);
            return saved;
          }}
        />
      ) : null}
    </section>
  );
}

function PlatformAccountDialog({
  state,
  data,
  currentUser,
  variant,
  loading,
  onClose,
  onSubmit,
}: {
  state: AccountDialogState;
  data: AppData;
  currentUser: AdminUser;
  variant: "platform" | "team";
  loading: boolean;
  onClose: () => void;
  onSubmit: (values: PlatformAccountValues) => Promise<boolean>;
}) {
  const ui = useCustomerTerminology();
  const isCreate = state.mode === "create";
  const isEdit = state.mode === "edit";
  const isTeamView = variant === "team";
  const user = state.mode === "create" ? null : state.user;
  const roles = roleSelectOptions(data);
  const defaultTeamID = firstActiveTeam(data)?.id || (isTeamView ? userTeamIDs(currentUser)[0] ?? "" : "");
  const [values, setValues] = useState<PlatformAccountValues>(() => ({
    name: user?.name ?? "",
    description: user?.description ?? "",
    role: user?.role ?? (isTeamView ? "user" : ""),
    username: user?.username ?? "",
    email: user?.email ?? "",
    team_id: isCreate ? defaultTeamID : user?.team_id ?? "",
    team_ids: userTeamIDs(user).filter((teamID) => teamID !== user?.team_id).join(", "),
    status: user?.status ?? "active",
    password: "",
    confirmPassword: "",
  }));
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onClose]);

  function update(key: string, value: string) {
    setValidationError("");
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missingBasic = (isCreate || isEdit) && (!values.name.trim() || (isTeamView ? !values.email.trim() : !values.role));
    const missingLogin = isCreate && (!values.username.trim() || !values.password || !values.confirmPassword);
    const missingReset = state.mode === "reset" && (!values.password || !values.confirmPassword);
    if (missingBasic || missingLogin || missingReset) {
      setValidationError(tx("请填写所有必填项"));
      return;
    }
    const changingPassword = isCreate || state.mode === "reset" || (isTeamView && isEdit && Boolean(values.password || values.confirmPassword));
    if (changingPassword && values.password !== values.confirmPassword) {
      setValidationError(tx("两次输入的密码不一致"));
      return;
    }
    // Consumer accounts never belong to a team.
    if (["consumer", "guest"].includes(values.role)) {
      await onSubmit({ ...values, team_id: "", team_ids: "" });
      return;
    }
    const teamID = values.team_id || defaultTeamID;
    if (isCreate && !isTeamView && !teamID) {
      setValidationError(ui("暂无可用的主团队，请联系平台管理员配置团队后重试"));
      return;
    }
    // The team member endpoint assigns the caller’s team.
    await onSubmit(isCreate && !isTeamView ? { ...values, team_id: teamID } : values);
  }

  const title = isCreate
    ? (isTeamView ? "新增团队成员" : "新增用户")
    : isEdit ? "编辑" : "重置密码";
  return (
    <div className="modal-backdrop platform-account-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !loading) onClose();
    }} role="presentation">
      <ModalFrame as="form" aria-labelledby="platform-account-dialog-title" className={`platform-account-dialog modal-frame${isTeamView ? " team-account-dialog" : ""} is-${state.mode}`} onSubmit={submit}>
        <header className="platform-account-dialog-header modal-fixed">
          <h2 id="platform-account-dialog-title">{ui(title)}</h2>
          <Button variant="ghost" size="sm" aria-label={tx("关闭")} disabled={loading} onClick={onClose} type="button"><X size={17} /></Button>
        </header>

        <div className="platform-account-dialog-body modal-scroll-body">
          {isCreate || isEdit ? (
            <AccountFormSection title="基本信息">
              <AccountField label="姓名" required>
                <Input size="md" autoFocus maxLength={80} onChange={(event) => update("name", event.target.value)} placeholder={tx("请输入")} value={values.name} />
              </AccountField>
              <AccountField label="备注">
                <Input size="md" maxLength={160} onChange={(event) => update("description", event.target.value)} placeholder={tx("请输入")} value={values.description} />
              </AccountField>
              {isTeamView ? (
                <AccountField label="邮箱" required>
                  <Input size="md" autoComplete="email" onChange={(event) => update("email", event.target.value)} placeholder={tx("请输入")} required type="email" value={values.email} />
                </AccountField>
              ) : null}
              {!isTeamView ? (
                <AccountField className="platform-account-role-field" label="角色">
                  <Select disabled={isEdit} onChange={(event) => update("role", event.target.value)} value={values.role}>
                    {isCreate ? <option value="">{tx("请选择")}</option> : null}
                    {roles.map((role) => <option key={role.value} value={role.value}>{tx(role.label)}</option>)}
                  </Select>
                </AccountField>
              ) : null}
            </AccountFormSection>
          ) : null}

          {isCreate && isTeamView ? (
            <p className="platform-account-form-hint">
              {ui("创建后将自动加入你负责的第一个活跃项目空间，项目角色为 developer（可发放 Key）。")}
            </p>
          ) : null}

          {isCreate || state.mode === "reset" || (isTeamView && isEdit) ? (
            <AccountFormSection title="登录信息">
              <AccountField label="用户名" required>
                <Input size="md"
                  autoFocus={state.mode === "reset"}
                  disabled={!isCreate}
                  maxLength={80}
                  onChange={(event) => update("username", event.target.value)}
                  placeholder={tx("请输入")}
                  value={values.username}
                />
              </AccountField>
              <AccountField label={state.mode === "reset" ? "新密码" : "密码"} required>
                <Input size="md" autoComplete="new-password" onChange={(event) => update("password", event.target.value)} placeholder={tx(isEdit ? "编辑时留空则不修改" : "请输入")} type="password" value={values.password} />
              </AccountField>
              <AccountField label={state.mode === "reset" ? "确认新密码" : "确认密码"} required>
                <Input size="md" autoComplete="new-password" onChange={(event) => update("confirmPassword", event.target.value)} placeholder={tx(isEdit ? "编辑时留空则不修改" : "请输入")} type="password" value={values.confirmPassword} />
              </AccountField>
            </AccountFormSection>
          ) : null}
          {validationError ? <Alert>{validationError}</Alert> : null}
        </div>

        <ModalFooter className="platform-account-dialog-actions modal-fixed">
          <Button variant="secondary" disabled={loading} onClick={onClose} type="button">{tx("取消")}</Button>
          <Button variant="primary" disabled={loading} type="submit">{loading ? tx("保存中") : tx("确定")}</Button>
        </ModalFooter>
      </ModalFrame>
    </div>
  );
}

export function AccountFormSection({ title, children }: { title: string; children: React.ReactNode }) {
  const ui = useCustomerTerminology();
  return (
    <section className="platform-account-form-section">
      <h3><i aria-hidden="true" />{ui(title)}</h3>
      <div className="platform-account-form-fields">{children}</div>
    </section>
  );
}

export function AccountField({
  label,
  required = false,
  className = "",
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const ui = useCustomerTerminology();
  return (
    <label className={`platform-account-field ${className}`.trim()}>
      <span>{ui(label)}{required && <RequiredMark />}</span>
      {children}
    </label>
  );
}

export function normalizedStatus(status: string) {
  return ["active", "enabled", "healthy"].includes(String(status).toLowerCase()) ? "active" : "disabled";
}

export function formatAccountTime(value?: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

import { Alert, InputShell, UnstyledButton, Input } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { deploymentPath } from "@/lib/deployment-path";
import { CheckCircle2, ChevronDown, ChevronRight, LogOut, Moon, Palette, Search, Sun, Wallet, X } from "lucide-react";
import { Fragment, memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SvgIcon } from "@/components/svg-icon";
import {
  appRole,
  filterNavItemByAccess,
  isNavItemActive,
  isNavParentItem,
  navGroupsForUser,
  normalizeSearchText,
  readRecentViews,
  standaloneViewMeta,
  topQuickActionsForUser,
  topSearchItemsForUser,
  topSearchResults,
} from "../core/navigation";
import { type AdminUser, type ApiContext, type AppData, type NavItem, type ViewKey } from "../core/types";
import { userInitial } from "../domain/labels";
import { LanguageSelect } from "../i18n/language-switcher";
import { AppearanceDrawer } from "./appearance-settings";
import type { Appearance } from "../domain/appearance";
import { type AppLanguage, displayText, tx } from "../i18n/runtime";
import { BalanceCard } from "./balance-card";
import { SidebarNavItem } from "./sidebar-nav-item";

export const Sidebar = memo(function Sidebar({
  activeView,
  onSelect,
  user,
  collapsed,
  onToggleCollapse,
  openGroups,
  onToggleGroup,
}: {
  activeView: ViewKey;
  language: AppLanguage;
  onSelect: (view: ViewKey) => void;
  user: AdminUser;
  collapsed: boolean;
  onToggleCollapse: () => void;
  openGroups: Record<string, boolean>;
  onToggleGroup: (title: string) => void;
}) {
  const ui = useCustomerTerminology();
  const visibleGroups = useMemo(() => navGroupsForUser(user)
    .map(group => ({ ...group, items: group.items.map(item => filterNavItemByAccess(item, user)).filter((item): item is NavItem => Boolean(item)) }))
    .filter(group => group.items.length > 0), [user]);
  return (
    <aside className={collapsed ? "sidebar collapsed" : "sidebar"}>
      <div className="brand">
        <img alt="" className="brand-logo" src={deploymentPath("/brand/tokencube-logo.svg")} />
        <span className="brand-name">TokenStation</span>
        <UnstyledButton className="sidebar-toggle" aria-label={collapsed ? tx("展开菜单") : tx("折叠菜单")} onClick={onToggleCollapse} title={collapsed ? tx("展开菜单") : tx("折叠菜单")} type="button">
          <SvgIcon name="ApplicationMenuOutlined" size={16} />
        </UnstyledButton>
      </div>
      <div className="sidebar-nav-scroll">
        {visibleGroups.map(group => {
          const groupOpen = collapsed || openGroups[group.title] !== false;
          return (
            <div className={groupOpen ? "nav-group" : "nav-group closed"} key={group.title}>
              <UnstyledButton aria-expanded={groupOpen} aria-hidden={collapsed || undefined} tabIndex={collapsed ? -1 : undefined} className={groupOpen ? "nav-title" : "nav-title closed"} onClick={() => onToggleGroup(group.title)} title={collapsed ? undefined : tx(groupOpen ? "点击收起" : "点击展开")} type="button">
                <span className="nav-title-label">
                  <span>{ui(group.title)}</span>
                </span>
                <ChevronDown className="nav-chevron" size={14} />
              </UnstyledButton>
              {groupOpen ? (
                <div className="nav">
                  {group.items.map(item => {
                    const Icon = item.icon;
                    if (isNavParentItem(item)) {
                      if (collapsed) {
                        return item.children.map(child => {
                          const ChildIcon = child.icon;
                          return (
                            <SidebarNavItem active={activeView === child.view} collapsed={collapsed} label={ui(child.label)} view={child.view} key={child.view} onSelect={() => onSelect(child.view)}>
                              <ChildIcon size={16} />
                            </SidebarNavItem>
                          );
                        });
                      }
                      const childOpen = openGroups[`nav:${item.label}`] !== false || isNavItemActive(item, activeView);
                      return (
                        <div className={childOpen ? "nav-branch" : "nav-branch closed"} key={item.label}>
                          <UnstyledButton
                            aria-expanded={childOpen}
                            className={isNavItemActive(item, activeView) ? "nav-item nav-parent active-parent" : "nav-item nav-parent"}
                            onClick={() => onToggleGroup(`nav:${item.label}`)}
                            type="button">
                            <Icon size={16} />
                            <span>{ui(item.label)}</span>
                            <ChevronDown className="nav-chevron" size={14} />
                          </UnstyledButton>
                          {childOpen ? (
                            <div className="nav-subnav">
                              {item.children.map(child => {
                                const ChildIcon = child.icon;
                                return (
                                  <UnstyledButton
                                    className={activeView === child.view ? "nav-item nav-child active" : "nav-item nav-child"}
                                    key={child.view}
                                    data-console-view={child.view}
                                    aria-current={activeView === child.view ? "page" : undefined}
                                    onClick={() => onSelect(child.view)}
                                    type="button">
                                    <ChildIcon size={16} />
                                    <span>{ui(child.label)}</span>
                                  </UnstyledButton>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      );
                    }
                    return (
                      <SidebarNavItem
                        active={activeView === item.view}
                        collapsed={collapsed}
                        label={ui(item.label)}
                        key={item.view}
                        view={item.view}
                        onSelect={() => onSelect(item.view)}>
                        <Icon size={16} />
                      </SidebarNavItem>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
});

export const PageHeader = memo(function PageHeader({ activeView, meta, user, onSelect }: { activeView: ViewKey; language: AppLanguage; meta: { title: string; description: string; eyebrow?: string }; user: AdminUser; onSelect?: (view: ViewKey) => void }) {
  const ui = useCustomerTerminology();
  const path = navPathForView(user, activeView);
  const pathGroup = path.group || pageHeaderFallbackGroup(activeView, user);
  const trail = [pathGroup, path.parent].filter(Boolean).map(ui);
  return (
    <header className="page-header page-context-header">
      <nav className="page-breadcrumb" aria-label={tx("当前位置")}>
        {onSelect ? <UnstyledButton onClick={() => onSelect("overview")}>TokenStation</UnstyledButton> : <span>TokenStation</span>}
        {trail.map((label, index) => (
          <Fragment key={index}>
            <ChevronRight aria-hidden="true" className="page-breadcrumb-separator" size={13} />
            <span title={label}>{label}</span>
          </Fragment>
        ))}
        <ChevronRight aria-hidden="true" className="page-breadcrumb-separator" size={13} />
        <span className="current" aria-current="page" role={activeView === "billing" ? "heading" : undefined}
          aria-level={activeView === "billing" ? 1 : undefined} title={ui(path.label || meta.title)}>{ui(path.label || meta.title)}</span>
      </nav>
    </header>
  );
});

export function StatusStack({ error, notice, onClearError, onClearNotice }: { error: string; notice: string; onClearError: () => void; onClearNotice: () => void }) {
  const ui = useCustomerTerminology();
  const dismissNotice = useEffectEvent(onClearNotice);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => dismissNotice(), 4000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  return (
    <>
      {error ? (
        <div className="status-stack">
          <Alert actions={<UnstyledButton className="icon-button subtle" onClick={onClearError} aria-label={tx("关闭")} type="button">
            <X size={14} />
          </UnstyledButton>}>{ui(error)}</Alert>
        </div>
      ) : null}
      {notice && typeof document !== "undefined" ? createPortal(
        <Alert className="console-toast" variant="success" compact>
          <CheckCircle2 aria-hidden="true" size={17} />
          <span>{ui(notice)}</span>
          <UnstyledButton className="console-toast-dismiss" onClick={onClearNotice} aria-label={tx("关闭")} type="button">
            <X size={16} />
          </UnstyledButton>
        </Alert>,
        document.body,
      ) : null}
    </>
  );
}

export function navPathForView(user: AdminUser, view: ViewKey) {
  for (const group of navGroupsForUser(user)) {
    for (const item of group.items) {
      const filtered = filterNavItemByAccess(item, user);
      if (!filtered) continue;
      if (isNavParentItem(filtered)) {
        const child = filtered.children.find(entry => entry.view === view);
        if (child) return { group: group.title, parent: filtered.label, label: child.label };
      } else if (filtered.view === view) {
        return { group: group.title, parent: "", label: filtered.label };
      }
    }
  }
  return { group: "", parent: "", label: standaloneViewMeta[view]?.title ?? view };
}

export function pageHeaderFallbackGroup(view: ViewKey, user: AdminUser) {
  if (view === "gateway") {
    const role = appRole(user.role);
    if (role === "team_leader") return "团队管理";
    if (role === "user" || role === "consumer") return "开始使用";
    return "接入参考";
  }
  return "";
}

type TopNavProps = {
  activeView: ViewKey;
  api: ApiContext;
  user: AdminUser;
  theme: "light" | "dark";
  language: AppLanguage;
  onLanguageChange: (language: AppLanguage) => void;
  sidebarCollapsed: boolean;
  onSelectView: (view: ViewKey) => void;
  onThemeToggle: () => void;
  onToggleSidebar: () => void;
  onLogout: () => void;
  appearance: Appearance;
  onAppearanceChange: (next: Appearance) => void;
};

// The top bar no longer owns a light/dark toggle: the appearance drawer does.
export const TopNav = memo(function TopNav({ activeView, api, user, theme: _theme, language, sidebarCollapsed, onLanguageChange, onSelectView, onThemeToggle: _onThemeToggle, onToggleSidebar, onLogout, appearance, onAppearanceChange }: TopNavProps) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const isGuest = appRole(user.role) === "consumer";
  const accountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function closeAccount(event: MouseEvent) {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    }
    window.addEventListener("mousedown", closeAccount);
    return () => window.removeEventListener("mousedown", closeAccount);
  }, []);

  return (
    <header className="topbar console-topbar">
      <UnstyledButton
        aria-label={sidebarCollapsed ? tx("展开菜单") : tx("折叠菜单")}
        className="console-topbar-menu"
        onClick={onToggleSidebar}
        title={sidebarCollapsed ? tx("展开菜单") : tx("折叠菜单")}
        type="button">
        <SvgIcon name="ApplicationMenuOutlined" size={16} />
      </UnstyledButton>
      <div className="console-topbar-spacer" />
      <LanguageSelect className="console-topbar-language" language={language} onChange={onLanguageChange} />
      <UnstyledButton
        aria-haspopup="dialog"
        aria-label={tx("外观设置")}
        className="console-topbar-icon"
        onClick={() => setAppearanceOpen(true)}
        title={tx("外观设置")}
        type="button">
        <Palette size={17} />
      </UnstyledButton>
      {isGuest || appRole(user.role) === "team_leader" ? <BalanceCard activeView={activeView} api={api} teamID={appRole(user.role) === "team_leader" ? user.team_id : undefined} onSelectView={onSelectView} /> : null}
      <div className="console-topbar-account" ref={accountRef}>
        <UnstyledButton aria-expanded={accountOpen} aria-haspopup="menu" aria-label={tx("个人中心")} className="console-topbar-account-trigger" onClick={() => setAccountOpen(value => !value)} type="button">
          <span className="console-topbar-avatar">{userInitial(user)}</span>
          <span className="console-topbar-identity">
            <strong>{displayText(user.name) || user.username}</strong>
          </span>
          <ChevronDown className={accountOpen ? "open" : ""} size={14} />
        </UnstyledButton>
        {accountOpen ? (
          <div className="console-account-menu" role="menu" aria-label={tx("个人中心")}>
            <div className="console-account-menu-profile">
              <span className="console-topbar-avatar">{userInitial(user)}</span>
              <span className="console-topbar-identity">
                <strong>{user.username}</strong>
                {user.email ? <small>{user.email}</small> : null}
              </span>
            </div>
            {isGuest ? (
              <a href={deploymentPath("/balance-recharge/")} role="menuitem">
                <Wallet size={15} />
                <span>{tx("余额充值")}</span>
              </a>
            ) : null}
            <UnstyledButton onClick={onLogout} role="menuitem" type="button">
              <LogOut size={15} />
              <span>{tx("退出登录")}</span>
            </UnstyledButton>
          </div>
        ) : null}
      </div>
      <AppearanceDrawer open={appearanceOpen} appearance={appearance} onChange={onAppearanceChange} onClose={() => setAppearanceOpen(false)} />
    </header>
  );
});

export function StandardTopNav({ activeView, data, user, theme, onSelectView, onThemeToggle }: TopNavProps & { data: AppData }) {
  const ui = useCustomerTerminology();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [recentViews, setRecentViews] = useState<ViewKey[]>(() => readRecentViews());
  const searchItems = topSearchItemsForUser(user, data);
  const normalizedQuery = normalizeSearchText(query);
  const results = topSearchResults(searchItems, appRole(user.role), normalizedQuery, recentViews);
  const showResults = open && (query.trim().length > 0 || results.length > 0);
  const quickActions = topQuickActionsForUser(user);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    setRecentViews(readRecentViews());
  }, [activeView]);

  function openResult(view: ViewKey) {
    setQuery("");
    setOpen(false);
    onSelectView(view);
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setQuery("");
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (event.key === "Enter" && results[0]) {
      event.preventDefault();
      openResult(results[0].view);
    }
  }

  return (
    <header className="topbar">
      <div className="top-search-wrap">
        <InputShell as="label" className={showResults ? "top-search active" : "top-search"} aria-label={tx("搜索控制台")}>
          <Search size={16} />
          <Input size="md"
            ref={inputRef}
            value={query}
            onBlur={() => window.setTimeout(() => setOpen(false), 120)}
            onChange={event => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleSearchKeyDown}
            placeholder={tx("搜索模型、Provider、日志...")}
          />
          <span>⌘K</span>
        </InputShell>
        {showResults ? (
          <div className="top-search-panel" role="listbox" aria-label={tx("搜索结果")} onMouseDown={event => event.preventDefault()}>
            {results.length > 0 ? (
              results.map(item => {
                const Icon = item.icon;
                return (
                  <UnstyledButton
                    className={item.view === activeView ? "top-search-result active" : "top-search-result"}
                    key={item.id}
                    onClick={() => openResult(item.view)}
                    role="option"
                    type="button"
                    aria-selected={item.view === activeView}>
                    <span className={`top-search-result-icon ${item.tone ?? "page"}`}>
                      <Icon size={16} />
                    </span>
                    <span className="top-search-result-body">
                      <strong>{ui(item.label)}</strong>
                      <small>
                        {tx(item.group)} · {tx(item.description)}
                      </small>
                    </span>
                    <span className="top-search-result-action">{tx("打开")}</span>
                  </UnstyledButton>
                );
              })
            ) : (
              <div className="top-search-empty">
                <strong>{tx("没有找到匹配入口")}</strong>
                <span>{tx("请尝试搜索模型、Key、用量、日志或设置。")}</span>
              </div>
            )}
          </div>
        ) : null}
      </div>
      <div className="topbar-spacer" />
      <div className="topbar-actions">
        <div className="top-quick-actions" aria-label={tx("常用操作")}>
          {quickActions.map(item => {
            const Icon = item.icon;
            return (
              <UnstyledButton className={item.view === activeView ? "top-icon-button active" : "top-icon-button"} key={item.view} onClick={() => openResult(item.view)} title={ui(item.label)} type="button">
                <Icon size={17} />
              </UnstyledButton>
            );
          })}
        </div>
        <UnstyledButton className="top-icon-button" onClick={onThemeToggle} title={tx("切换主题")} type="button">
          {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
        </UnstyledButton>
      </div>
    </header>
  );
}

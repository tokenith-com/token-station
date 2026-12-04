import { RequiredMark, DataTableFrame, EmptyState, EmptyTableRow, ActionBar, Button, RefreshButton, FilterBar, Input, InputShell, Pagination, ModalFooter, ModalFrame } from "@/components/ui";
import { Search, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { type AdminResource, type AppData, type ModalState, type ResourceConfig } from "../core/types";
import { roleDisplayName, stringifyValue } from "../domain/entities";
import { tx } from "../i18n/runtime";
import { roleConfig } from "../resources/settings-config";

import { usePagination } from "../shared/pagination";

export function RoleManagementView({
  data,
  loading,
  onReload,
  onEdit,
  onDelete,
}: {
  data: AppData;
  loading: boolean;
  onReload?: () => void;
  onEdit: (config: ResourceConfig<AdminResource>, item: AdminResource) => void;
  onDelete: (config: ResourceConfig<AdminResource>, item: AdminResource) => void;
}) {
  const config = useMemo(() => roleConfig(), []);
  const [query, setQuery] = useState("");
  const roles = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return config.list(data).filter((item) => {
      if (!normalizedQuery) return true;
      return [roleDisplayName(item), item.description, stringifyValue(item.fields?.role_key)]
        .some((value) => String(value ?? "").toLowerCase().includes(normalizedQuery));
    });
  }, [config, data, query]);
  const pagination = usePagination(roles.length, query, 10);
  const visibleRoles = roles.slice(pagination.startIndex, pagination.endIndex);

  return (
    <section className="role-management-view list-card">
      <FilterBar className="role-management-toolbar list-card-toolbar">
        <InputShell as="label" className="role-management-search">
          <Search aria-hidden="true" size={15} />
          <Input
            aria-label={tx("搜索角色")}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tx("搜索")}
            type="search"
            value={query}
          />
        </InputShell>
        {onReload && <RefreshButton onClick={onReload} refreshing={loading} />}
      </FilterBar>

      <DataTableFrame label={tx("角色配置")} footer={
        <Pagination
          alwaysVisible
          navigation="nearby-pages"
          pageSizeLabel={tx("每页数量")}
          pageSizeTemplate={tx("{count}/页")}
          pageSizes={[10, 20, 50]}
          pagination={pagination}
          summaryTemplate={tx("共 {total} 条数据")}
          totalItems={roles.length}
        />
      }>
        <table className="role-management-table">
          <thead>
            <tr>
              <th>{tx("角色名称")}</th>
              <th>{tx("备注")}</th>
              <th>{tx("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRoles.length > 0 ? visibleRoles.map((item) => {
              const isBuiltInAdmin = stringifyValue(item.fields?.role_key) === "admin";
              return (
                <tr key={item.id}>
                  <td>{roleDisplayName(item)}</td>
                  <td>{item.description || "-"}</td>
                  <td>
                    {!isBuiltInAdmin ? (
                      <ActionBar className="role-management-actions" size="sm">
                        <Button variant="secondary" size="sm" disabled={loading} onClick={() => onEdit(config, item)} type="button">{tx("编辑")}</Button>
                        <Button variant="ghost" size="sm" className="text-button danger" disabled={loading} onClick={() => onDelete(config, item)} type="button">{tx("删除")}</Button>
                      </ActionBar>
                    ) : null}
                  </td>
                </tr>
              );
            }) : (
              <EmptyTableRow columns={3}><EmptyState compact title={loading ? tx("加载中") : tx("暂无符合条件的角色")} /></EmptyTableRow>
            )}
          </tbody>
        </table>
      </DataTableFrame>
    </section>
  );
}

export function RoleManagementEditModal({
  state,
  loading,
  onClose,
  onSave,
}: {
  state: ModalState<AdminResource>;
  loading: boolean;
  onClose: () => void;
  onSave: (values: Record<string, string>) => void;
}) {
  const item = state.item;
  const originalValues = useMemo(() => item && state.config.toForm ? state.config.toForm(item) : {}, [item, state.config]);
  const name = item ? roleDisplayName(item) : "";
  const [description, setDescription] = useState(() => item?.description ?? "");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onClose]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    onSave({
      ...originalValues,
      name: nextName,
      display_name: nextName,
      description: description.trim(),
    });
  }

  return (
    <div
      className="modal-backdrop role-management-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
      role="presentation"
    >
      <ModalFrame as="form" aria-labelledby="role-management-dialog-title" className="role-management-dialog modal-frame" onSubmit={submit}>
        <header className="role-management-dialog-header modal-fixed">
          <h2 id="role-management-dialog-title">{tx("编辑")}</h2>
          <Button variant="ghost" size="sm" aria-label={tx("关闭")} disabled={loading} onClick={onClose} type="button"><X size={17} /></Button>
        </header>
        <div className="role-management-dialog-body modal-scroll-body">
          <section className="role-management-form-section">
            <h3><i aria-hidden="true" />{tx("基本信息")}</h3>
            <div className="role-management-fields">
              <label className="field">
                <span>{tx("角色名称")}<RequiredMark /></span>
                <Input size="md" disabled placeholder={tx("请输入")} value={name} />
              </label>
              <label className="field">
                <span>{tx("备注")}：</span>
                <Input size="md" autoFocus onChange={event => setDescription(event.target.value)} placeholder={tx("请输入")} value={description} />
              </label>
            </div>
          </section>
        </div>
        <ModalFooter className="role-management-dialog-actions modal-fixed">
          <Button variant="secondary" disabled={loading} onClick={onClose} type="button">{tx("取消")}</Button>
          <Button variant="primary" disabled={loading} type="submit">{loading ? tx("保存中") : tx("确定")}</Button>
        </ModalFooter>
      </ModalFrame>
    </div>
  );
}

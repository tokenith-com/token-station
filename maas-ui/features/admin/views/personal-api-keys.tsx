import { useState } from "react";
import { DataTableFrame, EmptyState, EmptyTableRow, ActionBar, FilterBar, Button, RefreshButton, Input, InputShell, Pagination } from "@/components/ui";
import { Plus, Search } from "lucide-react";
import type { APIKey } from "../core/types";
import { tx } from "../i18n/runtime";
import { APIKeyValue } from "../shared/api-key-value";
import { formatAccountTime, normalizedStatus } from "./platform-accounts";
import { usePagination } from "../shared/pagination";

export function PersonalAPIKeysView({
  keys,
  loading,
  onReload,
  onCreate,
  onDelete,
  onToggleStatus,
}: {
  keys: APIKey[];
  loading: boolean;
  onReload?: () => void;
  onCreate: () => void;
  onDelete: (key: APIKey) => void;
  onToggleStatus: (key: APIKey) => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const filteredKeys = normalizedQuery ? keys.filter(key => [key.name, key.id].some(value => value?.toLowerCase().includes(normalizedQuery))) : keys;
  const pagination = usePagination(filteredKeys.length, query, 10);
  const visibleKeys = filteredKeys.slice(pagination.startIndex, pagination.endIndex);

  return (
    <section className="platform-accounts-view personal-api-keys-view list-card" aria-label={tx("API Key 管理")}>
      <FilterBar className="personal-api-keys-toolbar list-card-toolbar">
        <InputShell className="search-box">
          <Search size={15} aria-hidden="true" />
          <Input aria-label={tx("搜索 API Key")} placeholder={tx("搜索 API Key")} value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </InputShell>
        <ActionBar>
          {onReload && <RefreshButton onClick={onReload} refreshing={loading} />}
          <Button variant="primary" disabled={loading} onClick={onCreate} type="button">
            <Plus size={14} />
            {tx("新建 API Key")}
          </Button>
        </ActionBar>
      </FilterBar>

      <DataTableFrame label="API Key" footer={
        <Pagination
          alwaysVisible
          navigation="first-pages"
          pageSizeLabel={tx("每页条数")}
          pageSizeTemplate={tx("{count}/页")}
          pageSizes={[10, 20, 50]}
          pagination={pagination}
          summaryTemplate={tx("共 {total} 条数据")}
          totalItems={filteredKeys.length}
        />
      }>
        <table className="platform-account-table personal-api-key-table">
          <thead>
            <tr>
              <th>{tx("名称")}</th>
              <th>{tx("Key 值")}</th>
              <th>{tx("状态")}</th>
              <th>{tx("创建时间")}</th>
              <th>{tx("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleKeys.length > 0 ? (
              visibleKeys.map(key => {
                const active = normalizedStatus(key.status) === "active";
                return (
                  <tr key={key.id}>
                    <td>{key.name || "-"}</td>
                    <td>
                      <APIKeyValue apiKey={key} />
                    </td>
                    <td>
                      <span className={`platform-account-status ${active ? "is-active" : "is-disabled"}`}>{tx(active ? "生效中" : "已禁用")}</span>
                    </td>
                    <td>{formatAccountTime(key.created_at)}</td>
                    <td>
                      <ActionBar className="platform-account-actions" size="sm">
                        <Button variant="secondary" size="sm" disabled={loading} onClick={() => onToggleStatus(key)} type="button">
                          {tx(active ? "禁用" : "启用")}
                        </Button>
                        <Button variant="ghost" size="sm" className="text-button danger" disabled={loading} onClick={() => onDelete(key)} type="button">
                          {tx("删除")}
                        </Button>
                      </ActionBar>
                    </td>
                  </tr>
                );
              })
            ) : (
              <EmptyTableRow columns={5}><EmptyState compact title={loading ? tx("加载中") : normalizedQuery ? tx("未找到匹配的 API Key") : tx("暂无 API Key")} /></EmptyTableRow>
            )}
          </tbody>
        </table>
      </DataTableFrame>
    </section>
  );
}

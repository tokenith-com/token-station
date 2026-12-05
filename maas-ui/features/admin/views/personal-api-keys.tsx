import { useState } from "react";
import { DataList, EmptyState, ActionBar, Button, RefreshButton, Input, InputShell, RowActionButton } from "@/components/ui";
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

  return <DataList
    label={tx("API Key 管理")}
    layoutClassName="personal-api-keys-view"
    filters={<>
      <InputShell>
        <Search size={15} aria-hidden="true" />
        <Input aria-label={tx("搜索 API Key")} placeholder={tx("搜索 API Key")} type="search"
          value={query} onChange={event => setQuery(event.target.value)} />
      </InputShell>
      <ActionBar>
        {onReload && <RefreshButton onClick={onReload} refreshing={loading} />}
        <Button variant="primary" disabled={loading} onClick={onCreate}><Plus size={14} />{tx("新建 API Key")}</Button>
      </ActionBar>
    </>}
    rows={visibleKeys}
    rowKey={key => key.id}
    empty={<EmptyState compact title={tx(loading ? "加载中" : normalizedQuery ? "未找到匹配的 API Key" : "暂无 API Key")} />}
    pagination={{
      alwaysVisible: true,
      navigation: "first-pages",
      pageSizeLabel: tx("每页条数"),
      pageSizeTemplate: tx("{count}/页"),
      pageSizes: [10, 20, 50],
      pagination,
      summaryTemplate: tx("共 {total} 条数据"),
      totalItems: filteredKeys.length,
    }}
    columns={[
      { key: "name", header: tx("名称"), cell: key => key.name || "-" },
      { key: "value", header: tx("Key 值"), cell: key => <APIKeyValue apiKey={key} /> },
      { key: "status", header: tx("状态"), cell: key => {
        const active = normalizedStatus(key.status) === "active";
        return <span className={`platform-account-status ${active ? "is-active" : "is-disabled"}`}>{tx(active ? "生效中" : "已禁用")}</span>;
      } },
      { key: "created", header: tx("创建时间"), cell: key => formatAccountTime(key.created_at) },
    ]}
    rowActions={key => <>
      <RowActionButton disabled={loading} onClick={() => onToggleStatus(key)}>
        {tx(normalizedStatus(key.status) === "active" ? "禁用" : "启用")}
      </RowActionButton>
      <RowActionButton destructive disabled={loading} onClick={() => onDelete(key)}>{tx("删除")}</RowActionButton>
    </>}
  />;
}

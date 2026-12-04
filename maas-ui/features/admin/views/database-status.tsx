import { ActionBar, Alert, RefreshButton, DataTable, EmptyState, MetricCard, MetricGrid, SettingsGroup, SettingsPanel, StatusBadge, Workspace, WorkspacePanel } from "@/components/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DatabaseStatus, SchemaEvolutionStatus } from "../core/database-status";
import type { ApiContext } from "../core/types";
import { formatBytes, formatTime } from "../domain/formatting";
import { evolutionReasonText } from "../i18n/db-evolution-reasons";
import { formatLocaleNumber, formatTranslationTemplate, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError } from "../resources/payloads";

type StatusSnapshot = {
  database: DatabaseStatus;
  schema: SchemaEvolutionStatus | null;
  checkedAt: Date;
};

async function readSchemaStatus(api: ApiContext, signal: AbortSignal): Promise<SchemaEvolutionStatus | null> {
  try {
    const response = await adminFetch(api, "/api/admin/system/schema-status", { signal });
    return response.ok ? await response.json() : null;
  } catch (error) {
    if (signal.aborted || isAuthExpiredError(error)) throw error;
    return null;
  }
}

export function DatabaseStatusView({ api }: { api: ApiContext }) {
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await adminFetch(api, "/api/admin/system/db-status", { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const database: DatabaseStatus = await response.json();
      if (signal.aborted) return;
      const schema = await readSchemaStatus(api, signal);
      if (!signal.aborted) setSnapshot({ database, schema, checkedAt: new Date() });
    } catch (cause) {
      if (!signal.aborted && !isAuthExpiredError(cause)) {
        setError(cause instanceof Error ? cause.message : tx("加载失败"));
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    return () => inFlight.current?.abort();
  }, [refresh]);

  return (
    <Workspace role="region" aria-label={tx("数据库状态")} aria-busy={loading}>
      <WorkspacePanel stack>
        <ActionBar>
          <RefreshButton onClick={() => void refresh()} refreshing={loading} />
          {snapshot && <time dateTime={snapshot.checkedAt.toISOString()}>
            {formatTranslationTemplate(tx("上次检测：{time}"), {
              time: new Intl.DateTimeFormat(languageLocale(), { timeStyle: "medium" }).format(snapshot.checkedAt),
            })}
          </time>}
        </ActionBar>
        {error && <Alert compact title={tx("加载失败")}>{error}</Alert>}
        {loading && !snapshot && <EmptyState compact announce title={tx("加载中")} />}
        {snapshot && <>
          <DatabaseOverview database={snapshot.database} schema={snapshot.schema} />
          <div>
            <DatabaseConnection database={snapshot.database} />
            <DatabaseEvolution schema={snapshot.schema} />
            <DatabasePools pools={snapshot.database.pools} />
          </div>
        </>}
      </WorkspacePanel>
    </Workspace>
  );
}

function DatabaseOverview({ database, schema }: Pick<StatusSnapshot, "database" | "schema">) {
  return (
    <MetricGrid compact aria-label={tx("数据库概览")}>
      <MetricCard label={tx("连接状态")} value={
        <StatusBadge tone={database.connection_ok ? "success" : "danger"}>{database.connection_ok ? tx("正常") : tx("异常")}</StatusBadge>
      } />
      <MetricCard label={tx("演进状态")} value={schema
        ? <StatusBadge tone={schema.ready ? "success" : "warning"}>{schema.ready ? tx("就绪") : tx("未就绪")}</StatusBadge>
        : <StatusBadge>{tx("暂不可用")}</StatusBadge>
      } />
      <MetricCard compactValue label={tx("数据库类型")} value={database.database_type === "postgres" ? "PostgreSQL" : "SQLite"} />
      <MetricCard compactValue label={tx("运行环境")} value={database.is_docker ? tx("Docker 容器") : tx("本地进程")} />
    </MetricGrid>
  );
}

function DatabaseConnection({ database }: { database: DatabaseStatus }) {
  const title = tx("数据库连接信息");
  const url = database.database_url;
  const files = database.sqlite_files;
  const sizes = files ? [
    [tx("数据库文件"), files.database_bytes],
    ["WAL", files.wal_bytes],
    ["SHM", files.shm_bytes],
  ] as const : [];
  const hasFiles = sizes.some(([, size]) => size !== undefined);
  const insecure = url && URL.canParse(url) && new URL(url).searchParams.getAll("sslmode").includes("disable");

  return (
    <SettingsPanel heading={title} aria-label={title}>
      <SettingsGroup>
        <div><dt>{tx("连接串")}</dt><dd>{url ? <code>{displayDatabaseURL(url)}</code> : "—"}</dd></div>
        {database.postgres_version &&
          <div><dt>PostgreSQL {tx("版本")}</dt><dd>{database.postgres_version.split("\n")[0]}</dd></div>}
      </SettingsGroup>
      {insecure && (
        <Alert variant="warning" compact>{tx("当前连接未启用 TLS 加密（sslmode=disable），生产环境建议开启 SSL/TLS。")}</Alert>
      )}
      {hasFiles && <SettingsGroup heading={tx("SQLite 文件体积")}>
        {sizes.map(([label, size]) => size === undefined ? null : (
          <div key={label}><dt>{label}</dt><dd>{formatBytes(size)}</dd></div>
        ))}
      </SettingsGroup>}
    </SettingsPanel>
  );
}

function displayDatabaseURL(url: string) {
  return url.replace(/^(postgres(?:ql)?:\/\/[^:@/?#]*:)((?:%2a)+)(?=@)/i,
    (_, prefix: string, mask: string) => prefix + "*".repeat(mask.length / 3));
}

function DatabaseEvolution({ schema }: { schema: SchemaEvolutionStatus | null }) {
  const title = tx("数据库演进与兼容状态");
  if (!schema) return (
    <SettingsPanel heading={title} aria-label={title}>
      <Alert variant="info" compact>{tx("数据库演进状态不可用；请查看服务器日志")}</Alert>
    </SettingsPanel>
  );

  const { compatibility, instances = [], backfills = [] } = schema;
  const migrations = [
    ...(schema.pending_expand ?? []).map(row => ({ ...row, phase: "expand" })),
    ...(schema.pending_contract ?? []).map(row => ({ ...row, phase: "contract" })),
  ];
  const pendingBackfills = backfills.filter(row => row.state !== "complete").length;

  return <>
    <SettingsPanel heading={title} aria-label={title}>
      {!schema.ready && <Alert variant="warning" compact>{evolutionReasonText(schema)}</Alert>}
      <SettingsGroup compact>
        <div><dt>{tx("数据库状态版本")}</dt><dd>{formatLocaleNumber(schema.schema_version)}</dd></div>
        <div><dt>{tx("目标版本")}</dt><dd>{compatibility ? formatLocaleNumber(compatibility.target) : "—"}</dd></div>
        <div><dt>{tx("兼容范围")}</dt><dd>{compatibility
          ? `${formatLocaleNumber(compatibility.min_compatible)} – ${formatLocaleNumber(compatibility.max_compatible)}`
          : "—"}</dd></div>
        <div><dt>{tx("待执行迁移")}</dt><dd>{formatLocaleNumber(migrations.length)}</dd></div>
        <div>
          <dt>{tx("数据回填")}</dt>
          <dd>
            {backfills.length > 0 && <div>{formatTranslationTemplate(tx("{count} 项记录"), { count: formatLocaleNumber(backfills.length) })}</div>}
            {pendingBackfills > 0
              ? formatTranslationTemplate(tx("{count} 项尚未完成"), { count: formatLocaleNumber(pendingBackfills) })
              : tx("无待执行回填")}
          </dd>
        </div>
        <div><dt>{tx("在线实例")}</dt><dd>{formatLocaleNumber(instances.length)}</dd></div>
      </SettingsGroup>
    </SettingsPanel>
    {migrations.length > 0 && <SettingsPanel heading={tx("待执行迁移详情")}>
      <DataTable label={tx("待执行迁移详情")} rows={migrations} rowKey={row => `${row.phase}:${row.version}`} columns={[
        { key: "version", header: tx("版本"), numeric: true, cell: row => formatLocaleNumber(row.version) },
        { key: "phase", header: tx("迁移阶段"), cell: row => <code>{row.phase}</code> },
        { key: "name", header: tx("迁移名称"), cell: row => row.name },
      ]} />
    </SettingsPanel>}
    {backfills.length > 0 && <SettingsPanel heading={tx("回填记录")}>
      <DataTable label={tx("回填记录")} rows={backfills} rowKey={row => row.id} columns={[
        { key: "id", header: tx("回填标识"), cell: row => <code>{row.id}</code> },
        { key: "state", header: tx("状态"), cell: row => backfillStatus(row.state) },
        { key: "remaining", header: tx("剩余记录"), numeric: true, cell: row => row.remaining >= 0 ? formatLocaleNumber(row.remaining) : "—" },
      ]} />
    </SettingsPanel>}
    {instances.length > 0 && <SettingsPanel heading={tx("在线实例详情")}>
      <DataTable label={tx("在线实例详情")} rows={instances} rowKey={row => row.instance_id} columns={[
        { key: "id", header: tx("实例 ID"), cell: row => <code>{row.instance_id}</code> },
        { key: "release", header: tx("版本"), cell: row => row.release },
        { key: "heartbeat", header: tx("最近心跳"), cell: row => formatTime(row.last_seen) },
      ]} />
    </SettingsPanel>}
  </>;
}

function backfillStatus(state: string) {
  switch (state) {
    case "complete": return <StatusBadge tone="success">{tx("完成")}</StatusBadge>;
    case "running": return <StatusBadge tone="info">{tx("运行中")}</StatusBadge>;
    case "pending": return <StatusBadge tone="warning">{tx("待执行")}</StatusBadge>;
    default: return <StatusBadge>{state}</StatusBadge>;
  }
}

function DatabasePools({ pools }: { pools: DatabaseStatus["pools"] }) {
  const rows = Object.entries(pools ?? {}).map(([name, stats]) => ({ name, ...stats }));
  if (!rows.length) return null;

  return (
    <SettingsPanel heading={tx("连接池")}>
      <DataTable label={tx("连接池")} rows={rows} rowKey={row => row.name} columns={[
        { key: "pool", header: tx("连接池名称"), cell: row => <code>{row.name}</code> },
        { key: "open", header: tx("已打开"), numeric: true, cell: row => formatLocaleNumber(row.open_connections) },
        { key: "max", header: tx("连接上限"), numeric: true, cell: row => row.max_open_connections > 0 ? formatLocaleNumber(row.max_open_connections) : tx("不限") },
        { key: "used", header: tx("使用中"), numeric: true, cell: row => formatLocaleNumber(row.in_use) },
        { key: "idle", header: tx("空闲"), numeric: true, cell: row => formatLocaleNumber(row.idle) },
        { key: "waits", header: tx("累计等待次数"), numeric: true, cell: row => formatLocaleNumber(row.wait_count) },
        { key: "wait-ms", header: tx("累计等待（毫秒）"), numeric: true, cell: row => formatLocaleNumber(row.wait_duration_ms) },
      ]} />
    </SettingsPanel>
  );
}

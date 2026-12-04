export type DatabasePoolStatus = {
  max_open_connections: number;
  open_connections: number;
  in_use: number;
  idle: number;
  wait_count: number;
  wait_duration_ms: number;
};

export type DatabaseStatus = {
  database_type: "sqlite" | "postgres";
  is_docker: boolean;
  connection_ok: boolean;
  postgres_version?: string;
  database_url?: string;
  pools?: Record<string, DatabasePoolStatus>;
  sqlite_files?: {
    database_bytes?: number;
    wal_bytes?: number;
    shm_bytes?: number;
  };
};

// Read-only database evolution state served by /api/admin/system/schema-status.
// reason_code is the stable machine identifier for localized rendering;
// reason is the English diagnostic for logs and API clients, never localized UI.
export type SchemaEvolutionStatus = {
  ready: boolean;
  reason?: string;
  reason_code?: string;
  schema_version: number;
  dirty_version?: number;
  pending_expand?: Array<{ version: number; name: string }>;
  pending_contract?: Array<{ version: number; name: string }>;
  blocking_backfills_pending?: string[];
  backfills?: Array<{ id: string; mode: string; state: string; remaining: number }>;
  instances?: Array<{ instance_id: string; release: string; last_seen: string }>;
  compatibility?: {
    target: number;
    min_compatible: number;
    max_compatible: number;
  };
};

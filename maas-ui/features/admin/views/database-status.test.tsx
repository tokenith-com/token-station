import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseStatusView } from "./database-status";

const api = { baseURL: "http://localhost:8080", adminToken: "fixture" };

afterEach(() => vi.unstubAllGlobals());

it("decodes only the password mask and shows a compact TLS warning on refresh", async () => {
  let query = "sslmode=require&note=sslmode%3Ddisable";
  const fetchMock = vi.fn(async (url: string) => Response.json(url.endsWith("db-status") ? {
    database_type: "postgres", connection_ok: true, is_docker: false,
    database_url: `postgres://test%2A:%2A%2a%2A@[::1]/fixture%2A?${query}`,
  } : {
    ready: true, schema_version: 17, backfills: [
      { id: "fixture-complete", mode: "online", state: "complete", remaining: 0 },
      { id: "fixture-pending", mode: "online", state: "pending", remaining: -1 },
    ],
  }));
  vi.stubGlobal("fetch", fetchMock);
  render(<DatabaseStatusView api={api} />);

  expect(await screen.findByText(/上次检测：/)).toBeVisible();
  expect(screen.getByText("postgres://test%2A:***@[::1]/fixture%2A?sslmode=require&note=sslmode%3Ddisable")).toBeVisible();
  expect(screen.queryByText(/当前连接未启用 TLS/)).not.toBeInTheDocument();
  expect(screen.getAllByText("数据库状态版本")).toHaveLength(1);
  expect(screen.getByText("2 项记录")).toBeVisible();
  expect(screen.getByText("1 项尚未完成")).toBeVisible();

  query = "sslmode=disable";
  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  const connection = screen.getByRole("region", { name: "数据库连接信息" });
  const warning = await within(connection).findByText(/当前连接未启用 TLS/);
  expect(warning.closest("[data-ui=alert]")).toHaveAttribute("data-compact", "true");
  expect(warning.closest("[data-ui=alert]")).toHaveAttribute("data-variant", "warning");
});

it("keeps connection diagnostics available when schema status is unavailable", async () => {
  let databaseOK = true;
  let schemaOK = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("schema-status")) {
      return schemaOK ? Response.json({ ready: true, schema_version: 27 }) : new Response(null, { status: 503 });
    }
    return databaseOK ? Response.json({
      database_type: "sqlite", connection_ok: true, is_docker: false,
      sqlite_files: { database_bytes: 1024, wal_bytes: 0 },
    }) : new Response(null, { status: 503 });
  }));
  render(<DatabaseStatusView api={api} />);
  expect(await screen.findByText("就绪", { exact: true })).toBeVisible();
  expect(screen.getByText("1.00 KB")).toBeVisible();
  expect(screen.getByText("0 B")).toBeVisible();
  expect(screen.queryByText("SHM")).not.toBeInTheDocument();

  const refresh = screen.getByRole("button", { name: "刷新" });
  schemaOK = false;
  fireEvent.click(refresh);
  expect(await screen.findByText("暂不可用")).toBeVisible();
  expect(screen.getByText("正常")).toBeVisible();
  expect(screen.queryByText("就绪", { exact: true })).not.toBeInTheDocument();
  expect(screen.queryByText("数据库状态版本")).not.toBeInTheDocument();

  databaseOK = false;
  fireEvent.click(refresh);
  expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 503");
  expect(screen.getByText("SQLite")).toBeVisible();
  expect(screen.getByText(/上次检测：/)).toBeVisible();
});

import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { saveSession } from "../core/session";
import type { AdminUser, RequestLog } from "../core/types";
import { emptySummary } from "../domain/catalog";
import { AdminConsole } from "./admin-console";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const baseURL = "https://backend.example";
const summary = { ...emptySummary(), request_count: 134, input_tokens: 1000, output_tokens: 200, total_tokens: 1200 };
const logs: RequestLog[] = Array.from({ length: 20 }, (_, index) => ({
  id: `request-${index}`,
  request_id: `request-${index}`,
  project_id: "project",
  api_key_id: "key",
  model: "test-model",
  status_code: 200,
  latency_ms: 100,
  created_at: "2026-10-28T00:00:00Z",
}));

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/overview/");
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
});

it.each([
  ["admin", "/overview"],
  ["admin", "/models"],
  ["team_leader", "/overview"],
  ["user", "/overview"],
])("mounts one API key dialog for %s on %s", async (role, pathname) => {
  window.history.replaceState(null, "", pathname);
  const user: AdminUser = { id: role, username: role, name: "Dialog User", email: "dialog@example.com", role, status: "active" };
  saveSession({ baseURL, token: "dialog-token", user, expiresAt: "2099-01-01T00:00:00Z" });
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async (path: string) => {
    if (new URL(path).pathname === "/api/admin/overview") return Response.json({ summary, projects: [], providers: [], models: [] });
    return Response.json({ data: [] });
  }));
  const page = render(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
  await screen.findByText(user.name);
  act(() => window.dispatchEvent(new CustomEvent("tokenhub-use-key", { detail: {
    id: "key_test", name: "Test key", project_id: "project_test", allowed_models: [], status: "active", key_prefix: "sk_test", key_suffix: "1234",
  } })));
  expect(screen.getAllByRole("dialog", { name: "使用 API Key" })).toHaveLength(1);
  expect(screen.getAllByLabelText("接入地址（Base URL）")).toHaveLength(1);
  if (role === "admin") fireEvent.click(screen.getByText("请求示例（cURL）"));
  await userEvent.setup().type(screen.getByLabelText("模型 ID"), "test-model");
  expect(screen.getByLabelText("模型 ID")).toHaveValue("test-model");
  fireEvent.click(screen.getByRole("button", { name: /^关闭$/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.dispatchEvent(new CustomEvent("tokenhub-issued-key", { detail: "sk_synthetic_dialog_key_for_regression_only" })));
  expect(screen.getAllByRole("dialog", { name: "使用 API Key" })).toHaveLength(1);
  expect(screen.getByLabelText("完整 Key")).toHaveValue("sk_synthetic_dialog_key_for_regression_only");
  if (role === "admin" && pathname === "/overview") {
    const administratorContent = document.querySelector(".source-admin-content");
    window.history.pushState(null, "", "/models/");
    page.rerender(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
    await waitFor(() => expect(document.querySelector(".source-admin-content")).toHaveClass("view-models"));
    expect(document.querySelector(".source-admin-content")).toBe(administratorContent);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  }
});

function requestMetric(role: string) {
  if (role === "admin") {
    const summary = screen.getByRole("group", { name: "请求数" });
    return summary.querySelector(".ui-metric-value");
  }
  const label = screen.getByText("请求量", { selector: ".ui-metric-label" });
  return label.closest("article")!.querySelector(".ui-metric-value");
}

it.each(["admin", "team_leader", "user"])("loads %s overview on first mount and refresh without visiting request logs", async role => {
  const user: AdminUser = { id: role, username: role, name: "Overview User", email: "overview@example.com", role, status: "active" };
  saveSession({ baseURL, token: "overview-token", user, expiresAt: "2099-01-01T00:00:00Z" });
  const fetcher = vi.fn().mockImplementation(async (path: string) => {
    const pathname = new URL(path).pathname;
    if (pathname === "/api/admin/overview") return Response.json({ summary, projects: [], providers: [], models: [] });
    if (pathname === "/api/admin/usage/breakdown") return Response.json({ models: [], members: [], provider_resources: [], api_keys: [
      { id: "key_ranked", request_count: 12, total_tokens: 1200, estimated_cost_usd: 0.5 },
    ] });
    if (pathname === "/api/admin/api-keys") return Response.json({ data: [
      { id: "key_ranked", name: "Overview ranking key", project_id: "project", allowed_models: [], status: "active", key_prefix: "sk_test", key_suffix: "1234" },
    ] });
    if (pathname === "/api/admin/usage/report") return Response.json({ range: "all", summary, breakdown: { members: [] }, timeseries: [] });
    if (pathname === "/api/admin/audit/requests") return Response.json({
      data: logs,
      pagination: { page: 1, page_size: 20, total: 134, total_pages: 7 },
      summary: { all: 134, ok: 134, error: 0, average_latency_ms: 100 },
    });
    if (pathname.startsWith("/api/admin/plugin")) {
      // 超管总览走源码前端实现，会拉取插件清单。
      return role === "admin" ? Response.json({ data: [] }) : Response.json({ error: { code: "admin_forbidden" } }, { status: 403 });
    }
    if (pathname.startsWith("/api/admin/resources/")) {
      return Response.json({ error: { code: "admin_forbidden" } }, { status: 403 });
    }
    return Response.json({ data: [] });
  });
  vi.stubGlobal("fetch", fetcher);

  const console = <StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>;
  const mount = () => render(console);
  const firstPage = mount();
  await waitFor(() => expect(requestMetric(role)).toHaveTextContent("134"));
  expect(screen.queryByText("连接失败")).not.toBeInTheDocument();
  if (role !== "admin") {
    expect(screen.getByText("Overview ranking key (sk_test...1234)")).toBeInTheDocument();
    expect(screen.queryByText("key_ranked")).not.toBeInTheDocument();
  }
  if (role !== "admin") expect(screen.getByText("100 ms", { selector: ".ui-metric-value" })).toBeVisible();
  firstPage.unmount();

  const nextPage = mount();
  await waitFor(() => expect(requestMetric(role)).toHaveTextContent("134"));
  if (role !== "admin") {
    expect(screen.getByText("Overview ranking key (sk_test...1234)")).toBeInTheDocument();
    expect(screen.queryByText("key_ranked")).not.toBeInTheDocument();
  }
  expect(fetcher.mock.calls.filter(([path]) => new URL(path).pathname === "/api/admin/overview").length).toBeGreaterThanOrEqual(2);
  if (role !== "admin") {
    expect(fetcher.mock.calls.some(([path]) => new URL(path).pathname.startsWith("/api/admin/plugin"))).toBe(false);
  }

  if (role === "admin") {
    expect(screen.getByRole("navigation", { name: "当前位置" })).toHaveTextContent("平台总览");
    expect(screen.getByRole("region", { name: "用量概览" })).toHaveTextContent("全部历史（不受趋势时间范围影响）");
    await userEvent.setup().selectOptions(screen.getByRole("combobox", { name: "趋势时间范围" }), "30d");
    expect(requestMetric(role)).toHaveTextContent("134");
    expect(fetcher.mock.calls.some(([path]) => new URL(path).pathname === "/api/admin/overview")).toBe(true);
    return;
  }
  expect(fetcher.mock.calls.some(([path]) => new URL(path).pathname === "/api/admin/usage/report" && new URL(path).searchParams.get("range") === "all")).toBe(false);
  const browserUser = userEvent.setup();
  await browserUser.click(screen.getByRole("button", { name: "请求日志" }));
  expect(window.location.pathname).toBe("/audit/");
  nextPage.rerender(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
  await browserUser.click(screen.getByRole("button", { name: role === "team_leader" ? "团队总览" : "总览" }));
  expect(window.location.pathname).toBe("/overview/");
  nextPage.rerender(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
  await waitFor(() => expect(requestMetric(role)).toHaveTextContent("134"));
  expect(screen.getByText("100 ms", { selector: ".ui-metric-value" })).toBeVisible();
});

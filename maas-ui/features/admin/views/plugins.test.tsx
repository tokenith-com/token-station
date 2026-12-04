import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PluginDescriptor } from "../core/types";
import { emptyData } from "../domain/catalog";
import { pluginMarketplaceWebsiteURL } from "../domain/plugin-management";
import { setActiveLanguage } from "../i18n/runtime";
import { PluginsView } from "./plugins";

const api = { baseURL: "http://localhost:8080", adminToken: "admin-token" };

describe("PluginsView", () => {
  afterEach(() => {
    setActiveLanguage("zh-CN");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  for (const locale of ["en", "ja", "zh-CN"] as const) {
    it(`keeps canonical template names in the ${locale} installed list`, () => {
      const data = emptyData();
      data.plugins = [plugin("tokenhub.sim.enterprise", "Enterprise SIM", "ui_template", ["sim"], ["presentation"], {
        localizations: {
          "en-US": { name: "Localized Enterprise SIM" },
          "zh-CN": { name: "企业 SIM" },
          "ja-JP": { name: "エンタープライズ SIM" },
        },
      })];
      setActiveLanguage(locale);
      render(<PluginsView api={api} data={data} />);
      expect(screen.getByText("Enterprise SIM")).toBeInTheDocument();
      for (const localized of ["Localized Enterprise SIM", "企业 SIM", "エンタープライズ SIM"]) {
        expect(screen.queryByText(localized)).not.toBeInTheDocument();
      }
    });
  }

  it("shows the four categories beside one unified installed list", () => {
    const data = emptyData();
    data.plugins = [
      plugin("tokenhub.provider.kimi", "Kimi Provider", "provider_integration", ["provider"], ["gateway_chain"]),
      plugin("tokenhub.pipeline.privacy", "Privacy Filter", "request_pipeline", ["extension"], ["gateway_chain"]),
      plugin("tokenhub.ui.enterprise", "Enterprise UI", "ui_template", ["sim"], ["presentation"]),
      plugin("tokenhub.automation.quota", "Quota Refresh", "automation", ["extension"], ["background"]),
    ];

    render(<PluginsView api={api} data={data} />);

    expect(screen.queryByText("扩展类型")).not.toBeInTheDocument();
    expect(screen.getByLabelText("插件类型")).toHaveValue("all");
    expect(screen.queryByText("Provider 插件清单")).not.toBeInTheDocument();
    expect(screen.queryByText("链路注入插件清单")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("插件类型"), { target: { value: "provider" } });
    expect(screen.getByText("Kimi Provider")).toBeInTheDocument();
    expect(screen.queryByText("Privacy Filter")).not.toBeInTheDocument();
  });

  it("keeps row identity compact and moves technical IDs to details", () => {
    const data = emptyData();
    data.plugins = [plugin("tokenhub.provider.kimi", "Kimi Provider", "provider_integration", ["provider"], ["gateway_chain"], {
      version: "1.2.3",
      summary: "Connect TokenStation to Kimi.",
      distribution: {
        marketplace_url: "https://plugins.example/kimi",
        download_url: "https://plugins.example/kimi.zip",
        checksum_sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        license: "Apache-2.0",
      },
    })];

    render(<PluginsView api={api} data={data} />);

    const row = screen.getByText("Kimi Provider").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("Provider 集成")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("内置")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("1.2.3")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("接入 Kimi 上游模型服务。")).toBeInTheDocument();
    expect(row).not.toHaveTextContent("tokenhub.provider.kimi");
    expect(row).not.toHaveTextContent("Apache-2.0");
    expect(row).not.toHaveTextContent("0123456789abcdef");
  });

  it("keeps system plugins protected and groups unconfigured adapters separately", () => {
    const data = emptyData();
    data.plugins = [
      plugin("tokenhub.admin.core-provider", "Core Provider Settings", "ui_template", ["admin_ui"], ["presentation"]),
      plugin("tokenhub.admin.plugin-ecosystem", "Plugin Ecosystem Dashboard", "ui_template", ["admin_ui"], ["presentation"]),
      plugin("fixture.adapter", "Unconfigured Provider", "provider_integration", ["provider"], [], {
        status: "enabled", configured: false, setup_required: true,
      }),
    ];
    render(<PluginsView api={api} data={data} onSelectPlugin={vi.fn()} />);
    expect(screen.queryByText("Unconfigured Provider")).not.toBeInTheDocument();
    const core = screen.getByText("Core Provider Settings").closest("tr")!;
    const ecosystem = screen.getByText("Plugin Ecosystem Dashboard").closest("tr")!;
    expect(within(core).getByText("系统内置")).toBeVisible();
    expect(within(core).getByText("系统核心组件不可禁用")).toBeVisible();
    expect(within(core).getByText("提供 Provider 高级配置与资源级系统提示词转换。")).toBeVisible();
    expect(within(ecosystem).getByText("提供插件生态概览、插件运行指标与路由扩展信息。")).toBeVisible();
    expect(within(core).queryByRole("button", { name: "禁用" })).not.toBeInTheDocument();
    expect(within(core.querySelector(".plugin-installed-actions") as HTMLElement).getByRole("button", { name: "详情" })).toBeVisible();
    expect(within(core.querySelector("td") as HTMLElement).queryByRole("button")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("插件状态筛选"), { target: { value: "adapters" } });
    const adapter = screen.getByText("Unconfigured Provider").closest("tr")!;
    expect(within(adapter).getByText("未配置")).toBeVisible();
    expect(within(adapter).queryByText("已启用")).not.toBeInTheDocument();
    expect(screen.queryByText("Core Provider Settings")).not.toBeInTheDocument();
  });

  it("shows settings only for plugins that declare settings", () => {
    const onSelectPlugin = vi.fn();
    const data = emptyData();
    data.plugins = [
      plugin("example.settings", "Settings Example", "ui_template", ["sim"], ["presentation"], { has_settings: true }),
      plugin("example.no-settings", "No Settings Example", "automation", ["extension"], ["background"]),
    ];

    render(<PluginsView api={api} data={data} onSelectPlugin={onSelectPlugin} />);

    expect(screen.getAllByRole("button", { name: "设置" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(onSelectPlugin).toHaveBeenCalledWith("example.settings", "settings");
  });

  it("filters by lifecycle state and search query with a padded empty state", () => {
    const data = emptyData();
    data.plugins = [
      plugin("example.enabled", "Enabled Example", "provider_integration", ["provider"], [], { status: "enabled" }),
      plugin("example.disabled", "Disabled Example", "automation", ["extension"], ["background"], { status: "disabled" }),
    ];

    render(<PluginsView api={api} data={data} />);

    fireEvent.change(screen.getByLabelText("插件状态筛选"), { target: { value: "disabled" } });
    expect(screen.getByText("Disabled Example")).toBeInTheDocument();
    expect(screen.queryByText("Enabled Example")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("插件状态筛选"), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件" }), { target: { value: "missing" } });
    expect(screen.getByText("没有匹配的插件").closest(".ui-empty-state")).toBeInTheDocument();
  });

  it("paginates the unified list and resets when a category changes", () => {
    const data = emptyData();
    data.plugins = Array.from({ length: 25 }, (_, index) => plugin(
      `example.provider-${String(index + 1).padStart(2, "0")}`,
      `Provider ${String(index + 1).padStart(2, "0")}`,
      "provider_integration",
      ["provider"],
      [],
    ));

    render(<PluginsView api={api} data={data} />);

    expect(screen.getByText("Provider 01")).toBeInTheDocument();
    expect(screen.queryByText("Provider 21")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("下一页"));
    expect(screen.getByText("Provider 21")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("插件类型"), { target: { value: "provider" } });
    expect(screen.getByText("Provider 01")).toBeInTheDocument();
  });

  it("installs a verified plugin package from a URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { plugin: { id: "tokenhub.example" }, restart_required: false },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<PluginsView onReload={onReload} api={api} data={emptyData()} />);
    fireEvent.click(screen.getByRole("button", { name: "安装本地插件" }));
    fireEvent.change(screen.getByLabelText(/^下载 URL\*?$/), { target: { value: "https://plugins.example/plugin.zip" } });
    fireEvent.change(screen.getByLabelText(/^SHA-256 校验\*?$/), { target: { value: "a".repeat(64) } });
    fireEvent.click(screen.getByRole("button", { name: "安装插件" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/backend/api/admin/plugins/install");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      download_url: "https://plugins.example/plugin.zip",
      checksum_sha256: "a".repeat(64),
      replace: false,
      enable: false,
    });
    expect(await screen.findByText("tokenhub.example 安装完成")).toBeInTheDocument();
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  });

  it("updates a marketplace plugin through the unified row action", async () => {
    const data = emptyData();
    data.plugins = [plugin("tokenhub.marketplace.kimi", "Marketplace Kimi", "provider_integration", ["provider"], [], {
      source: "marketplace",
      distribution: {
        download_url: "https://plugins.example/kimi.zip",
        checksum_sha256: "b".repeat(64),
      },
    })];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { plugin: { version: "1.1.0" }, restart_required: false },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<PluginsView onReload={onReload} api={api} data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "更新" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/backend/api/admin/plugins/tokenhub.marketplace.kimi/update");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      download_url: "https://plugins.example/kimi.zip",
      checksum_sha256: "b".repeat(64),
    });
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  });

  it("uninstalls a local plugin through the unified row action", async () => {
    const data = emptyData();
    data.plugins = [plugin("tokenhub.local.privacy", "Local Privacy", "request_pipeline", ["extension"], ["gateway_chain"], {
      source: "local_file",
    })];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { plugin_id: "tokenhub.local.privacy", restart_required: false },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<PluginsView onReload={onReload} api={api} data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/backend/api/admin/plugin-packages/tokenhub.local.privacy");
    expect(init.method).toBe("DELETE");
    expect(await screen.findByText("插件 tokenhub.local.privacy 已卸载")).toBeInTheDocument();
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  });

  it("shows available catalog entries in Browse without mixing them into Installed", () => {
    const data = emptyData();
    data.pluginMarketplace = [{
      installed: false,
      update_available: false,
      plugin: plugin("tokenhub.provider.requesty", "Requesty", "provider_integration", ["provider"], [], {
        source: "marketplace",
        installed: false,
        available: true,
        distribution: { download_url: "https://plugins.example/requesty.zip", checksum_sha256: "c".repeat(64) },
      }),
    }];

    render(<PluginsView api={api} activeTab="install" data={data} />);

    expect(screen.getByRole("combobox", { name: "插件管理模块" })).toHaveValue("install");
    expect(screen.getByText("Requesty")).toBeInTheDocument();
    expect(screen.getByText("未安装")).toBeInTheDocument();
  });

  it("uses only safe configured marketplace URLs", () => {
    const data = emptyData();
    data.resources.settings = [{
      id: "cfg_gateway",
      kind: "settings",
      name: "Gateway",
      status: "active",
      fields: { plugin_marketplace_url: "https://plugins.example/custom" },
    }];

    render(<PluginsView api={api} data={data} />);

    expect(screen.getByRole("link", { name: "插件市场" })).toHaveAttribute("href", "https://plugins.example/custom");
    data.resources.settings[0].fields = { plugin_marketplace_url: "javascript:alert(1)" };
    expect(pluginMarketplaceWebsiteURL(data)).toBe("");
  });
});

function plugin(
  id: string,
  name: string,
  category: PluginDescriptor["category"],
  kinds: string[],
  placements: string[],
  overrides: Partial<PluginDescriptor> = {},
): PluginDescriptor {
  return {
    id,
    name,
    version: "1.0.0",
    source: "built_in",
    status: "enabled",
    category,
    kinds,
    placements,
    capabilities: [],
    ...overrides,
  };
}

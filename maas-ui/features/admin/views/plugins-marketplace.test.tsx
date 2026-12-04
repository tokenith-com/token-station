import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyData } from "../domain/catalog";
import { PluginsView } from "./plugins";

describe("PluginsView marketplace view", () => {
  it("offers settings for a missing marketplace and respects a configured server catalog", () => {
    const data = emptyData();
    const api = { baseURL: "http://localhost:8080", adminToken: "synthetic-admin" };
    const onOpenMarketplaceSettings = vi.fn();
    const { rerender } = render(<PluginsView api={api} data={data} activeTab="install" onOpenMarketplaceSettings={onOpenMarketplaceSettings} />);
    expect(screen.getByText(/尚未配置插件市场地址/)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前往基础设置" }));
    expect(onOpenMarketplaceSettings).toHaveBeenCalledOnce();

    rerender(<PluginsView api={api} data={{ ...data, pluginMarketplaceSourceURL: "https://catalog.example.test/index.json" }}
      activeTab="install" onOpenMarketplaceSettings={onOpenMarketplaceSettings} />);
    expect(screen.getByText("暂无可安装插件")).toBeVisible();
    expect(screen.queryByRole("button", { name: "前往基础设置" })).not.toBeInTheDocument();
  });

  it("renders marketplace access controls in the top bar", () => {
    const data = emptyData();
    data.pluginMarketplaceAvailable = true;
    data.pluginMarketplace = [{
      installed: false,
      update_available: false,
      plugin: {
        id: "tokenhub.provider.codex",
        name: "Codex 订阅",
        version: "1.2.3",
        source: "marketplace",
        kinds: ["provider"],
        placements: ["gateway_chain"],
        capabilities: [],
        marketplace: {
          summary: "管理 Codex 订阅",
          categories: ["provider", "subscription"],
          compatibility: {
            verdict: "needs_review",
            badges: [
              { id: "gateway", label: "Gateway", tone: "warn", url: "https://docs.example/gateway" },
            ],
          },
          publisher: {
            id: "tokenhub",
            name: "TokenStation",
            verified: true,
          },
          advisories: [
            {
              id: "CVE-2026-0001",
              severity: "high",
              title: "Header leak",
              url: "https://security.example/CVE-2026-0001",
            },
          ],
          release_notes: [
            {
              version: "1.2.3",
              title: "更安全的代理",
              notes: "修复兼容性问题",
            },
          ],
          screenshots: [
            {
              url: "https://cdn.example/codex.png",
              thumbnail_url: "https://cdn.example/codex-thumb.png",
              alt: "Codex dashboard",
              caption: "Dashboard preview",
            },
          ],
        },
      },
    }];

    const { container } = render(<PluginsView api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={data} />);
    expect(screen.queryByRole("link", { name: "插件市场" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "安装本地插件" })).toBeInTheDocument();
    expect(container.querySelector('[data-plugin-marketplace-block="status"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-plugin-marketplace-block="compatibility-badges"]')).not.toBeInTheDocument();
  });

  it("keeps marketplace presentation styles feature-scoped", () => {
    const styles = pluginStyles();

    expect(styles).toContain(".plugin-marketplace-details");
    expect(styles).toContain(".plugin-marketplace-screenshots");
    expect(styles).toContain(".plugin-marketplace-screenshot img");
    expect(styles).toContain(".plugin-marketplace-advisories .tag");
  });
});

function pluginStyles() {
  return readFileSync(resolve("app/styles/plugins-settings.css"), "utf8");
}

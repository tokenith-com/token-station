import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { emptyData } from "../domain/catalog";
import { systemSettingConfig } from "../resources/settings-config";
import { SystemSettingsPanel } from "./system-settings-panel";

it("shows normalized values and reveals network fields as their modes are enabled", () => {
  const config = systemSettingConfig();
  const data = emptyData();
  const item = {
    id: "cfg_gateway", kind: "settings", name: "Gateway", status: "active", fields: {
      provider_egress_mode: "inherit_environment",
      provider_proxy_auth_enabled: true,
      provider_synthetic_dns_enabled: false,
      provider_synthetic_dns_cidrs: "198.18.0.0/15",
    },
  };
  const callbacks = { onEdit: vi.fn(), onRestoreModelCatalog: vi.fn() };
  const { rerender } = render(<SystemSettingsPanel config={config} data={data} items={[item]} {...callbacks} />);

  expect(screen.getByText("沿用系统环境网络（未启用统一代理）")).toBeVisible();
  expect(screen.getByText("已关闭")).toBeVisible();
  for (const text of ["控制台偏好", "界面语言", "cfg_gateway", "代理协议", "代理 Host", "代理端口", "启用代理 Basic 认证", "代理用户名", "代理密码", "198.18.0.0/15"]) {
    expect(screen.queryByText(text, { exact: true })).not.toBeInTheDocument();
  }
  expect(screen.getAllByRole("button", { name: "编辑配置" })).toHaveLength(1);

  rerender(<SystemSettingsPanel config={config} data={data} items={[{ ...item, fields: {
    ...item.fields, provider_egress_mode: "configured_proxy", provider_proxy_protocol: "https", provider_synthetic_dns_enabled: true,
  } }]} {...callbacks} />);
  expect(screen.getByText("使用统一代理")).toBeVisible();
  expect(screen.getByText("HTTPS", { exact: true })).toBeVisible();
  expect(screen.getByText("198.18.0.0/15")).toBeVisible();
  expect(screen.getByText("代理密码", { exact: true }).nextElementSibling).toHaveTextContent(/^—$/);
});

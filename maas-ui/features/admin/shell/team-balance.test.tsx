import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TeamWalletProvider } from "../resources/team-wallet";
import { TeamWalletSummary } from "../views/team-wallet";
import { BalanceCard } from "./balance-card";

const api = { baseURL: "http://example.test", adminToken: "synthetic-session" };
const select = vi.fn();

function walletView(activeView: "overview" | "usage", teamID = "team/demo") {
  return <TeamWalletProvider api={api} teamID={teamID} activeView={activeView}>
    <BalanceCard api={api} teamID={teamID} activeView={activeView} onSelectView={select} />
    {activeView === "usage" && <TeamWalletSummary teamID={teamID} />}
  </TeamWalletProvider>;
}

it.each([[0, "0.00"], [1_234_567, "1.234567"]] as const)("identifies a legacy team balance of %i micros as available", async (micros, amount) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({
    wallet: { team_id: "team/demo", balance_micros: micros }, currency: "USD", paid_calls_enabled: micros > 0,
  }));
  vi.stubGlobal("fetch", fetch);
  render(walletView("usage"));
  const balance = await screen.findByRole("button", { name: /团队可用余额/ });
  expect(balance).toHaveTextContent(amount);
  expect(screen.getByText("可用余额（USD）")).toHaveTextContent(amount);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the team balance stable during holds and deducts only the settled cost", async () => {
  const wallet = { team_id: "team/demo", balance_micros: 123_450_000, book_balance_micros: 125_950_000, reserved_micros: 2_500_000 };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ wallet, currency: "USD", paid_calls_enabled: true }))
    .mockResolvedValueOnce(Response.json({ wallet: { ...wallet, balance_micros: 0, reserved_micros: 125_950_000 }, currency: "USD", paid_calls_enabled: false }))
    .mockResolvedValueOnce(Response.json({ wallet: { ...wallet, balance_micros: 125_937_655, reserved_micros: 0, book_balance_micros: 125_937_655 }, currency: "USD", paid_calls_enabled: true }));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(walletView("overview"));
  fireEvent.click(await screen.findByRole("button", { name: /团队余额.*125\.95/ }));
  expect(select).toHaveBeenCalledWith("usage");
  rerender(walletView("usage"));
  expect(await screen.findByText("余额已全部预留")).toBeVisible();
  expect(screen.getByRole("button", { name: /团队余额.*125\.95/ })).toBeVisible();
  expect(screen.getByText("可用余额（USD）").parentElement).toHaveTextContent("0.00");
  rerender(walletView("overview"));
  expect(await screen.findByRole("button", { name: /团队余额.*125\.937655/ })).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(3);
  rerender(walletView("usage", ""));
  expect(screen.getByRole("button", { name: /团队余额.*--/ })).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(3);
});

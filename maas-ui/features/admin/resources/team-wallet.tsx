import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { ApiContext, ViewKey } from "../core/types";
import type { TeamWalletResponse } from "../core/usage-report-types";
import { tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "./payloads";

type Snapshot = { data?: TeamWalletResponse; error?: string };
const TeamWalletContext = createContext<Snapshot & { retry: () => void }>({ retry: () => {} });

export function useTeamWallet() {
  const snapshot = useContext(TeamWalletContext);
  const wallet = snapshot.data?.wallet;
  return {
    ...snapshot,
    balanceMicros: wallet?.book_balance_micros ?? wallet?.balance_micros,
    availableOnly: wallet !== undefined && wallet.book_balance_micros === undefined,
  };
}

function validWallet(data: TeamWalletResponse, teamID: string) {
  if (data?.currency !== "USD" || data.wallet?.team_id !== teamID || typeof data.paid_calls_enabled !== "boolean") return false;
  const { balance_micros: available, book_balance_micros: book, reserved_micros: reserved } = data.wallet;
  if (!Number.isSafeInteger(available) || available < 0) return false;
  // Older servers supply only the available balance. Never infer a zero hold from it.
  if (book === undefined && reserved === undefined) return true;
  return book !== undefined && reserved !== undefined && Number.isSafeInteger(book) && Number.isSafeInteger(reserved)
    && reserved >= 0 && book === available + reserved;
}

export function TeamWalletProvider({ api, teamID, activeView, children }: {
  api: ApiContext; teamID?: string; activeView: ViewKey; children: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot & { api: ApiContext; teamID: string }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!teamID || !api.adminToken) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(id: string) {
      try {
        const response = await adminFetch(api, `/api/admin/teams/${encodeURIComponent(id)}/wallet`, { signal });
        if (!response.ok) throw new Error(await readAdminError(response, tx("团队钱包加载失败")));
        const data = await response.json() as TeamWalletResponse;
        if (!validWallet(data, id)) throw new Error(tx("钱包响应格式异常，请联系管理员检查服务版本"));
        if (!signal.aborted) setSnapshot({ api, teamID: id, data });
      } catch (reason) {
        if (!signal.aborted && !isAuthExpiredError(reason)) {
          setSnapshot({ api, teamID: id, error: reason instanceof Error ? reason.message : tx("团队钱包加载失败") });
        }
      }
    }
    void load(teamID);
    return () => controller.abort();
  }, [api, teamID, activeView, revision]);

  const current = snapshot?.api === api && snapshot.teamID === teamID ? snapshot : undefined;
  function retry() {
    setSnapshot(undefined);
    setRevision(value => value + 1);
  }
  return <TeamWalletContext.Provider value={{ data: current?.data, error: current?.error, retry }}>{children}</TeamWalletContext.Provider>;
}

import { Alert, FormSection, Button, ModalFrame } from "@/components/ui";
import { RotateCcw } from "lucide-react";
import { useModalError } from "../shared/modal-error";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ApiContext, PluginActionDescriptor, ProviderResource } from "../core/types";
import { formatResetExpiryCountdown, languageLocale, tx } from "../i18n/runtime";
import { adminFetch, isAuthExpiredError, readAdminError } from "../resources/payloads";
import { providerPluginActionForResourceCapability, providerPluginActionPath, runProviderResourcePluginAction, unwrapPluginActionData } from "../resources/provider-model-config";
import { providerResourceAccountLabel, QuotaMetric } from "./provider-account-ui";

type ProviderResetCredit = {
  id?: string;
  status?: string;
  expires_at?: string | null;
};

type ProviderResetCredits = {
  available_count: number;
  credits?: ProviderResetCredit[];
  fetched_at?: number;
  pending_operation?: {
    idempotency_key: string;
    expected_available_count: number;
    credit_id: string;
    expires_at?: string | null;
    state: "pending" | "unknown";
  };
};

type ResetConfirmation = {
  availableCount: number;
  creditID: string;
  expiresAt?: string | null;
  idempotencyKey: string;
  attempted: boolean;
};

class ResetRequestError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "ResetRequestError";
  }
}

export function ProviderAccountQuotaReset({
  api,
  pluginActions,
  providerType,
  quotaBusy,
  resource,
  onRefreshQuota,
}: {
  api: ApiContext;
  pluginActions: PluginActionDescriptor[];
  providerType: string;
  quotaBusy: boolean;
  resource: ProviderResource;
  onRefreshQuota: () => Promise<boolean>;
}) {
  const resetCreditsAction = useMemo(() => providerPluginActionForResourceCapability(pluginActions, providerType, resource.resource_type, "quota.reset_credits.read"), [pluginActions, providerType, resource.resource_type]);
  const resetAction = useMemo(() => providerPluginActionForResourceCapability(pluginActions, providerType, resource.resource_type, "quota.reset"), [pluginActions, providerType, resource.resource_type]);
  const [details, setDetails] = useState<ProviderResetCredits | null>(null);
  const [detailsBusy, setDetailsBusy] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [selectedCreditID, setSelectedCreditID] = useState("");
  const [confirmation, setConfirmation] = useState<ResetConfirmation | null>(() => readStoredResetConfirmation(resource.id, resetAction));
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetNotice, setResetNotice] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const quotaWasBusy = useRef(quotaBusy);
  const closeOnError = useModalError(() => setConfirmation(null));

  const loadResetCredits = useCallback(async () => {
    if (!resetCreditsAction) return false;
    setDetailsBusy(true);
    setDetailsError("");
    setDetails(null);
    try {
      const next = await runProviderResourcePluginAction<ProviderResetCredits>(api, resource, resetCreditsAction, {}, tx("查询重置次数"));
      setDetails(next);
      setSelectedCreditID((current) => resetCreditIsUsable(next.credits, current, Date.now()) ? current : "");
      if (validPendingOperation(next.pending_operation)) {
        const recovered: ResetConfirmation = {
          availableCount: next.pending_operation.expected_available_count,
          creditID: next.pending_operation.credit_id,
          expiresAt: next.pending_operation.expires_at,
          idempotencyKey: next.pending_operation.idempotency_key,
          attempted: true,
        };
        setConfirmation((current) => current?.idempotencyKey === recovered.idempotencyKey ? current : recovered);
        storeResetConfirmation(resource.id, recovered);
      }
      setNow(Date.now());
      return true;
    } catch (error) {
      if (isAuthExpiredError(error)) return false;
      setDetailsError(error instanceof Error ? error.message : tx("查询重置次数失败"));
      return false;
    } finally {
      setDetailsBusy(false);
    }
  }, [api, resetCreditsAction, resource]);

  useEffect(() => {
    void loadResetCredits();
  }, [loadResetCredits]);

  useEffect(() => {
    const quotaRefreshFinished = quotaWasBusy.current && !quotaBusy;
    quotaWasBusy.current = quotaBusy;
    if (quotaRefreshFinished && !resetBusy) void loadResetCredits();
  }, [loadResetCredits, quotaBusy, resetBusy]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const rawAvailableCount = details?.available_count;
  const availableCount = typeof rawAvailableCount === "number" && Number.isFinite(rawAvailableCount)
    ? Math.max(0, rawAvailableCount)
    : null;
  const availableCredits = useMemo(() => selectAvailableCredits(details?.credits, now), [details?.credits, now]);
  const earliestCredit = availableCredits[0];
  const selectedCredit = availableCredits.find((credit) => credit.id === selectedCreditID);
  const expiresRelative = formatResetCreditExpiry(earliestCredit?.expires_at, now);
  const expiresAbsolute = formatResetCreditDate(earliestCredit?.expires_at);
  const detailsNeedRefresh = Boolean(availableCount && availableCredits.length === 0);
  const canReset = !confirmation && resource.status === "active" && availableCount !== null && availableCount > 0 && Boolean(selectedCredit?.id) && !detailsNeedRefresh && !detailsBusy && !detailsError && !quotaBusy && !resetBusy;
  const confirmationExpiry = confirmation?.expiresAt;
  const confirmationExpired = Boolean(confirmation && hasExpiryValue(confirmationExpiry) && (!validExpiry(confirmationExpiry) || Date.parse(confirmationExpiry!) <= now));
  const confirmationCanSubmit = Boolean(confirmation && (confirmation.attempted || !confirmationExpired) && !resetBusy);

  function requestReset() {
    if (!canReset || availableCount === null || !selectedCredit?.id) return;
    setResetError("");
    setResetNotice("");
    setConfirmation({
      availableCount,
      creditID: selectedCredit.id,
      expiresAt: selectedCredit.expires_at,
      idempotencyKey: crypto.randomUUID(),
      attempted: false,
    });
  }

  function closeConfirmation() {
    if (resetBusy || confirmation?.attempted) return;
    clearStoredResetConfirmation(resource.id, resetAction);
    setConfirmation(null);
    setResetError("");
  }

  async function confirmReset() {
    if (!confirmation || resetBusy || !resetAction) return;
    const operation = { ...confirmation, attempted: true };
    if (!storeResetConfirmation(resource.id, operation)) {
      setResetError(tx("无法保存本次重置的安全状态，请检查浏览器存储权限后重试。"));
      return;
    }
    setConfirmation(operation);
    setResetBusy(true);
    setResetError("");
    try {
      const resp = await adminFetch(api, providerPluginActionPath(resetAction), {
        method: "POST",
        body: JSON.stringify({
          provider_id: resource.provider_id,
          resource_id: resource.id,
          confirm: true,
          idempotency_key: operation.idempotencyKey,
          expected_available_count: operation.availableCount,
          credit_id: operation.creditID,
          danger_confirmation: quotaResetDangerConfirmation(resetAction),
        }),
      });
      if (!resp.ok) throw await readResetError(resp, resetAction);
      const result = unwrapPluginActionData<{ code?: string; windows_reset?: number }>(await resp.json().catch(() => ({})));
      if (result.code !== "reset" && result.code !== "already_redeemed") {
        throw new Error(tx("重置请求返回未知结果。请保留当前弹窗并直接重试。"));
      }
      clearStoredResetConfirmation(resource.id, resetAction);
      const completed = result.code === "already_redeemed" ? tx("该重置请求此前已完成，正在刷新额度。") : tx("重置请求已完成，正在刷新额度。");
      const windowsReset = typeof result.windows_reset === "number" && Number.isFinite(result.windows_reset) ? result.windows_reset : null;
      setSelectedCreditID("");
      setConfirmation(null);
      const [creditsRefreshed, quotaRefreshed] = await Promise.all([loadResetCredits(), onRefreshQuota()]);
      const completionNotice = windowsReset !== null ? `${completed} ${tx("受影响窗口")}：${windowsReset}` : completed;
      setResetNotice(completionNotice);
      if (!creditsRefreshed || !quotaRefreshed) {
        setResetError(tx("重置已经完成，但最新用量或重置次数刷新失败；旧数据已清除，请点击“刷新用量与重置次数”重试。"));
        return;
      }
      setResetError("");
    } catch (error) {
      if (isAuthExpiredError(error)) {
        clearStoredResetConfirmation(resource.id, resetAction);
        return;
      }
      if (error instanceof ResetRequestError && resetErrorIsFinal(error.code, resetAction)) {
        clearStoredResetConfirmation(resource.id, resetAction);
        setConfirmation((current) => current ? { ...current, attempted: false } : current);
      }
      setResetError(error instanceof Error ? error.message : tx("重置用量窗口失败"));
      closeOnError(error, tx("重置用量窗口失败"));
    } finally {
      setResetBusy(false);
    }
  }

  if (!resetCreditsAction || !resetAction) return null;

  return (
    <div className="provider-quota-details">
      <div className="provider-quota-grid">
        <QuotaMetric label="剩余重置次数" value={detailsBusy ? tx("查询中") : availableCount === null ? "-" : String(availableCount)} />
        <QuotaMetric label="最近可用次数过期" value={expiresRelative} />
        <QuotaMetric label="最近可用次数过期时间" value={expiresAbsolute} />
      </div>
      {availableCredits.length > 0 ? (
        <FormSection className="provider-reset-credit-picker" disabled={detailsBusy || quotaBusy || resetBusy || Boolean(confirmation)} heading={tx("选择要使用的重置次数")}>
          <div className="provider-reset-credit-options">
            {availableCredits.map((credit, index) => (
              <label className={`provider-reset-credit-option${selectedCreditID === credit.id ? " selected" : ""}`} key={credit.id}>
                <input
                  checked={selectedCreditID === credit.id}
                  name={`quota-reset-credit-${resource.id}`}
                  onChange={() => setSelectedCreditID(credit.id || "")}
                  type="radio"
                  value={credit.id}
                />
                <span>
                  <strong>{tx("重置次数")} {index + 1}</strong>
                  <small>{formatResetCreditExpiry(credit.expires_at, now)} · {formatResetCreditDate(credit.expires_at)}</small>
                </span>
              </label>
            ))}
          </div>
        </FormSection>
      ) : null}
      <div className="provider-quota-card-actions">
        <Button variant="secondary" disabled={!canReset} onClick={requestReset} type="button">
          <RotateCcw size={14} />
          {tx("重置套餐")}
        </Button>
      </div>
      {detailsError ? <Alert compact>{detailsError}</Alert> : null}
      {detailsNeedRefresh ? <Alert compact>{tx("可用重置次数明细暂不可用、已过期或不一致，请点击“刷新用量与重置次数”重新查询。")}</Alert> : null}
      {!confirmation && resetError ? <Alert compact>{resetError}</Alert> : null}
      {resetNotice ? <Alert variant="success">{resetNotice}</Alert> : null}
      {confirmation ? createPortal(
        <div className="modal-backdrop provider-account-confirmation-backdrop" role="presentation">
          {resetBusy ? (
            <ModalFrame onDismiss={undefined} aria-labelledby="provider-quota-reset-progress-title" className="confirm-modal provider-account-reset-progress-modal">
              <div className="modal-scroll-body">
                <RotateCcw aria-hidden="true" className="provider-account-reset-spinner" size={64} />
                <div>
                  <h2 id="provider-quota-reset-progress-title">{tx("正在重置账号套餐")}</h2>
                  <p>{tx("正在提交重置并刷新用量与重置次数，请勿关闭页面或重复操作。")}</p>
                </div>
              </div>
            </ModalFrame>
          ) : (
            <ModalFrame onDismiss={closeConfirmation} aria-labelledby="provider-quota-reset-confirmation-title" className="confirm-modal provider-account-confirmation-modal">
              <header className="modal-header">
                <h2 id="provider-quota-reset-confirmation-title">{tx("确认重置用量窗口")}</h2>
              </header>
              <div className="modal-scroll-body">
                <div className="provider-account-confirmation-target">
                  <span>{resource.name} · {resource.id}</span>
                  <strong>{providerResourceAccountLabel(resource)}</strong>
                </div>
                <div className="provider-quota-grid">
                  <QuotaMetric label="当前剩余重置次数" value={String(confirmation.availableCount)} />
                  <QuotaMetric label="选中次数过期" value={formatResetCreditExpiry(confirmation.expiresAt, now)} />
                  <QuotaMetric label="选中次数过期时间" value={formatResetCreditDate(confirmation.expiresAt)} />
                </div>
                <p>{tx("确认后将消耗 1 次重置次数，并立即重置当前用量窗口；不会更改账号套餐类型。")}</p>
                <Alert variant="warning" compact>{tx("已使用的重置次数无法恢复。")}</Alert>
                {confirmation.attempted ? <Alert variant="warning" compact>{tx("该操作已经提交。为避免重复消耗，请保留本弹窗并使用同一次操作重试，直到获得确定结果。")}</Alert> : null}
                {!confirmation.attempted && confirmationExpired ? <Alert variant="warning" compact>{tx("选中的重置次数已经过期，请取消并刷新额度。")}</Alert> : null}
                {resetError ? <Alert compact>{resetError}</Alert> : null}
              </div>
              <div className="modal-actions">
                <Button variant="secondary" disabled={confirmation.attempted} onClick={closeConfirmation} type="button">{tx("取消")}</Button>
                <Button variant="danger" disabled={!confirmationCanSubmit} onClick={() => void confirmReset()} type="button">
                  {tx("确认重置")}
                </Button>
              </div>
            </ModalFrame>
          )}
        </div>, document.body,
      ) : null}
    </div>
  );
}

function selectAvailableCredits(credits: ProviderResetCredit[] | undefined, now: number) {
  const available = (credits ?? []).filter((credit) => credit.status?.trim().toLowerCase() === "available");
  const usable = available.filter((credit) => !hasExpiryValue(credit.expires_at) || (validExpiry(credit.expires_at) && Date.parse(credit.expires_at!) > now));
  usable.sort((left, right) => expirySortValue(left.expires_at) - expirySortValue(right.expires_at));
  return usable.filter((credit): credit is ProviderResetCredit & { id: string } => Boolean(credit.id));
}

function resetCreditIsUsable(credits: ProviderResetCredit[] | undefined, creditID: string, now: number) {
  return Boolean(creditID && selectAvailableCredits(credits, now).some((credit) => credit.id === creditID));
}

function expirySortValue(value?: string | null) {
  return validExpiry(value) ? Date.parse(value!) : Number.POSITIVE_INFINITY;
}

function validExpiry(value?: string | null) {
  return Boolean(value && Number.isFinite(Date.parse(value)));
}

function hasExpiryValue(value?: string | null) {
  return typeof value === "string" && value.trim() !== "";
}

function formatResetCreditExpiry(value: string | null | undefined, now: number) {
  if (!validExpiry(value)) return "-";
  const milliseconds = Date.parse(value!) - now;
  if (milliseconds <= 0) return tx("已过期");
  const totalMinutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  return formatResetExpiryCountdown(days, hours, minutes);
}

function formatResetCreditDate(value?: string | null) {
  if (!validExpiry(value)) return "-";
  return new Date(value!).toLocaleString(languageLocale());
}

function quotaResetDangerConfirmation(action: PluginActionDescriptor) {
  return action.metadata?.danger_confirmation?.trim() || `provider-quota-reset:${action.plugin_id}:${action.action_id}`;
}

async function readResetError(resp: Response, action: PluginActionDescriptor) {
  const payload = await resp.clone().json().catch(() => null) as { code?: string; error?: { code?: string } } | null;
  const message = await readAdminError(resp, tx("重置用量窗口"));
  const code = payload?.error?.code || payload?.code;
  const rendered = metadataList(action.metadata?.["quota_reset.unknown_outcome_codes"]).includes(code || "")
    ? `${message} ${tx("上游结果未知。请保留当前弹窗并直接重试，系统会复用同一个幂等键和重置次数。")}`
    : message;
  return new ResetRequestError(rendered, code || "unknown");
}

function resetErrorIsFinal(code: string, action: PluginActionDescriptor) {
  const genericFinalCodes = new Set([
    "quota_reset_available_count_changed",
    "quota_reset_credit_unavailable",
    "quota_reset_ineligible",
    "quota_reset_no_credit",
    "quota_reset_nothing_to_reset",
    "quota_reset_operation_failed",
    "quota_reset_operation_mismatch",
    "provider_resource_inactive",
    "provider_resource_quota_reset_unsupported",
  ]);
  return genericFinalCodes.has(code) || metadataList(action.metadata?.["quota_reset.final_error_codes"]).includes(code);
}

function resetConfirmationStorageKey(resourceID: string) {
  return `tokenhub.provider-quota-reset.${resourceID}`;
}

function legacyResetConfirmationStorageKeys(resourceID: string, action: PluginActionDescriptor | undefined) {
  return metadataList(action?.metadata?.["quota_reset.legacy_storage_key_prefixes"])
    .filter((prefix) => storageKeyPrefixIsSafe(prefix))
    .map((prefix) => `${prefix}${resourceID}`);
}

function storeResetConfirmation(resourceID: string, confirmation: ResetConfirmation) {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(resetConfirmationStorageKey(resourceID), JSON.stringify(confirmation));
    return true;
  } catch {
    return false;
  }
}

function clearStoredResetConfirmation(resourceID: string, action: PluginActionDescriptor | undefined) {
  if (typeof window === "undefined") return;
  try {
    for (const key of resetConfirmationStorageKeys(resourceID, action)) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // The server-side operation record remains the source of truth.
  }
}

function readStoredResetConfirmation(resourceID: string, action: PluginActionDescriptor | undefined): ResetConfirmation | null {
  if (typeof window === "undefined") return null;
  try {
    for (const key of resetConfirmationStorageKeys(resourceID, action)) {
      const value = JSON.parse(window.localStorage.getItem(key) || "null") as Partial<ResetConfirmation> | null;
      if (!value || typeof value.availableCount !== "number" || !Number.isFinite(value.availableCount) || typeof value.creditID !== "string" || !value.creditID || typeof value.idempotencyKey !== "string" || !value.idempotencyKey) continue;
      return { availableCount: value.availableCount, creditID: value.creditID, expiresAt: value.expiresAt, idempotencyKey: value.idempotencyKey, attempted: Boolean(value.attempted) };
    }
    return null;
  } catch {
    return null;
  }
}

function resetConfirmationStorageKeys(resourceID: string, action: PluginActionDescriptor | undefined) {
  return [resetConfirmationStorageKey(resourceID), ...legacyResetConfirmationStorageKeys(resourceID, action)];
}

function metadataList(value: string | undefined) {
  return (value || "")
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function storageKeyPrefixIsSafe(prefix: string) {
  return prefix.startsWith("tokenhub.") && prefix.endsWith(".") && prefix.length <= 128;
}

function validPendingOperation(value: ProviderResetCredits["pending_operation"]): value is NonNullable<ProviderResetCredits["pending_operation"]> {
  return Boolean(value && (value.state === "pending" || value.state === "unknown") && typeof value.idempotency_key === "string" && value.idempotency_key && typeof value.credit_id === "string" && value.credit_id && typeof value.expected_available_count === "number" && Number.isFinite(value.expected_available_count));
}

import { type ApiContext } from "../core/types";
import { adminFetch, readAdminError } from "../resources/payloads";
import { reconciliationBase } from "../domain/customer-reconciliation";
import { tx } from "../i18n/runtime";
export async function reportRequest<T>(api: ApiContext, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await adminFetch(api, reconciliationBase + path, { ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }), signal });
  if (!response.ok) throw new Error(await readAdminError(response, tx("对账请求失败")));
  return response.json() as Promise<T>;
}

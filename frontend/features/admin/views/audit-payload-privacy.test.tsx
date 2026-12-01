import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { emptyData } from "../domain/catalog";
import type { RequestDetail } from "../core/types";
import { RequestDetailPanel } from "./audit";

it("hides supplied snapshots unless platform administrator visibility is enabled", () => {
  const detail: RequestDetail = {
    log: { id: "log", request_id: "req-privacy", project_id: "project-privacy", api_key_id: "key-privacy", model: "fixture-model", status_code: 200, latency_ms: 12, created_at: "2026-09-22T00:00:00Z" },
    attempts: [], usage: [],
    payload: { id: "body", request_id: "req-privacy", request_body: "Synthetic private request", response_body: "Synthetic private response", request_truncated: false, response_truncated: false, created_at: "2026-09-22T00:00:00Z" },
  };
  render(<RequestDetailPanel data={emptyData()} requestID="req-privacy" detail={detail} loading={false} error="" showProviderCost={false} />);
  expect(screen.queryByText("请求与响应")).not.toBeInTheDocument();
  expect(screen.queryByText("Synthetic private request")).not.toBeInTheDocument();
  expect(screen.queryByText("Synthetic private response")).not.toBeInTheDocument();
});

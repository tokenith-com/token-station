import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type APIKeyUsagePoint } from "../core/types";
import { emptyData } from "../domain/catalog";
import { APIKeyUsageView, UsageTrend } from "./api-key-usage";

const zeroPoint: APIKeyUsagePoint = {
  date: "2026-08-21",
  request_count: 0,
  error_count: 0,
  average_latency_ms: 0,
  input_tokens: 0,
  cached_input_tokens: 0,
  cache_write_input_tokens: 0,
  input_audio_tokens: 0,
  output_tokens: 0,
  reasoning_output_tokens: 0,
  output_audio_tokens: 0,
  accepted_prediction_tokens: 0,
  rejected_prediction_tokens: 0,
  total_tokens: 0,
  estimated_cost_usd: 0,
};

describe("API key calendar-day requests", () => {
  it("waits for the server day window before loading nested request logs", async () => {
    let resolve!: (response: Response) => void;
    const report = new Promise<Response>(done => { resolve = done; });
    const fetcher = vi.fn(async (path: string) => path.includes("/audit/requests") ? Response.json({ data: [], pagination: {}, summary: {} }) : report);
    vi.stubGlobal("fetch", fetcher);
    render(<APIKeyUsageView api={{ baseURL: "/", adminToken: "fixture" }} data={emptyData()} user={{ id: "member", username: "member", name: "Member", email: "member@example.test", role: "consumer", status: "active" }} keyID="key" onBack={() => {}} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls[0][0]).toContain("/api-keys/key/usage?range=today");
    await act(async () => resolve(Response.json({ key: { id: "key", project_id: "p", status: "active" }, range: { from: "2026-12-02T16:00:00Z", to: "2026-12-02T23:00:00Z" }, summary: {}, quota: {}, models: [], timeseries: [], errors: [] })));
    await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path.includes("/audit/requests"))).toBe(true));
    const url = new URL(fetcher.mock.calls.find(([path]) => path.includes("/audit/requests"))![0], "https://example.test");
    expect(url.searchParams.get("since")).toBe("2026-12-02T16:00:00Z");
    expect(url.searchParams.get("until")).toBe("2026-12-02T22:59:59.999Z");
  });
});

describe("UsageTrend", () => {
  it.each(["request_count", "total_tokens", "estimated_cost_usd"] as const)(
    "shows an empty state when %s is zero across populated date buckets",
    (metric) => {
      render(<UsageTrend points={[zeroPoint, { ...zeroPoint, date: "2026-08-22" }]} metric={metric} />);

      expect(screen.getByText("所选时间范围内该指标为 0")).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: "用量趋势" })).not.toBeInTheDocument();
    },
  );

  it("renders the chart when the selected metric has a positive value", () => {
    render(<UsageTrend points={[{ ...zeroPoint, request_count: 1 }]} metric="request_count" />);

    expect(screen.getByRole("img", { name: "用量趋势" })).toBeInTheDocument();
    expect(screen.queryByText("所选时间范围内该指标为 0")).not.toBeInTheDocument();
  });
});

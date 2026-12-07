import { fireEvent, render, screen } from "@testing-library/react";
import { setActiveLanguage } from "../i18n/runtime";
import { expect, it } from "vitest";
import { emptyData, priceMetric } from "../domain/catalog";
import { ModelDirectoryView } from "./model-directory";
import { modelTokenPriceMetric, formatRetrievalUSD } from "../domain/model-token-price";

it("distinguishes confirmed free retrieval from unknown and legacy prices", () => {
  const data = emptyData();
  data.models = [
    { id: "free", name: "confirmed-free", family: "bge", modality: "embedding", status: "active", input_price_usd_per_1m: 9, embedding_price_usd_per_1m: 0, metadata: { retrieval_pricing_confirmed: "true" } },
    { id: "unknown", name: "unknown-price", family: "bge", modality: "embedding", status: "active" },
  ];
  const noop = () => {};
  render(<ModelDirectoryView api={{ baseURL: "", adminToken: "" }} config={{ view: "models", title: "Models", eyebrow: "Models", description: "", fields: [], columns: [], list: d => d.models }} data={data} loading={false} role="admin" readOnly onReload={noop} onCreateModel={noop} onOpenProviders={noop} onOpenRoutes={noop} onEditModel={noop} onDeleteModel={noop} />);
  fireEvent.change(screen.getByRole("combobox", { name: "展示方式" }), { target: { value: "table" } });
  expect(screen.getByRole("row", { name: /confirmed-free/ })).toHaveTextContent("$0.00/Mt");
  expect(screen.getByRole("row", { name: /unknown-price/ })).toHaveTextContent("$-");
  expect(modelTokenPriceMetric({ ...data.models[0], modality: "rerank", input_price_usd_per_1m: 0 })).toBe("$0.00/Mt");
  expect(modelTokenPriceMetric({ ...data.models[0], modality: "chat", input_price_usd_per_1m: 0 })).toBe("$-");
  expect(modelTokenPriceMetric({ ...data.models[0], embedding_price_usd_per_1m: 0.5 })).toBe("$0.50/Mt");
});

it("uses consistent precision for ordinary and retrieval model prices", () => {
  for (const language of ["zh-CN", "en", "ja"] as const) {
    setActiveLanguage(language);
    for (const [value, expected] of [[1, "$1.00"], [0.5, "$0.50"], [0.002, "$0.002"], [0.000001, "$0.000001"], [1.234567, "$1.234567"]] as const) {
      expect(formatRetrievalUSD(value)).toBe(expected);
      expect(priceMetric(value)).toBe(`${expected}/Mt`);
    }
    expect(formatRetrievalUSD(0)).toBe("$0.00");
    expect(formatRetrievalUSD(Number.NaN)).toBe("—");
    expect(formatRetrievalUSD(-1)).toBe("—");
  }
  setActiveLanguage("zh-CN");
});

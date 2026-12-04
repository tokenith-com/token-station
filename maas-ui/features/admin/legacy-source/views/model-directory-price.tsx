import type { Model } from "../core/types";
import { priceMetric } from "../domain/catalog";
import { modelTokenPriceMetric, formatRetrievalUSD } from "../domain/model-token-price";
import { tx } from "../i18n/runtime";

export function ModelDirectoryPrice({ model }: { model: Model }) {
  if (model.modality === "rerank" && model.metadata?.search_unit_price_usd?.trim()) {
    return <><strong>{formatRetrievalUSD(Number(model.metadata.search_unit_price_usd))}</strong><span>{tx("搜索单元价格 $/次")}</span>{model.input_price_usd_per_1m != null ? <span>{tx("输入")} · <strong>{modelTokenPriceMetric(model)}</strong></span> : null}</>;
  }
  return <><strong>{modelTokenPriceMetric(model)}</strong><span>{model.modality === "embedding" ? "Embedding" : tx("输入")}{model.modality !== "embedding" && model.modality !== "rerank" ? <> · <strong>{priceMetric(model.output_price_usd_per_1m)}</strong> {tx("输出")}</> : null}</span></>;
}

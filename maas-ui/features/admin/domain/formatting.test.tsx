import { expect, it, vi } from "vitest";
import type { AppData, Model, ModelRoute } from "../core/types";
import { emptyData } from "./catalog";
import { playgroundModels } from "./formatting";

it("sorts playground models by active routes, configured category, and name", () => {
  const readAdapters = vi.fn((): AppData["providerAdapters"] => [{
    type: "example",
    capabilities: [],
    provider_policy: {
      supports_custom_headers: true,
      model_categories: [{ key: "example", order: 10, aliases: ["example"] }],
    },
  }]);
  const model = (name: string, fields: Partial<Model> = {}): Model => ({
    id: name, name, family: "", status: "active", modality: "chat", ...fields,
  });
  const route = (id: string, modelName: string, status = "active"): ModelRoute => ({
    id, model_name: modelName, provider_id: "example", provider_model: modelName, priority: 1, weight: 1, status,
  });
  const data = {
    ...emptyData(),
    get providerAdapters() { return readAdapters(); },
    models: [
      model("zzz-example", { modality: "" }), model("routed"), model("aaa-example"), model("custom"),
      model("disabled", { status: "disabled" }), model("image", { modality: "image" }),
    ],
    routes: [route("routed", "routed"), route("disabled", "aaa-example", "disabled")],
  };

  expect(playgroundModels(data).map(({ name }) => name)).toEqual(["routed", "aaa-example", "zzz-example", "custom"]);
  expect(playgroundModels(data, false).map(({ name }) => name)).toEqual(["aaa-example", "zzz-example", "custom", "routed"]);
  expect(readAdapters.mock.calls.length).toBe(2);
});

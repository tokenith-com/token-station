import { type Model } from "../core/types";
import { modelCategoryDefinitionsFromData, modelCategoryIconSourceFromDefinitions } from "../domain/model-categories";

export { DatabaseStatusView } from "../../views/database-status";

export function modelBrandIconSource(category: string, dataOrDefinitions?: Parameters<typeof modelCategoryDefinitionsFromData>[0] | ReturnType<typeof modelCategoryDefinitionsFromData>) {
  const definitions = Array.isArray(dataOrDefinitions) ? dataOrDefinitions : modelCategoryDefinitionsFromData(dataOrDefinitions);
  return modelCategoryIconSourceFromDefinitions(category, definitions);
}

export function modelDisplayTitle(model: Model) {
  return model.metadata?.title || model.name;
}

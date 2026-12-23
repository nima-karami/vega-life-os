import {
  createSchemasByCollection,
  mapAlgorithmCategories,
  normalizeCardSchedule,
  planCardCategoryRename,
} from "@vega/shared";
import { ToolError } from "../../../core/tool-error";
import { getLoaded, type LoadedDataset } from "./dataset-loader";
import { buildUpdate, describeAffected, type PlanOutcome, requireRow } from "./plan-support";

export function planRenameCardCategory(
  dataset: LoadedDataset,
  input: { from: string; to: string },
): PlanOutcome {
  const cards = getLoaded(dataset, "cards");
  const prefs = getLoaded(dataset, "cardPrefs");
  const rename = planCardCategoryRename(cards.rows, input.from, input.to);
  if (
    rename.target === "" ||
    !createSchemasByCollection.cards.shape.category.safeParse(rename.target).success
  )
    throw new ToolError(
      "BAD_REQUEST",
      "to: enter a non-empty card category of at most 60 characters",
    );

  const operations = rename.ids.map((id) =>
    buildUpdate(
      "cards",
      cards,
      normalizeCardSchedule({ ...requireRow("cards", cards, id), category: rename.target }),
    ),
  );
  const feed = prefs.rows.find((row) => row.id === "feed");
  if (feed) {
    const categories = rename.renamePreferences(feed.categories);
    const algorithms = mapAlgorithmCategories(feed.algorithms, rename.renamePreferences);
    if (categories !== feed.categories || algorithms !== feed.algorithms)
      operations.push(
        buildUpdate("cardPrefs", prefs, {
          ...feed,
          categories,
          ...(algorithms && { algorithms }),
        }),
      );
  }
  const changeSet = { operations, guards: [] };
  return { changeSet, result: describeAffected(changeSet) };
}

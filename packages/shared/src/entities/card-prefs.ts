import { z } from "zod";
import { defineEntity } from "./base";
import { CARD_TYPE_IDS, type CardTypeId } from "./card-types";

export const ALGORITHM_NAME_MAX = 40;
export const ALGORITHMS_MAX = 50;
const feedModeSchema = z.enum(["due", "mix", "read"]);

/** A named, saved set of feed settings. An empty list means "all", as it does on the prefs themselves. */
const cardAlgorithmSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(ALGORITHM_NAME_MAX),
  mode: feedModeSchema.default("mix"),
  types: z.array(z.enum(CARD_TYPE_IDS)).default([]),
  categories: z.array(z.string()).default([]),
  /** When Today offers this algorithm. */
  remind: z.enum(["off", "morning", "evening"]).default("off"),
});

const { schema, createSchema } = defineEntity({
  id: z.literal("feed"),
  mode: feedModeSchema.default("mix"),
  types: z.array(z.enum(CARD_TYPE_IDS)).default([]),
  categories: z.array(z.string()).default([]),
  view: z.enum(["rows", "gallery"]).default("rows"),
  /** Set once, by migration v4. The synced guard that stops a second device re-running it. */
  migratedAt: z.string().nullable().default(null),
  /** Absent until the first edit, so a record from before algorithms existed gets the starter set. */
  algorithms: z.array(cardAlgorithmSchema).min(1).max(ALGORITHMS_MAX).optional(),
  /** The algorithm picked last. The mode, types and categories above stay the settings in force. */
  algorithmId: z.string().optional(),
});

export const cardPrefsSchema = schema;
export const cardPrefsCreateSchema = createSchema;
export type CardPrefs = z.infer<typeof cardPrefsSchema>;
export type CardAlgorithm = z.infer<typeof cardAlgorithmSchema>;

export const DEFAULT_CARD_PREFS: CardPrefs = {
  id: "feed",
  mode: "mix",
  types: [],
  categories: [],
  view: "rows",
  migratedAt: null,
  updatedAt: "",
  fieldUpdatedAt: {},
};

/** Rewrites every algorithm's category list, returning the held array itself when nothing moved. */
export function mapAlgorithmCategories(
  held: CardAlgorithm[] | undefined,
  mapCategories: (categories: string[]) => string[],
): CardAlgorithm[] | undefined {
  if (held === undefined) return held;
  const next = held.map((algorithm) => {
    const categories = mapCategories(algorithm.categories);
    return categories === algorithm.categories ? algorithm : { ...algorithm, categories };
  });
  return next.some((algorithm, index) => algorithm !== held[index]) ? next : held;
}

const key = (raw: string): string => raw.trim().toLowerCase();

export function isCardTypeIncluded(prefs: Pick<CardPrefs, "types">, type: CardTypeId): boolean {
  return prefs.types.length === 0 || prefs.types.includes(type);
}

export function isCardCategoryIncluded(
  prefs: Pick<CardPrefs, "categories">,
  category: string,
): boolean {
  return (
    prefs.categories.length === 0 || prefs.categories.some((label) => key(label) === key(category))
  );
}

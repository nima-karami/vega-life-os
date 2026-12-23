import {
  type Card,
  type CardAlgorithm,
  type CardPrefs,
  isCardCategoryIncluded,
  isCardTypeIncluded,
} from "@vega/shared";
import { pluralize } from "@/core/lib/plural";
import { buildFeedPool } from "./feed-pool";

type FeedSettings = Pick<CardPrefs, "mode" | "types" | "categories">;

export const EVERYTHING: FeedSettings = { mode: "mix", types: [], categories: [] };

const STARTER_ALGORITHMS: CardAlgorithm[] = [
  { id: "everything", name: "Everything", ...EVERYTHING, remind: "off" },
  { id: "vocabulary", name: "Vocabulary", ...EVERYTHING, types: ["vocabulary"], remind: "off" },
  { id: "quotes", name: "Quotes", ...EVERYTHING, types: ["quote"], remind: "off" },
  { id: "inspire", name: "Inspire", ...EVERYTHING, types: ["quote", "excerpt"], remind: "off" },
];

export const TYPE_PLURALS: Record<Card["type"], string> = {
  note: "Notes",
  quote: "Quotes",
  excerpt: "Excerpts",
  fact: "Facts",
  prompt: "Prompts",
  vocabulary: "Vocabulary",
};

const MODE_LABELS: Record<CardPrefs["mode"], string | null> = {
  due: "only what's due",
  mix: null,
  read: "just read",
};

const REMIND_LABELS: Record<CardAlgorithm["remind"], string | null> = {
  off: null,
  morning: "mornings",
  evening: "evenings",
};

const pickSettings = ({ mode, types, categories }: FeedSettings): FeedSettings => ({
  mode,
  types,
  categories,
});

function hasSameSettings(a: FeedSettings, b: FeedSettings): boolean {
  return (
    a.mode === b.mode &&
    a.types.length === b.types.length &&
    a.types.every((type) => isCardTypeIncluded(b, type)) &&
    a.categories.length === b.categories.length &&
    a.categories.every((category) => isCardCategoryIncluded(b, category))
  );
}

/** Settings saved before algorithms existed become one of their own, so nobody loses their filter. */
export function listAlgorithms(prefs: CardPrefs): CardAlgorithm[] {
  if (prefs.algorithms !== undefined) return prefs.algorithms;
  if (STARTER_ALGORITHMS.some((starter) => hasSameSettings(starter, prefs)))
    return STARTER_ALGORITHMS;
  return [
    ...STARTER_ALGORITHMS,
    { id: "my-mix", name: "My mix", ...pickSettings(prefs), remind: "off" },
  ];
}

/** Null when the settings in force match no algorithm, as after an edit made outside this app. */
export function findActiveAlgorithm(prefs: CardPrefs): CardAlgorithm | null {
  const matching = listAlgorithms(prefs).filter((algorithm) => hasSameSettings(algorithm, prefs));
  return matching.find((algorithm) => algorithm.id === prefs.algorithmId) ?? matching[0] ?? null;
}

const putInForce = (algorithm: CardAlgorithm): Partial<CardPrefs> => ({
  ...pickSettings(algorithm),
  algorithmId: algorithm.id,
});

/** Saves the list too: until then "My mix" exists only as the settings this overwrites. */
export function buildSelectPatch(prefs: CardPrefs, algorithm: CardAlgorithm): Partial<CardPrefs> {
  return { ...putInForce(algorithm), algorithms: listAlgorithms(prefs) };
}

export function buildShowEverythingPatch(prefs: CardPrefs): Partial<CardPrefs> {
  return { ...EVERYTHING, algorithms: listAlgorithms(prefs) };
}

export function buildSavePatch(prefs: CardPrefs, saved: CardAlgorithm): Partial<CardPrefs> {
  const held = listAlgorithms(prefs);
  const isNew = held.every((algorithm) => algorithm.id !== saved.id);
  const algorithms = isNew
    ? [...held, saved]
    : held.map((algorithm) => (algorithm.id === saved.id ? saved : algorithm));
  return { ...putInForce(saved), algorithms };
}

export function buildDeletePatch(prefs: CardPrefs, id: string): Partial<CardPrefs> {
  const algorithms = listAlgorithms(prefs).filter((algorithm) => algorithm.id !== id);
  if (algorithms.length === 0) return {};
  const wasActive = findActiveAlgorithm(prefs)?.id === id;
  return { algorithms, ...(wasActive && putInForce(algorithms[0])) };
}

/** Undoes one delete against the prefs as they are now, so edits made since are kept. */
export function buildRestorePatch(
  before: CardPrefs,
  current: CardPrefs,
  id: string,
): Partial<CardPrefs> {
  const listedBefore = listAlgorithms(before);
  const index = listedBefore.findIndex((algorithm) => algorithm.id === id);
  const algorithms = [...listAlgorithms(current)];
  if (index === -1 || algorithms.some((algorithm) => algorithm.id === id)) return {};
  const restored = listedBefore[index];
  algorithms.splice(index, 0, restored);

  const fallbackId = buildDeletePatch(before, id).algorithmId;
  const isStillOnFallback =
    fallbackId !== undefined && findActiveAlgorithm(current)?.id === fallbackId;
  return { algorithms, ...(isStillOnFallback && putInForce(restored)) };
}

export function buildReorderPatch(
  prefs: CardPrefs,
  activeId: string,
  overId: string,
): Partial<CardPrefs> {
  const algorithms = [...listAlgorithms(prefs)];
  const from = algorithms.findIndex((algorithm) => algorithm.id === activeId);
  const to = algorithms.findIndex((algorithm) => algorithm.id === overId);
  if (from === -1 || to === -1) return {};
  const [moved] = algorithms.splice(from, 1);
  algorithms.splice(to, 0, moved);
  // Pinned because a match on settings alone resolves by position, which this just changed.
  const active = findActiveAlgorithm(prefs);
  return { algorithms, ...(active && { algorithmId: active.id }) };
}

export function countAlgorithmCards(
  cards: Card[],
  prefs: CardPrefs,
  settings: FeedSettings,
  today: string,
): number {
  return buildFeedPool(cards, { ...prefs, ...pickSettings(settings) }, today).length;
}

export const describeAlgorithmCount = (mode: CardPrefs["mode"], count: number): string =>
  mode === "due" ? `${count} due` : pluralize(count, "card");

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function describeAlgorithm(algorithm: CardAlgorithm): string {
  const types = algorithm.types.map((type) => TYPE_PLURALS[type]).join(", ");
  const details = [
    types,
    algorithm.categories.join(", "),
    MODE_LABELS[algorithm.mode],
    REMIND_LABELS[algorithm.remind],
  ].filter(Boolean);
  return details.length === 0 ? "Every card" : sentenceCase(details.join(" · "));
}

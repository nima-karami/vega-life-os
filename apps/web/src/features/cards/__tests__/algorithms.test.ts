import { type CardAlgorithm, type CardPrefs, DEFAULT_CARD_PREFS } from "@vega/shared";
import { describe, expect, it } from "vitest";
import {
  buildDeletePatch,
  buildReorderPatch,
  buildRestorePatch,
  buildSavePatch,
  buildSelectPatch,
  buildShowEverythingPatch,
  countAlgorithmCards,
  describeAlgorithm,
  findActiveAlgorithm,
  listAlgorithms,
} from "../algorithms";
import { buildCard } from "./fixtures";

const TODAY = "2026-12-22";

const prefs = (over: Partial<CardPrefs> = {}): CardPrefs => ({ ...DEFAULT_CARD_PREFS, ...over });

const algorithm = (over: Partial<CardAlgorithm> = {}): CardAlgorithm => ({
  id: "alg_good",
  name: "Good things",
  mode: "read",
  types: ["note"],
  categories: ["Life"],
  remind: "off",
  ...over,
});

const SETTINGS = {
  mode: "read",
  types: ["note"],
  categories: ["Life"],
} satisfies Partial<CardPrefs>;

const apply = (held: CardPrefs, patch: Partial<CardPrefs>): CardPrefs => ({ ...held, ...patch });

const namesOf = (held: CardPrefs) => listAlgorithms(held).map(({ name }) => name);

describe("listAlgorithms", () => {
  it("offers the starter set until something is saved", () => {
    expect(namesOf(prefs())).toEqual(["Everything", "Vocabulary", "Quotes", "Inspire"]);
    expect(namesOf(prefs({ algorithms: [algorithm()] }))).toEqual(["Good things"]);
  });

  it("keeps a filter chosen before algorithms existed as one of its own", () => {
    const held = prefs({ mode: "due", categories: ["Language"] });
    expect(namesOf(held)).toContain("My mix");
    expect(findActiveAlgorithm(held)).toMatchObject({ mode: "due", categories: ["Language"] });
  });
});

describe("leaving a filter chosen before algorithms existed", () => {
  const held = prefs({ mode: "due", categories: ["Language"] });
  const myMix = { name: "My mix", mode: "due", categories: ["Language"] };

  it("keeps My mix after another algorithm is picked", () => {
    const next = apply(held, buildSelectPatch(held, listAlgorithms(held)[2]));
    expect(findActiveAlgorithm(next)?.name).toBe("Quotes");
    expect(listAlgorithms(next)).toContainEqual(expect.objectContaining(myMix));
  });

  it("keeps My mix after showing everything", () => {
    const next = apply(held, buildShowEverythingPatch(held));
    expect(findActiveAlgorithm(next)?.name).toBe("Everything");
    expect(listAlgorithms(next)).toContainEqual(expect.objectContaining(myMix));
  });
});

describe("findActiveAlgorithm", () => {
  it("starts on Everything", () => {
    expect(findActiveAlgorithm(prefs())?.name).toBe("Everything");
  });

  it("tells apart two algorithms with the same settings by the one picked", () => {
    const algorithms = [algorithm(), algorithm({ id: "alg_twin", name: "Twin" })];
    const held = prefs({ algorithms, algorithmId: "alg_twin", ...SETTINGS });
    expect(findActiveAlgorithm(held)?.name).toBe("Twin");
  });

  it("claims nothing when the settings were changed from elsewhere", () => {
    const held = prefs({ algorithms: [algorithm()], algorithmId: "alg_good", mode: "due" });
    expect(findActiveAlgorithm(held)).toBeNull();
  });
});

describe("buildSavePatch", () => {
  it("adds a new algorithm after the starters and puts it in force", () => {
    const saved = { ...prefs(), ...buildSavePatch(prefs(), algorithm()) };
    expect(namesOf(saved)).toEqual([
      "Everything",
      "Vocabulary",
      "Quotes",
      "Inspire",
      "Good things",
    ]);
    expect(saved).toMatchObject({ mode: "read", types: ["note"], categories: ["Life"] });
    expect(findActiveAlgorithm(saved)?.id).toBe("alg_good");
  });

  it("replaces an existing one in place", () => {
    const held = prefs({ algorithms: [algorithm(), algorithm({ id: "b", name: "B" })] });
    expect(buildSavePatch(held, algorithm({ name: "Renamed" })).algorithms).toMatchObject([
      { id: "alg_good", name: "Renamed" },
      { id: "b", name: "B" },
    ]);
  });
});

describe("buildDeletePatch", () => {
  const pair = [algorithm(), algorithm({ id: "b", name: "B", mode: "due" })];

  it("moves the feed to the first one left when the active one goes", () => {
    const held = prefs({ algorithms: pair, algorithmId: "alg_good", ...SETTINGS });
    expect(buildDeletePatch(held, "alg_good")).toMatchObject({ algorithmId: "b", mode: "due" });
  });

  it("leaves the feed alone when another one goes", () => {
    const held = prefs({ algorithms: pair, algorithmId: "alg_good", ...SETTINGS });
    expect(buildDeletePatch(held, "b")).toEqual({ algorithms: [pair[0]] });
  });

  it("refuses to delete the last one", () => {
    expect(buildDeletePatch(prefs({ algorithms: [algorithm()] }), "alg_good")).toEqual({});
  });
});

describe("buildRestorePatch", () => {
  const trio = [
    algorithm(),
    algorithm({ id: "b", name: "B", mode: "due" }),
    algorithm({ id: "c", name: "C", mode: "mix" }),
  ];
  const before = prefs({ algorithms: trio, algorithmId: "alg_good", ...SETTINGS });

  it("puts the deleted one back in its place and back in force", () => {
    const deleted = apply(before, buildDeletePatch(before, "alg_good"));
    const restored = apply(deleted, buildRestorePatch(before, deleted, "alg_good"));
    expect(namesOf(restored)).toEqual(["Good things", "B", "C"]);
    expect(findActiveAlgorithm(restored)?.id).toBe("alg_good");
  });

  it("keeps what was saved and picked after the delete", () => {
    const deleted = apply(before, buildDeletePatch(before, "alg_good"));
    const added = algorithm({ id: "new", name: "New one", types: ["fact"] });
    const edited = apply(deleted, buildSavePatch(deleted, added));
    const restored = apply(edited, buildRestorePatch(before, edited, "alg_good"));
    expect(namesOf(restored)).toEqual(["Good things", "B", "C", "New one"]);
    expect(findActiveAlgorithm(restored)?.id).toBe("new");
  });

  it("changes nothing when it is already back", () => {
    expect(buildRestorePatch(before, before, "alg_good")).toEqual({});
  });
});

describe("buildReorderPatch", () => {
  it("keeps the picked one of two alike in force when their order swaps", () => {
    const twins = [algorithm(), algorithm({ id: "alg_twin", name: "Twin" })];
    const held = prefs({ algorithms: twins, ...SETTINGS });
    const next = apply(held, buildReorderPatch(held, "alg_twin", "alg_good"));
    expect(findActiveAlgorithm(next)?.id).toBe("alg_good");
  });

  it("names no active one when none matches", () => {
    const held = prefs({ algorithms: [algorithm(), algorithm({ id: "b" })], mode: "due" });
    expect(buildReorderPatch(held, "b", "alg_good")).not.toHaveProperty("algorithmId");
  });

  it("moves one onto another's place and keeps the active one active", () => {
    const next = { ...prefs(), ...buildReorderPatch(prefs(), "inspire", "everything") };
    expect(namesOf(next)).toEqual(["Inspire", "Everything", "Vocabulary", "Quotes"]);
    expect(findActiveAlgorithm(next)?.name).toBe("Everything");
  });
});

it("counts the cards an algorithm would show, not the ones in force", () => {
  const cards = [
    buildCard({ id: "a", category: "Life" }),
    buildCard({ id: "b", category: "Work" }),
    buildCard({ id: "c", category: "Life", type: "quote" }),
  ];
  expect(countAlgorithmCards(cards, prefs({ mode: "due" }), algorithm(), TODAY)).toBe(1);
});

it("describes an algorithm in the order it is set up", () => {
  expect(describeAlgorithm(algorithm({ remind: "morning" }))).toBe(
    "Notes · Life · just read · mornings",
  );
  expect(describeAlgorithm(algorithm({ types: [], categories: [], mode: "due" }))).toBe(
    "Only what's due",
  );
  expect(describeAlgorithm(algorithm({ types: [], categories: [], mode: "mix" }))).toBe(
    "Every card",
  );
});

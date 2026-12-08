import { describe, expect, it } from "vitest";
import { cardSchema } from "../../entities/card";
import { conformCard } from "../card-write";

const fact = cardSchema.parse({
  id: "c_1",
  type: "fact",
  category: "Language",
  title: "Saudade",
  body: "A longing for something absent.",
  hasRecall: true,
  addedAt: "2026-11-20",
  box: null,
  lastReviewed: null,
  nextDue: null,
  updatedAt: "",
  fieldUpdatedAt: {},
});

describe("conformCard", () => {
  it.each([
    "vocabulary",
    "note",
    "excerpt",
    "prompt",
  ] as const)("clears stray recall on %s cards", (type) => {
    expect(conformCard({ ...fact, type }).hasRecall).toBe(false);
  });

  it("preserves recall on a promoted fact", () => {
    expect(conformCard(fact).hasRecall).toBe(true);
  });

  it("trims examples and removes blanks while preserving repeated examples", () => {
    const examples = ["  ", " first example ", "", "second example", "first example"];
    expect(conformCard({ ...fact, type: "vocabulary", examples }).examples).toEqual([
      "first example",
      "second example",
      "first example",
    ]);
  });

  it("trims synonyms and keeps the first spelling of each case-insensitive match", () => {
    const synonyms = ["  ", " Longing ", "", "LONGING", "nostalgia ", "Nostalgia"];
    expect(conformCard({ ...fact, type: "vocabulary", synonyms }).synonyms).toEqual([
      "Longing",
      "nostalgia",
    ]);
  });
});

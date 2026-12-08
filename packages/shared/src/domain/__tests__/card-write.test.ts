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
});

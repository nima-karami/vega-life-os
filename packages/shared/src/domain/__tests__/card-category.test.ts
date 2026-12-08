import { expect, it } from "vitest";
import { planCardCategoryRename } from "../card-category";
import { normalizeCardSchedule } from "../card-write";

it("merges source and destination spellings in cards and feed preferences", () => {
  const rename = planCardCategoryRename(
    [
      { id: "first", category: " OLD " },
      { id: "second", category: "NEW" },
    ],
    "old",
    " New ",
  );
  expect(rename.target).toBe("New");
  expect(rename.ids).toEqual(["first", "second"]);
  expect(rename.renamePreferences(["Old", "NEW", "Other"])).toEqual(["New", "Other"]);
  const unchanged = ["Other"];
  expect(rename.renamePreferences(unchanged)).toBe(unchanged);
});

it("keeps the schedule only if the card can be learned", () => {
  const quote = {
    type: "quote",
    hasRecall: false,
    box: 2,
    nextDue: "2026-12-10",
    lastReviewed: "2026-12-08",
  } as const;
  expect(normalizeCardSchedule(quote)).toMatchObject({
    box: null,
    nextDue: null,
    lastReviewed: null,
  });
  const learnableQuote = { ...quote, hasRecall: true };
  expect(normalizeCardSchedule(learnableQuote)).toBe(learnableQuote);
});

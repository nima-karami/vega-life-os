import { expect, it } from "vitest";
import { planCardCategoryRename } from "../card-category";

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

import { describe, expect, it } from "vitest";
import { COLLECTIONS, createEmptyDataset } from "@/core/persistence";

describe("cards collection registration", () => {
  it("registers cards and cardPrefs with empty defaults", () => {
    expect(COLLECTIONS).toContain("cards");
    expect(COLLECTIONS).toContain("cardPrefs");
    expect(createEmptyDataset().cards).toEqual([]);
    expect(createEmptyDataset().cardPrefs).toEqual([]);
  });

  it("no longer registers the sources the cards migration retired", () => {
    expect(COLLECTIONS).not.toContain("mindCards");
    expect(COLLECTIONS).not.toContain("mindMeta");
    expect(COLLECTIONS).not.toContain("vocab");
  });
});

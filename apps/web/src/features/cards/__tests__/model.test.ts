import { normalizeCategory } from "@vega/shared";
import { describe, expect, it } from "vitest";
import { isSameCategory, matchKey } from "../model";

describe("category keys", () => {
  it("normalizes by trimming and matches case-insensitively", () => {
    expect(normalizeCategory("  focus  ")).toBe("focus");
    expect(matchKey("  Focus ")).toBe("focus");
    expect(isSameCategory("Focus", " focus")).toBe(true);
    expect(isSameCategory("Focus", "other")).toBe(false);
  });
});

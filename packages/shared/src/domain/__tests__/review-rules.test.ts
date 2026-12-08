import { expect, it } from "vitest";
import { findDuplicateCanonicalPrompt } from "../review-rules";

it("only flags repeated canonical questions", () => {
  const canonical = { q: "What are you glad you did this week?", a: "first" };
  const legacy = { q: "A retired question?", a: "answer" };
  expect([
    findDuplicateCanonicalPrompt([legacy, legacy, canonical]),
    findDuplicateCanonicalPrompt([legacy, legacy, canonical, { ...canonical, a: "second" }]),
  ]).toEqual([undefined, canonical.q]);
});

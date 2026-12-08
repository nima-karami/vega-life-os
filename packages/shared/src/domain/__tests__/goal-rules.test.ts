import { expect, it } from "vitest";
import { coerceStatus, getGoalPhase } from "../goal-rules";

it("distinguishes upcoming, current and ended windows", () => {
  const goal = { start: "2026-12-08", end: "2026-12-31" };
  expect(
    ["2026-12-07", "2026-12-08", "2026-12-31", "2027-01-01"].map((today) =>
      getGoalPhase(goal, today),
    ),
  ).toEqual(["upcoming", "current", "current", "ended"]);
});

it("coerces active and paused upcoming goals to backlog", () => {
  expect([coerceStatus("active", "upcoming"), coerceStatus("paused", "upcoming")]).toEqual([
    "backlog",
    "backlog",
  ]);
});

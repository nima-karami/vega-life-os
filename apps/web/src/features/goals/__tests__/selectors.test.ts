import { describe, expect, it } from "vitest";
import type { Value } from "@/features/values/model";
import type { Goal } from "../model";
import { getFocusableGoals, getGoalPhase } from "../selectors";

const g = (over: Partial<Goal> = {}): Goal => ({
  id: "g1",
  valueId: "v1",
  name: "Goal",
  icon: "target",
  status: "active",
  start: "2026-04-01",
  end: "2026-06-30",
  progress: 0,
  subgoals: [],
  order: 0,
  ...over,
});

const value = (id: string, archivedAt: string | null = null): Value => ({
  id,
  name: id,
  icon: "compass",
  hue: "#000",
  spectrum: "courage",
  energy: 0.5,
  desc: "",
  order: 0,
  archivedAt,
  restingAt: null,
  identity: "",
});
const VALUES = [value("v1"), value("v2", "2026-05-01T00:00:00.000Z")];

describe("getFocusableGoals", () => {
  it("keeps only active goals, dropping backlog, paused, done, and abandoned", () => {
    const goals = [
      g({ id: "a", status: "active" }),
      g({ id: "b", status: "backlog" }),
      g({ id: "c", status: "paused" }),
      g({ id: "d", status: "done" }),
      g({ id: "e", status: "abandoned" }),
      g({ id: "f", status: "active" }),
    ];
    expect(getFocusableGoals(goals, VALUES).map((goal) => goal.id)).toEqual(["a", "f"]);
  });
  it("returns an empty list when no goal is active", () => {
    expect(getFocusableGoals([g({ status: "done" }), g({ status: "backlog" })], VALUES)).toEqual(
      [],
    );
  });
  it("drops an active goal whose value is archived", () => {
    expect(getFocusableGoals([g({ id: "a", valueId: "v2" })], VALUES)).toEqual([]);
  });
});

describe("getGoalPhase", () => {
  it("is upcoming before the window starts", () => {
    expect(getGoalPhase(g(), "2026-03-31")).toBe("upcoming");
  });
  it("is current within the window, endpoints inclusive", () => {
    expect(getGoalPhase(g(), "2026-04-01")).toBe("current");
    expect(getGoalPhase(g(), "2026-05-15")).toBe("current");
    expect(getGoalPhase(g(), "2026-06-30")).toBe("current");
  });
  it("is ended after the window", () => {
    expect(getGoalPhase(g(), "2026-07-01")).toBe("ended");
  });
  it("treats a single-day window as current on that day", () => {
    expect(getGoalPhase(g({ start: "2026-05-05", end: "2026-05-05" }), "2026-05-05")).toBe(
      "current",
    );
  });
  it("derives a degenerate start>end range as upcoming when today precedes start", () => {
    expect(getGoalPhase(g({ start: "2026-08-01", end: "2026-01-01" }), "2026-05-01")).toBe(
      "upcoming",
    );
  });
});

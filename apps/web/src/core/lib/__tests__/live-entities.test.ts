import { describe, expect, it } from "vitest";
import {
  findLiveGoal,
  findLiveValue,
  getLiveGoals,
  getLiveHabits,
  getOfferedGoals,
  getOfferedHabits,
  isGoalArchived,
  isHabitArchived,
  isHabitLive,
  isValueArchived,
} from "../live-entities";

const ARCHIVED_AT = "2026-05-01T00:00:00.000Z";

const values = [
  { id: "live", archivedAt: null },
  { id: "gone", archivedAt: ARCHIVED_AT },
];

const goals = [
  { id: "open", valueId: "live", status: "active" as const },
  { id: "done", valueId: "live", status: "done" as const },
  { id: "paused", valueId: "live", status: "paused" as const },
  { id: "abandoned", valueId: "live", status: "abandoned" as const },
  { id: "orphaned", valueId: "gone", status: "active" as const },
  { id: "dangling", valueId: "missing", status: "active" as const },
];

const habits = [
  { id: "running", valueId: "live", archivedAt: null, pausedAt: null },
  { id: "paused", valueId: "live", archivedAt: null, pausedAt: ARCHIVED_AT },
  { id: "archived", valueId: "live", archivedAt: ARCHIVED_AT, pausedAt: null },
  { id: "orphaned", valueId: "gone", archivedAt: null, pausedAt: null },
  { id: "valueless", valueId: "", archivedAt: null, pausedAt: null },
];

const LIVE_GOAL_IDS = ["open", "done", "paused", "dangling"];
const LIVE_HABIT_IDS = ["running", "paused", "valueless"];

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

describe("own archive flags", () => {
  it("reads a value's and a habit's stamp", () => {
    expect(isValueArchived(values[1])).toBe(true);
    expect(isValueArchived(values[0])).toBe(false);
    expect(isHabitArchived(habits[2])).toBe(true);
    expect(isHabitArchived(habits[1])).toBe(false);
  });

  it("counts only an abandoned goal as archived", () => {
    expect(ids(goals.filter(isGoalArchived))).toEqual(["abandoned"]);
  });
});

describe("getLiveGoals", () => {
  it("drops an abandoned goal and a goal under an archived value", () => {
    expect(ids(getLiveGoals(goals, values))).toEqual(LIVE_GOAL_IDS);
  });
});

describe("getLiveHabits", () => {
  it("drops an archived habit and a habit under an archived value, keeping a paused one", () => {
    expect(ids(getLiveHabits(habits, values))).toEqual(LIVE_HABIT_IDS);
  });

  it("judges a habit by its own stamp and its value, never by its goal", () => {
    expect(isHabitLive({ id: "under-abandoned", valueId: "live", archivedAt: null }, values)).toBe(
      true,
    );
  });
});

describe("findLiveValue and findLiveGoal", () => {
  it("resolve a live row and nothing for an archived, hidden or missing one", () => {
    expect(findLiveValue(values, "live")?.id).toBe("live");
    expect(findLiveValue(values, "gone")).toBeUndefined();
    expect(findLiveValue(values, null)).toBeUndefined();
    expect(findLiveGoal(goals, values, "open")?.id).toBe("open");
    expect(findLiveGoal(goals, values, "abandoned")).toBeUndefined();
    expect(findLiveGoal(goals, values, "orphaned")).toBeUndefined();
    expect(findLiveGoal(goals, values, "nope")).toBeUndefined();
  });
});

describe("picker options", () => {
  it("offer only live goals when nothing archived is selected", () => {
    expect(ids(getOfferedGoals(goals, values))).toEqual(LIVE_GOAL_IDS);
    expect(ids(getOfferedGoals(goals, values, "open"))).toEqual(LIVE_GOAL_IDS);
  });

  it("keep the selected archived goal, and no other archived one", () => {
    expect(ids(getOfferedGoals(goals, values, "abandoned"))).toEqual([
      ...LIVE_GOAL_IDS,
      "abandoned",
    ]);
    expect(ids(getOfferedGoals(goals, values, "orphaned"))).toEqual([...LIVE_GOAL_IDS, "orphaned"]);
  });

  it("keep the selected archived habit, and no other hidden one", () => {
    expect(ids(getOfferedHabits(habits, values))).toEqual(LIVE_HABIT_IDS);
    expect(ids(getOfferedHabits(habits, values, "archived"))).toEqual([
      ...LIVE_HABIT_IDS,
      "archived",
    ]);
  });

  it("ignore a selection that no longer exists", () => {
    expect(ids(getOfferedHabits(habits, values, "deleted"))).toEqual(LIVE_HABIT_IDS);
  });
});

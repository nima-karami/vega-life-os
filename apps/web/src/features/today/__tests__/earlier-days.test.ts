import { describe, expect, it } from "vitest";
import type { Habit } from "@/features/habits/model";
import type { Task } from "@/features/tasks/model";
import {
  getForwardMoveWindow,
  getHabitMoveWindow,
  hasOtherDay,
  isInWindow,
  listEarlierTasks,
} from "../earlier-days";

// 2026-11-28 is a Saturday.
const TODAY = "2026-11-28";

const task = (p: Partial<Task>): Task =>
  ({
    id: "t",
    title: "t",
    kind: "oneoff",
    habitId: null,
    date: "2026-11-27",
    time: null,
    status: "todo",
    order: 0,
    ...p,
  }) as Task;

const habitTask = (habitId: string, date: string, p: Partial<Task> = {}): Task =>
  task({ id: `${habitId}@${date}`, kind: "habit", habitId, date, slotDate: date, ...p });

const weekly = (id: string, days: number[], p: Partial<Habit> = {}): Habit =>
  ({
    id,
    schedule: { type: "weekly", days, interval: 1, anchor: "2026-01-05" },
    archivedAt: null,
    pausedAt: null,
    ...p,
  }) as Habit;

const monthly = (id: string, dayOfMonth: number): Habit =>
  ({
    id,
    schedule: { type: "monthly", daysOfMonth: [dayOfMonth], lastDay: false },
    archivedAt: null,
    pausedAt: null,
  }) as Habit;

const DAILY = weekly("daily", [1, 1, 1, 1, 1, 1, 1]);
const MON_WED_FRI = weekly("mwf", [1, 0, 1, 0, 1, 0, 0]);
const ON_THE_25TH = monthly("transfer", 25);
const HABITS = [DAILY, MON_WED_FRI, ON_THE_25TH];

const idsOf = (tasks: Task[]) => tasks.map((t) => t.id);

describe("listEarlierTasks", () => {
  it("lists one-off todos from any earlier day, oldest first, then by time", () => {
    const tasks = [
      task({ id: "late", time: "18:00" }),
      task({ id: "early", time: "09:00" }),
      task({ id: "ancient", date: "2026-03-01" }),
    ];
    expect(idsOf(listEarlierTasks(tasks, [], TODAY))).toEqual(["ancient", "early", "late"]);
  });

  it("leaves out today, the future, undated and resolved tasks", () => {
    const tasks = [
      task({ id: "today", date: TODAY }),
      task({ id: "future", date: "2026-11-29" }),
      task({ id: "undated", date: null, status: "open" }),
      task({ id: "done", status: "done" }),
      task({ id: "skip", status: "skip" }),
    ];
    expect(listEarlierTasks(tasks, [], TODAY)).toEqual([]);
  });

  it("never lists a missed daily habit task", () => {
    const tasks = [habitTask("daily", "2026-11-27"), habitTask("daily", "2026-11-20")];
    expect(listEarlierTasks(tasks, HABITS, TODAY)).toEqual([]);
  });

  it("lists a missed weekly habit task only until the habit's next turn", () => {
    const friday = habitTask("mwf", "2026-11-27");
    const wednesday = habitTask("mwf", "2026-11-25");
    expect(idsOf(listEarlierTasks([friday, wednesday], HABITS, TODAY))).toEqual([friday.id]);
    expect(listEarlierTasks([friday], HABITS, "2026-11-30")).toEqual([]);
  });

  it("lists a missed monthly habit task until the day before its next turn", () => {
    const transfer = habitTask("transfer", "2026-11-25");
    expect(idsOf(listEarlierTasks([transfer], HABITS, TODAY))).toEqual([transfer.id]);
    expect(idsOf(listEarlierTasks([transfer], HABITS, "2026-12-24"))).toEqual([transfer.id]);
    expect(listEarlierTasks([transfer], HABITS, "2026-12-25")).toEqual([]);
  });

  it("keeps listing a habit task that was moved and still not done", () => {
    const moved = habitTask("transfer", "2026-11-25", { date: "2026-11-27" });
    expect(idsOf(listEarlierTasks([moved], HABITS, TODAY))).toEqual([moved.id]);
  });

  it("leaves out tasks of a paused, archived or deleted habit", () => {
    const paused = monthly("paused", 25);
    paused.pausedAt = "2026-11-26";
    const archived = monthly("archived", 25);
    archived.archivedAt = "2026-11-26";
    const tasks = [
      habitTask("paused", "2026-11-25"),
      habitTask("archived", "2026-11-25"),
      habitTask("deleted", "2026-11-25"),
    ];
    expect(listEarlierTasks(tasks, [paused, archived], TODAY)).toEqual([]);
  });
});

describe("listEarlierTasks after a schedule change", () => {
  it("keeps only the newest missed turn of a habit that used to run daily", () => {
    const nowMonthly = monthly("daily", 1);
    const tasks = ["2026-11-20", "2026-11-26", "2026-11-27"].map((d) => habitTask("daily", d));
    expect(idsOf(listEarlierTasks(tasks, [nowMonthly], TODAY))).toEqual(["daily@2026-11-27"]);
  });

  it("owes nothing for a habit whose schedule has no days", () => {
    const never = weekly("never", [0, 0, 0, 0, 0, 0, 0]);
    expect(listEarlierTasks([habitTask("never", "2026-11-25")], [never], TODAY)).toEqual([]);
  });
});

describe("getHabitMoveWindow", () => {
  it("is open for a one-off task", () => {
    expect(getHabitMoveWindow(task({}), HABITS, [])).toEqual({ min: null, max: null });
  });

  it("pins a daily habit task to its own day", () => {
    const window = getHabitMoveWindow(habitTask("daily", "2026-11-27"), HABITS, []);
    expect(window).toEqual({ min: "2026-11-27", max: "2026-11-27" });
  });

  it("spans the days between a weekly habit's neighbouring turns", () => {
    const window = getHabitMoveWindow(habitTask("mwf", "2026-11-27"), HABITS, []);
    expect(window).toEqual({ min: "2026-11-26", max: "2026-11-29" });
  });

  it("follows the turn, not the day the task was moved to", () => {
    const moved = habitTask("transfer", "2026-11-25", { date: "2026-11-28" });
    expect(getHabitMoveWindow(moved, HABITS, [])).toEqual({ min: "2026-10-26", max: "2026-12-24" });
  });
});

describe("getHabitMoveWindow around the habit's other tasks", () => {
  const MONDAYS = weekly("mon", [1, 0, 0, 0, 0, 0, 0]);
  const missed = habitTask("mon", "2026-11-23");
  const upcoming = habitTask("mon", "2026-11-30");

  it("stops the next turn's task landing on or before a carried one", () => {
    const carried = { ...missed, date: TODAY };
    const window = getForwardMoveWindow(upcoming, [MONDAYS], [carried, upcoming], TODAY);
    expect(window).toEqual({ min: "2026-11-29", max: "2026-12-06" });
  });

  it("leaves a missed task no day once the next turn's task was pulled to today", () => {
    const pulled = { ...upcoming, date: TODAY };
    const window = getForwardMoveWindow(missed, [MONDAYS], [missed, pulled], TODAY);
    expect(isInWindow(window, TODAY)).toBe(false);
    expect(hasOtherDay(window, missed.date)).toBe(false);
  });

  it("ignores other habits and the task itself", () => {
    const other = habitTask("mwf", "2026-11-27");
    const window = getHabitMoveWindow(missed, [MONDAYS, MON_WED_FRI], [missed, other]);
    expect(window).toEqual({ min: "2026-11-17", max: "2026-11-29" });
  });
});

describe("isInWindow", () => {
  it("checks both ends and treats null as open", () => {
    expect(isInWindow({ min: "2026-12-01", max: "2026-12-13" }, "2026-11-29")).toBe(false);
    expect(isInWindow({ min: "2026-12-01", max: null }, "2026-12-01")).toBe(true);
    expect(isInWindow({ min: null, max: "2026-12-13" }, "2026-12-14")).toBe(false);
  });
});

describe("getForwardMoveWindow", () => {
  it("never opens before today", () => {
    const window = getForwardMoveWindow(habitTask("transfer", "2026-11-25"), HABITS, [], TODAY);
    expect(window).toEqual({ min: TODAY, max: "2026-12-24" });
    expect(getForwardMoveWindow(task({}), HABITS, [], TODAY)).toEqual({ min: TODAY, max: null });
  });
});

describe("hasOtherDay", () => {
  it("is false when the window is the task's own day or is empty", () => {
    expect(hasOtherDay({ min: TODAY, max: TODAY }, TODAY)).toBe(false);
    expect(hasOtherDay({ min: TODAY, max: "2026-11-27" }, "2026-11-27")).toBe(false);
  });

  it("is true when another day fits", () => {
    expect(hasOtherDay({ min: TODAY, max: null }, TODAY)).toBe(true);
    expect(hasOtherDay({ min: TODAY, max: TODAY }, "2026-11-25")).toBe(true);
    expect(hasOtherDay({ min: TODAY, max: "2026-11-30" }, TODAY)).toBe(true);
  });
});

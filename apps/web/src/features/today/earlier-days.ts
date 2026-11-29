import {
  byTime,
  findSlotOnOrBefore,
  getNextOccurrence,
  isHabitActive,
  shiftISO,
} from "@vega/shared";
import type { Habit } from "@/features/habits/model";
import type { Task } from "@/features/tasks/model";

/** The days a task may be moved to; null means that side is open. */
export interface MoveWindow {
  min: string | null;
  max: string | null;
}

const OPEN_WINDOW: MoveWindow = { min: null, max: null };

const laterOf = (a: string | null, b: string) => (a !== null && a > b ? a : b);

/** A habit's latest turn up to today, for each habit that still generates turns. */
function indexLatestTurns(habits: Habit[], today: string): Map<string, string | null> {
  return new Map(
    habits.filter(isHabitActive).map((h) => [h.id, findSlotOnOrBefore(h.schedule, today)]),
  );
}

/** A missed habit task stays owed until its habit's next turn arrives. */
function isHabitTaskOwed(task: Task, latestTurns: Map<string, string | null>): boolean {
  if (task.habitId === null || !latestTurns.has(task.habitId)) return false;
  const turn = task.slotDate ?? task.date;
  const latestTurn = latestTurns.get(task.habitId) ?? null;
  return turn != null && (latestTurn === null || latestTurn <= turn);
}

/**
 * Unfinished tasks from before today that are still worth placing: every one-off, and
 * a habit task only while its own turn lasts, so a daily habit never shows.
 */
export function listEarlierTasks(tasks: Task[], habits: Habit[], today: string): Task[] {
  const latestTurns = indexLatestTurns(habits, today);
  return tasks
    .filter(
      (t) =>
        t.status === "todo" &&
        t.date != null &&
        t.date < today &&
        (t.habitId === null || isHabitTaskOwed(t, latestTurns)),
    )
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || byTime(a, b));
}

/**
 * A habit task may only move inside its own turn: after the habit's previous turn and
 * before its next one. Outside that, the day already has this habit and it would show twice.
 */
export function getHabitMoveWindow(task: Task, habits: Habit[]): MoveWindow {
  const turn = task.slotDate ?? task.date;
  const habit = task.habitId === null ? undefined : habits.find((h) => h.id === task.habitId);
  if (!habit || turn == null) return OPEN_WINDOW;
  const previousTurn = findSlotOnOrBefore(habit.schedule, shiftISO(turn, -1));
  const nextTurn = getNextOccurrence(habit.schedule, shiftISO(turn, 1));
  return {
    min: previousTurn === null ? null : shiftISO(previousTurn, 1),
    max: nextTurn === null ? null : shiftISO(nextTurn, -1),
  };
}

/** The window for a move made from Today, which never sends a task into the past. */
export function getForwardMoveWindow(task: Task, habits: Habit[], today: string): MoveWindow {
  const window = getHabitMoveWindow(task, habits);
  return { min: laterOf(window.min, today), max: window.max };
}

/** Whether the window holds any day other than the one the task is already on. */
export function hasOtherDay(window: MoveWindow, currentDate: string | null): boolean {
  if (window.min === null || window.max === null) return true;
  if (window.max < window.min) return false;
  return window.max > window.min || window.min !== currentDate;
}

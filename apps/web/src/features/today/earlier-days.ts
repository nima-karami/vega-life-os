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

const pickLater = (a: string | null, b: string) => (a !== null && a > b ? a : b);
const pickEarlier = (a: string | null, b: string) => (a !== null && a < b ? a : b);
const getTurn = (task: Task) => task.slotDate ?? task.date ?? null;

/** A habit's latest turn up to today, for each habit that still generates turns. */
function indexLatestTurns(habits: Habit[], today: string): Map<string, string | null> {
  return new Map(
    habits.filter(isHabitActive).map((h) => [h.id, findSlotOnOrBefore(h.schedule, today)]),
  );
}

/** A missed habit task stays owed until its habit's next turn arrives. */
function isHabitTaskOwed(task: Task, latestTurns: Map<string, string | null>): boolean {
  if (task.habitId === null || !latestTurns.has(task.habitId)) return false;
  const turn = getTurn(task);
  const latestTurn = latestTurns.get(task.habitId) ?? null;
  return turn !== null && latestTurn !== null && latestTurn <= turn;
}

/** One owed task per habit: after a schedule change only the newest missed turn still counts. */
function keepNewestPerHabit(tasks: Task[]): Task[] {
  const newest = new Map<string, Task>();
  for (const task of tasks) {
    if (task.habitId === null) continue;
    const kept = newest.get(task.habitId);
    if (!kept || (getTurn(kept) ?? "") < (getTurn(task) ?? "")) newest.set(task.habitId, task);
  }
  return tasks.filter((t) => t.habitId === null || newest.get(t.habitId) === t);
}

/**
 * Unfinished tasks from before today that are still worth placing: every one-off, and
 * a habit task only while its own turn lasts, so a daily habit never shows.
 */
export function listEarlierTasks(tasks: Task[], habits: Habit[], today: string): Task[] {
  const latestTurns = indexLatestTurns(habits, today);
  const unfinished = tasks.filter(
    (t) =>
      t.status === "todo" &&
      t.date != null &&
      t.date < today &&
      (t.habitId === null || isHabitTaskOwed(t, latestTurns)),
  );
  return keepNewestPerHabit(unfinished).sort(
    (a, b) => (a.date ?? "").localeCompare(b.date ?? "") || byTime(a, b),
  );
}

/** Keeps a habit task off any day another task of the same habit already holds. */
function fitAroundSiblings(window: MoveWindow, task: Task, turn: string, tasks: Task[]) {
  let { min, max } = window;
  for (const sibling of tasks) {
    const siblingTurn = getTurn(sibling);
    if (sibling.habitId !== task.habitId || sibling.id === task.id) continue;
    if (sibling.date == null || siblingTurn === null) continue;
    if (siblingTurn < turn) min = pickLater(min, shiftISO(sibling.date, 1));
    if (siblingTurn > turn) max = pickEarlier(max, shiftISO(sibling.date, -1));
  }
  return { min, max };
}

/**
 * A habit task may only move inside its own turn: after the habit's previous turn and
 * before its next one, and never onto or past a neighbouring turn's task that was itself
 * moved. Outside that, the day already has this habit and it would show twice.
 */
export function getHabitMoveWindow(task: Task, habits: Habit[], tasks: Task[]): MoveWindow {
  const turn = getTurn(task);
  const habit = task.habitId === null ? undefined : habits.find((h) => h.id === task.habitId);
  if (!habit || turn === null) return OPEN_WINDOW;
  const previousTurn = findSlotOnOrBefore(habit.schedule, shiftISO(turn, -1));
  const nextTurn = getNextOccurrence(habit.schedule, shiftISO(turn, 1));
  const ownTurn = {
    min: previousTurn === null ? null : shiftISO(previousTurn, 1),
    max: nextTurn === null ? null : shiftISO(nextTurn, -1),
  };
  return fitAroundSiblings(ownTurn, task, turn, tasks);
}

/** The window for a move made from Today, which never sends a task into the past. */
export function getForwardMoveWindow(
  task: Task,
  habits: Habit[],
  tasks: Task[],
  today: string,
): MoveWindow {
  const turnWindow = getHabitMoveWindow(task, habits, tasks);
  return { min: pickLater(turnWindow.min, today), max: turnWindow.max };
}

export function isInWindow(window: MoveWindow, date: string): boolean {
  return (window.min === null || date >= window.min) && (window.max === null || date <= window.max);
}

/** Whether the window holds any day other than the one the task is already on. */
export function hasOtherDay(window: MoveWindow, currentDate: string | null): boolean {
  if (window.min === null || window.max === null) return true;
  if (window.max < window.min) return false;
  return window.max > window.min || window.min !== currentDate;
}

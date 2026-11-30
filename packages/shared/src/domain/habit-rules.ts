import type { TaskCreate as Task } from "../entities/task";
import type { HabitShape } from "./build-habit";
import { localDayOf, todayISO } from "./date";
import { habitLifecycle, isHabitActive } from "./habit-lifecycle";
import { closeOpenPause } from "./paused-spans";
import { findSlotOnOrBefore } from "./recurrence";
/** undone, non-detached habit instances whose turn is today or later — the set a schedule
 *  change or archive rebuilds/strips. Past turns stay, even when carried onto a later day. */
export function findFutureUndoneInstanceIds(
  tasks: Task[],
  habitId: string,
  today = todayISO(),
): string[] {
  return tasks
    .filter((t) => {
      const turn = t.slotDate ?? t.date;
      return t.habitId === habitId && turn && turn >= today && t.status === "todo" && !t.detached;
    })
    .map((t) => t.id);
}

/** What an instance copies from its habit, as [habit field, task field]. */
const INHERITED_FIELDS = [
  ["name", "title"],
  ["durationMin", "durationMin"],
  ["valueId", "valueId"],
  ["goalId", "goalId"],
] as const;

const isOpenInstance = (task: Task, habitId: string) =>
  task.habitId === habitId && task.status === "todo" && !task.detached;

/**
 * The edits a habit change owes its undone instances from today on, so a renamed or
 * resized habit does not leave tasks behind. A field the user changed on one task, so it
 * no longer matches the habit's old value, stays as they set it.
 */
export function planInstanceEdits(
  tasks: Task[],
  before: HabitShape,
  after: HabitShape,
  today = todayISO(),
): { id: string; patch: Partial<Task> }[] {
  const changed = INHERITED_FIELDS.filter(([field]) => before[field] !== after[field]);
  const isTimeChanged = before.time !== after.time;
  if (changed.length === 0 && !isTimeChanged) return [];
  const latestTurn =
    isTimeChanged && isHabitActive(before) ? findSlotOnOrBefore(before.schedule, today) : null;
  return tasks.flatMap((task) => {
    if (!isOpenInstance(task, after.id)) return [];
    const isCurrent = [task.date, task.slotDate].some((day) => day != null && day >= today);
    const patch = Object.fromEntries(
      isCurrent
        ? changed
            .filter(([field, taskField]) => task[taskField] === before[field])
            .map(([field, taskField]) => [taskField, after[field]])
        : [],
    ) as Partial<Task>;
    const isOwed = latestTurn !== null && (task.slotDate ?? task.date) === latestTurn;
    if (isTimeChanged && task.date !== null && task.time === before.time && (isCurrent || isOwed)) {
      patch.time = after.time;
    }
    return Object.keys(patch).length > 0 ? [{ id: task.id, patch }] : [];
  });
}

export function applyHabitTransition<H extends HabitShape>(
  habit: H,
  state: "pause" | "resume" | "archive" | "unarchive",
  tasks: Task[],
  now = { today: todayISO(), nowIso: new Date().toISOString(), dayOf: localDayOf },
): { habit: H; removeTaskIds: string[]; shouldRegenerate: boolean } {
  const lifecycle = habitLifecycle(habit);
  const unchanged = { habit, removeTaskIds: [], shouldRegenerate: false };
  if (state === "unarchive")
    return lifecycle === "archived"
      ? { ...unchanged, habit: { ...habit, archivedAt: null }, shouldRegenerate: true }
      : unchanged;
  if (state === "resume")
    return lifecycle === "paused"
      ? {
          ...unchanged,
          habit: {
            ...habit,
            pausedAt: null,
            resumedAt: now.nowIso,
            pausedSpans: closeOpenPause(habit, tasks, now.today, now.dayOf),
          },
          shouldRegenerate: true,
        }
      : unchanged;
  if (lifecycle === "archived" || (state === "pause" && lifecycle !== "active")) return unchanged;
  const change =
    state === "pause"
      ? { pausedAt: now.nowIso }
      : {
          archivedAt: now.nowIso,
          pausedAt: null,
          pausedSpans: closeOpenPause(habit, tasks, now.today, now.dayOf),
        };
  return {
    habit: { ...habit, ...change },
    removeTaskIds: findFutureUndoneInstanceIds(tasks, habit.id, now.today),
    shouldRegenerate: false,
  };
}

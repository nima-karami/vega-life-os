import {
  applyHabitTransition,
  applyTaskPatch,
  buildHabit,
  findFutureUndoneInstanceIds,
  planInstanceEdits,
  planUpcoming,
  uid,
} from "@vega/shared";
import { saveBulkPut, saveBulkRemove, savePut, saveRemove } from "@/core/store/persist";
import type { Slice } from "@/core/store/slice";
import type { RootState } from "@/core/store/types";
import type { Task } from "@/features/tasks/model";
import { saveTaskChurn } from "@/features/tasks/runway";
import { pickDefaultValueId } from "./default-value";
import type { Habit } from "./model";

export interface HabitsSlice {
  habits: Habit[];
  addHabit: (patch?: Partial<Habit>) => Habit;
  updateHabit: (id: string, patch: Partial<Habit>) => void;
  removeHabit: (id: string) => void;
  /** retire a habit non-destructively: set archivedAt = now and strip its future
   *  undone, non-detached task instances (history is preserved). Idempotent. */
  archiveHabit: (id: string) => void;
  /** bring a habit back: clear archivedAt and regenerate future instances from
   *  today forward (no back-fill of the archived gap). Idempotent. */
  unarchiveHabit: (id: string) => void;
  /** pause a habit non-destructively: set pausedAt = now and strip its future undone,
   *  non-detached instances (history preserved). No regenerate. Active habits only. */
  pauseHabit: (id: string) => void;
  /** resume a paused habit: clear pausedAt, record the paused days as a neutral
   *  span (resumedAt = now), and regenerate upcoming instances. Paused habits only. */
  resumeHabit: (id: string) => void;
}

interface HabitChange {
  habits: Habit[];
  changed: Habit;
  /** instances the change strips; dropped without a prior, so a rejected delete just refetches */
  strippedTaskIds?: string[];
  /** rebuild the runway from today, as `ensureUpcoming` would */
  regenerate?: boolean;
  /** the habit as it was, when the change should reach the instances already made */
  before?: Habit;
}

/** Applies a habit edit to its surviving instances and writes the ones that changed. */
function syncInstances(tasks: Task[], before: Habit, after: Habit): Task[] {
  const patchById = new Map(planInstanceEdits(tasks, before, after).map((e) => [e.id, e.patch]));
  if (patchById.size === 0) return tasks;
  const priors: Task[] = [];
  const updated: Task[] = [];
  const next = tasks.map((task) => {
    const patch = patchById.get(task.id);
    if (!patch) return task;
    priors.push(task);
    updated.push(applyTaskPatch(task, patch));
    return updated[updated.length - 1] ?? task;
  });
  void saveBulkPut(
    "tasks",
    updated,
    priors.map((prior) => ({ kind: "update" as const, prior })),
  );
  return next;
}

/** A habit write and everything it does to the runway, as one store update. */
function commitHabitChange(
  set: (partial: Partial<RootState>) => void,
  get: () => RootState,
  { habits, changed, strippedTaskIds = [], regenerate = false, before }: HabitChange,
): void {
  const drop = new Set(strippedTaskIds);
  const kept = drop.size ? get().tasks.filter((t) => !drop.has(t.id)) : get().tasks;
  const tasks = before ? syncInstances(kept, before, changed) : kept;
  const plan = regenerate
    ? planUpcoming({ tasks, habits, values: get().values }, undefined, undefined, uid)
    : { stale: [], created: [], tasks };
  set({ habits, tasks: plan.tasks });
  savePut("habits", changed);
  saveTaskChurn(
    [
      ...strippedTaskIds.map((taskId) => ({ id: taskId })),
      ...plan.stale.map((t) => ({ id: t.id, prior: t })),
    ],
    plan.created,
  );
}

const replaceHabit = (habits: Habit[], next: Habit) =>
  habits.map((h) => (h.id === next.id ? next : h));

function transitionHabit(
  set: (partial: Partial<RootState>) => void,
  get: () => RootState,
  id: string,
  state: Parameters<typeof applyHabitTransition>[1],
) {
  const prior = get().habits.find((row) => row.id === id);
  if (!prior) return;
  const { habit, removeTaskIds, shouldRegenerate } = applyHabitTransition(
    prior,
    state,
    get().tasks,
  );
  if (habit === prior) return;
  commitHabitChange(set, get, {
    habits: replaceHabit(get().habits, habit),
    changed: habit,
    strippedTaskIds: removeTaskIds,
    regenerate: shouldRegenerate,
  });
}
export const createHabitsSlice: Slice<HabitsSlice> = (set, get) => ({
  habits: [],

  addHabit: (patch = {}) => {
    const habit = buildHabit(
      patch,
      { valueId: patch.valueId ?? pickDefaultValueId(get().values), icon: "repeat" },
      undefined,
      uid,
    );
    // newest first, and scheduled right away so it shows in calendar/today without a reload
    commitHabitChange(set, get, {
      habits: [habit, ...get().habits],
      changed: habit,
      regenerate: true,
    });
    return habit;
  },

  updateHabit: (id, patch) => {
    const habit = get().habits.find((h) => h.id === id);
    if (!habit) return;
    const next: Habit = { ...habit, ...patch, id };
    // a new definition rebuilds the future undone instances (detached ones are the user's)
    const rebuildsRunway = patch.schedule !== undefined;
    commitHabitChange(set, get, {
      habits: replaceHabit(get().habits, next),
      changed: next,
      before: habit,
      strippedTaskIds: rebuildsRunway ? findFutureUndoneInstanceIds(get().tasks, id) : [],
      regenerate: rebuildsRunway || habit.time !== next.time,
    });
  },

  removeHabit: (id) => {
    // cascade: a deleted habit takes its task instances with it (no ghost tasks)
    const orphanTaskIds = get()
      .tasks.filter((t) => t.habitId === id)
      .map((t) => t.id);
    set((s) => ({
      habits: s.habits.filter((h) => h.id !== id),
      tasks: s.tasks.filter((t) => t.habitId !== id),
    }));
    saveRemove("habits", id);
    if (orphanTaskIds.length) void saveBulkRemove("tasks", orphanTaskIds);
  },

  archiveHabit: (id) => transitionHabit(set, get, id, "archive"),
  unarchiveHabit: (id) => transitionHabit(set, get, id, "unarchive"),
  pauseHabit: (id) => transitionHabit(set, get, id, "pause"),
  resumeHabit: (id) => transitionHabit(set, get, id, "resume"),
});

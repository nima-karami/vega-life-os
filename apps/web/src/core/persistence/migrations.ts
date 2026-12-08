import { isActiveOn, normalizeHabit, todayISO } from "@vega/shared";
import { saveBulkPut, saveBulkRemove } from "@/core/store/persist";
import type { Habit } from "@/features/habits/model";
import type { Task } from "@/features/tasks/model";
import { RETIRED_HUE_REPLACEMENT } from "@/features/values/color";
import type { Value } from "@/features/values/model";

/** Bumped whenever a one-time data migration must run.
 *  v1: consolidate habit cadence onto `schedule` (strip legacy `days`/`recurrence`)
 *      and prune habit instances that no longer match their schedule.
 *  v2: backfill `slotDate` (= date) and `completedAt` (= slot day for existing dones,
 *      treated as on-time) onto tasks, and dedupe any same habitId@slotDate.
 *  v3: move values off the two hues retired when the card became the colour
 *      (slate/ink) onto their nearest surviving neighbour.
 *  A marker of 4, left by the retired fold of mindCards/mindMeta/vocab into `cards`, reads
 *  as current. */
export const DATA_VERSION = 3;

interface MigrationState {
  authUid: string | null;
  habits: Habit[];
  tasks: Task[];
  values: Value[];
}

type MigrationPatch = {
  habits?: Habit[];
  tasks?: Task[];
  values?: Value[];
};

/** Rank for picking the survivor among duplicate-slot instances: a resolved
 *  (done/skip) instance beats an un-moved (date===slotDate) one, which beats the rest. */
const dedupeRank = (t: Task) =>
  t.status === "done" || t.status === "skip" ? 2 : t.slotDate === t.date ? 1 : 0;

/** Pure migration: normalize habits, backfill the slot/completion fields on tasks,
 *  move values off retired hues, and collect ids to drop — both schedule mismatches
 *  and duplicate slots. */
export function migrateData(snapshot: { habits: Habit[]; tasks: Task[]; values: Value[] }): {
  habits: Habit[];
  tasks: Task[];
  values: Value[];
  rehuedValueIds: string[];
  prunedTaskIds: string[];
} {
  const habits = snapshot.habits.map((habit) => normalizeHabit(habit));
  const today = todayISO();
  const habitById = new Map(habits.map((h) => [h.id, h]));

  const tasks = snapshot.tasks.map((t) => ({
    ...t,
    slotDate: t.slotDate ?? (t.habitId ? t.date : null),
    // historical completions have no recorded time → treat them as on-time
    completedAt: t.completedAt ?? (t.status === "done" ? (t.date ?? t.slotDate ?? today) : null),
  }));

  // Dedupe duplicate habitId@slotDate (best survivor wins; earliest breaks a tie).
  const best = new Map<string, Task>();
  const dupIds: string[] = [];
  for (const t of tasks) {
    if (t.habitId == null || t.slotDate == null) continue;
    const key = `${t.habitId}@${t.slotDate}`;
    const prev = best.get(key);
    if (!prev) best.set(key, t);
    else if (dedupeRank(t) > dedupeRank(prev)) {
      dupIds.push(prev.id);
      best.set(key, t);
    } else dupIds.push(t.id);
  }

  // Future, undone, non-detached instances whose slot no longer matches the schedule.
  const prunedSchedule = tasks
    .filter((t) => {
      const slot = t.slotDate ?? t.date;
      return (
        t.habitId != null &&
        slot != null &&
        slot >= today &&
        t.status === "todo" &&
        !t.detached &&
        habitById.has(t.habitId) &&
        !isActiveOn(habitById.get(t.habitId) as Habit, slot)
      );
    })
    .map((t) => t.id);

  const rehuedValueIds: string[] = [];
  const values = snapshot.values.map((v) => {
    const replacement = v.hue ? RETIRED_HUE_REPLACEMENT[v.hue.toLowerCase()] : undefined;
    if (!replacement) return v;
    rehuedValueIds.push(v.id);
    return { ...v, hue: replacement };
  });

  const prunedTaskIds = [...new Set([...dupIds, ...prunedSchedule])];
  return { habits, tasks, values, rehuedValueIds, prunedTaskIds };
}

// Per-dataset version marker. Persisted in localStorage when available (browser);
// an in-memory fallback keeps node/test runs deterministic.
const memVersions = new Map<string, number>();
const markerKey = (uid: string | null) => `vega:dataVersion:${uid ?? "local"}`;

function readDataVersion(uid: string | null): number {
  const key = markerKey(uid);
  if (typeof localStorage !== "undefined") return Number(localStorage.getItem(key) ?? 0);
  return memVersions.get(key) ?? 0;
}

function writeDataVersion(uid: string | null, v: number): void {
  const key = markerKey(uid);
  if (typeof localStorage !== "undefined") localStorage.setItem(key, String(v));
  else memVersions.set(key, v);
}

/** Equal as stored data: key order is ignored and an absent key reads as null, as on the server. */
function isSameStoredValue(left: unknown, right: unknown): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) =>
    isSameStoredValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

/** The migrated rows that differ from what was loaded. */
function findChangedRows<T extends { id: string }>(before: T[], after: T[]): T[] {
  const beforeById = new Map(before.map((row) => [row.id, row]));
  return after.filter((row) => !isSameStoredValue(beforeById.get(row.id), row));
}

/**
 * Signed in there is no on-disk marker a fresh browser could read, so this pass re-runs on every
 * new device. It persists only what it changed, so a re-run over migrated rows writes nothing.
 */
function runEntityMigrations(
  get: () => MigrationState,
  set: (patch: MigrationPatch) => void,
): void {
  const before = get();
  const { habits, tasks, values, prunedTaskIds } = migrateData({
    habits: before.habits,
    tasks: before.tasks,
    values: before.values,
  });
  const drop = new Set(prunedTaskIds);
  const nextTasks = tasks.filter((t) => !drop.has(t.id));
  set({ habits, tasks: nextTasks, values });

  const changedHabits = findChangedRows(before.habits, habits);
  const changedValues = findChangedRows(before.values, values);
  const changedTasks = findChangedRows(before.tasks, nextTasks);
  if (changedHabits.length) void saveBulkPut("habits", changedHabits);
  if (changedValues.length) void saveBulkPut("values", changedValues);
  if (changedTasks.length) void saveBulkPut("tasks", changedTasks);
  if (prunedTaskIds.length) void saveBulkRemove("tasks", prunedTaskIds);
}

/** One-time, idempotent, version-gated migration for the active dataset. */
export function runDataMigrations(
  get: () => MigrationState,
  set: (patch: MigrationPatch) => void,
): void {
  const uid = get().authUid;
  if (readDataVersion(uid) >= DATA_VERSION) return;
  runEntityMigrations(get, set);
  writeDataVersion(uid, DATA_VERSION);
}

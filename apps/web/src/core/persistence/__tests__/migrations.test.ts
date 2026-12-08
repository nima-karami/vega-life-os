import { normalizeHabit } from "@vega/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveBulkPut, saveBulkRemove, savePut, saveRemove } from "@/core/store/persist";
import type { Habit } from "@/features/habits/model";
import type { Task } from "@/features/tasks/model";
import { RETIRED_HUE_REPLACEMENT } from "@/features/values/color";
import type { Value } from "@/features/values/model";
import { DATA_VERSION, migrateData, runDataMigrations } from "../migrations";

vi.mock("@/core/store/persist", () => ({
  savePut: vi.fn(),
  saveRemove: vi.fn(),
  saveBulkPut: vi.fn(async () => ({
    landedRows: 0,
    writtenChunks: 1,
    failedChunk: null,
    result: { inserted: 0, skipped: 0, writtenChunks: 1 },
  })),
  saveBulkRemove: vi.fn(async () => ({})),
}));

/** The rows each collection's bulk writes carried, by collection. */
function bulkWrites(): Record<string, string[]> {
  const written: Record<string, string[]> = {};
  for (const [col, rows] of vi.mocked(saveBulkPut).mock.calls)
    written[col] = [...(written[col] ?? []), ...(rows as { id: string }[]).map((row) => row.id)];
  return written;
}

function bulkRemovals(): Record<string, string[]> {
  const removed: Record<string, string[]> = {};
  for (const [col, ids] of vi.mocked(saveBulkRemove).mock.calls)
    removed[col] = [...(removed[col] ?? []), ...ids];
  return removed;
}

const legacyHabit = (over: Partial<Habit> = {}): Habit =>
  ({
    id: "h1",
    name: "Water plants",
    goalId: null,
    valueId: "v1",
    icon: "repeat",
    time: null,
    durationMin: 30,
    createdAt: "2026-06-01",
    archivedAt: null,
    schedule: { type: "monthly", daysOfMonth: [15], lastDay: false },
    // retired fields a stored record still carries:
    days: [1, 1, 1, 1, 1, 1, 1],
    recurrence: "Monthly on the 15th",
    ...over,
  }) as unknown as Habit;

const task = (over: Partial<Task>): Task =>
  ({
    id: "t",
    title: "Water plants",
    kind: "habit",
    habitId: "h1",
    goalId: null,
    valueId: "v1",
    date: "2999-01-02", // far future, a non-15th day → does not match the schedule
    time: null,
    durationMin: 30,
    status: "todo",
    detached: false,
    note: "",
    order: 0,
    ...over,
  }) as Task;

const value = (over: Partial<Value> = {}): Value =>
  ({ id: "v1", name: "Stability", icon: "shield", order: 0, archivedAt: null, ...over }) as Value;

function harness(authUid: string | null, habits: Habit[], tasks: Task[], values: Value[] = []) {
  let state = {
    authUid,
    habits,
    tasks,
    values,
  };
  const get = () => state;
  const set = (patch: Partial<typeof state>) => {
    state = { ...state, ...patch };
  };
  return { get, set, state: () => state };
}

describe("migrateData (pure)", () => {
  it("strips legacy fields and prunes only future-undone-non-detached mismatches", () => {
    const { habits, prunedTaskIds } = migrateData({
      values: [],
      habits: [legacyHabit()],
      tasks: [
        task({ id: "stale", status: "todo", detached: false, date: "2999-01-02" }),
        task({ id: "done", status: "done", detached: false, date: "2999-01-03" }),
        task({ id: "detached", status: "todo", detached: true, date: "2999-01-04" }),
        task({ id: "match", date: "2999-01-15" }), // 15th → matches, kept
      ],
    });
    expect("days" in habits[0]).toBe(false);
    expect("recurrence" in habits[0]).toBe(false);
    expect(habits[0].schedule).toEqual({ type: "monthly", daysOfMonth: [15], lastDay: false });
    expect(prunedTaskIds).toEqual(["stale"]);
  });

  it("backfills slotDate and completedAt (existing dones treated as on-time)", () => {
    const { tasks } = migrateData({
      values: [],
      habits: [legacyHabit()],
      tasks: [
        task({ id: "open", status: "todo", date: "2999-01-15" }),
        task({ id: "fin", status: "done", date: "2999-01-15" }),
      ],
    });
    const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
    expect(byId.open.slotDate).toBe("2999-01-15");
    expect(byId.open.completedAt).toBeNull();
    expect(byId.fin.slotDate).toBe("2999-01-15");
    expect(byId.fin.completedAt).toBe("2999-01-15"); // on-time backfill
  });

  it("dedupes duplicate habitId@slotDate, keeping the resolved instance", () => {
    const { prunedTaskIds } = migrateData({
      values: [],
      habits: [legacyHabit()],
      tasks: [
        task({ id: "dup-todo", status: "todo", date: "2999-01-15" }),
        task({ id: "dup-done", status: "done", date: "2999-01-15" }),
      ],
    });
    expect(prunedTaskIds).toEqual(["dup-todo"]);
  });

  it("moves values off retired hues and reports only the ones it touched", () => {
    const [retired, replacement] = Object.entries(RETIRED_HUE_REPLACEMENT)[0];
    const { values, rehuedValueIds } = migrateData({
      values: [
        value({ id: "keep", hue: "#3B82C4" }),
        value({ id: "retired", hue: retired }),
        value({ id: "unset", hue: undefined }),
      ],
      habits: [legacyHabit()],
      tasks: [],
    });
    expect(rehuedValueIds).toEqual(["retired"]);
    expect(values.map((v) => v.hue)).toEqual(["#3B82C4", replacement, undefined]);
  });
});

describe("runDataMigrations (gated + idempotent)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("persists normalized habits, prunes stale instances, then no-ops on re-run", () => {
    const h = harness(
      "u-mig-1",
      [legacyHabit()],
      [
        task({ id: "stale", date: "2999-01-02" }),
        task({ id: "keep-done", status: "done", date: "2999-01-15" }),
      ],
    );

    runDataMigrations(h.get, h.set);

    // persists the normalized habit + the surviving (backfilled) task, one bulk call each
    expect(bulkWrites()).toEqual({ habits: ["h1"], tasks: ["keep-done"] });
    expect(saveBulkPut).toHaveBeenCalledTimes(2);
    expect(bulkRemovals()).toEqual({ tasks: ["stale"] });
    expect(saveRemove).not.toHaveBeenCalled();
    expect(savePut).not.toHaveBeenCalled();
    expect(h.state().tasks.map((t) => t.id)).toEqual(["keep-done"]);
    expect(h.state().tasks[0].slotDate).toBe("2999-01-15"); // backfilled
    expect("days" in h.state().habits[0]).toBe(false);

    // Second run with the marker now at DATA_VERSION → fully idempotent.
    vi.clearAllMocks();
    runDataMigrations(h.get, h.set);
    expect(savePut).not.toHaveBeenCalled();
    expect(saveBulkPut).not.toHaveBeenCalled();
    expect(saveBulkRemove).not.toHaveBeenCalled();
    expect(DATA_VERSION).toBe(3);
  });

  it("persists only the values whose retired hue it rewrote", () => {
    const [retired, replacement] = Object.entries(RETIRED_HUE_REPLACEMENT)[0];
    const h = harness("u-mig-2", [], [], [value({ id: "a", hue: retired }), value({ id: "b" })]);

    runDataMigrations(h.get, h.set);

    expect(bulkWrites()).toEqual({ values: ["a"] });
    expect(h.state().values.map((v) => v.hue)).toEqual([replacement, undefined]);
  });

  it("writes only the rows the transform changed, one bulk call per collection", () => {
    const migratedHabit = normalizeHabit(legacyHabit({ id: "h-clean" }));
    const h = harness(
      "u-mig-diff",
      [legacyHabit(), migratedHabit],
      [
        task({ id: "needs-slot", date: "2999-01-15" }),
        task({ id: "clean", date: "2999-02-15", slotDate: "2999-02-15", completedAt: null }),
      ],
    );

    runDataMigrations(h.get, h.set);

    expect(bulkWrites()).toEqual({ habits: ["h1"], tasks: ["needs-slot"] });
    expect(saveBulkPut).toHaveBeenCalledTimes(2);
  });

  it("a fresh profile on an already-migrated account writes nothing", () => {
    // Signed in is cloud-only: a new browser has no marker, so the pass re-runs over cloud rows.
    const migrated = migrateData({
      habits: [legacyHabit()],
      tasks: [
        task({ id: "done", status: "done", date: "2999-01-15" }),
        task({ id: "todo", date: "2999-02-15" }),
        task({ id: "one-off", kind: "oneoff", habitId: null }),
      ],
      values: [value({ id: "a", hue: Object.entries(RETIRED_HUE_REPLACEMENT)[0][0] })],
    });
    // a stored null can come back as an absent key; the pass must read that as unchanged
    const tasks = migrated.tasks.map(({ slotDate, ...rest }) =>
      rest.id === "one-off" ? rest : { ...rest, slotDate },
    );
    const h = harness("u-mig-fresh-profile", migrated.habits, tasks, migrated.values);

    runDataMigrations(h.get, h.set);

    expect(saveBulkPut).not.toHaveBeenCalled();
    expect(saveBulkRemove).not.toHaveBeenCalled();
    expect(savePut).not.toHaveBeenCalled();
    expect(saveRemove).not.toHaveBeenCalled();
  });
});

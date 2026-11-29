import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { getOfferedGoals, getOfferedHabits } from "@/core/lib/live-entities";
import { useStore } from "@/core/store";
import { AddButton, DatePicker, Label, NONE, Select, TimeRange } from "@/core/ui";
import { buildTaskPatch, type CaptureDraft, getGoalsForValue } from "@/features/today/today-logic";
import { buildValueOptions } from "@/features/values/selectors";
import type { Task } from "../model";

const DEFAULT_DURATION_MIN = 30;

const buildEmptyDraft = (date: string): CaptureDraft => ({
  title: "",
  valueId: null,
  goalId: null,
  habitId: null,
  date,
  time: null,
  durationMin: DEFAULT_DURATION_MIN,
});

/**
 * Inline "Add a task" capture for the Today view.
 *
 * Collapsed: a subtle "Add a task" affordance. Expanded: a title input
 * (autofocus), plus value / goal / habit pickers that capture *what the task
 * is for*. Goal options are scoped to the chosen value; picking a habit
 * inherits its value + goal. The day defaults to `date` and can be changed or
 * cleared; a cleared day files the task under Unscheduled. Commits via `addTask`.
 */
export function AddTaskInline({ date, onAdded }: { date: string; onAdded?: (task: Task) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CaptureDraft>(() => buildEmptyDraft(date));
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  const addTask = useStore((s) => s.addTask);
  const values = useStore((s) => s.values);
  const goals = useStore((s) => s.goals);
  const habits = useStore((s) => s.habits);

  useEffect(() => {
    if (open) titleRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setDraft((d) => ({ ...d, date }));
  }, [date]);

  const valueGoals = getOfferedGoals(getGoalsForValue(goals, draft.valueId), values);
  const habitOptions = getOfferedHabits(habits, values);
  const canCommit = draft.title.trim().length > 0 && !busy;

  function reset() {
    setDraft(buildEmptyDraft(date));
    setBusy(false);
  }

  function close() {
    reset();
    setOpen(false);
  }

  function commit() {
    if (!canCommit) return;
    setBusy(true); // guard against double-submit
    onAdded?.(addTask(buildTaskPatch(draft)));
    reset();
    titleRef.current?.focus();
  }

  // Picking a habit inherits its value + goal, locks kind to habit, and needs a day.
  function chooseHabit(habitId: string | null) {
    if (habitId == null) {
      setDraft((d) => ({ ...d, habitId: null }));
      return;
    }
    const h = habits.find((x) => x.id === habitId);
    setDraft((d) => ({
      ...d,
      habitId,
      date: d.date ?? date,
      valueId: h?.valueId ?? d.valueId,
      goalId: h?.goalId ?? d.goalId,
    }));
  }

  // Changing the value clears an incompatible goal.
  function chooseValue(valueId: string | null) {
    setDraft((d) => {
      const goalStillValid =
        d.goalId != null && getGoalsForValue(goals, valueId).some((g) => g.id === d.goalId);
      return { ...d, valueId, goalId: goalStillValid ? d.goalId : null };
    });
  }

  if (!open) {
    return <AddButton label="Add task" onPress={() => setOpen(true)} />;
  }

  return (
    <form
      aria-label="Add a task"
      className="flex flex-col gap-4 rounded-[16px] border border-border bg-surface p-4"
      onSubmit={(e: React.FormEvent) => {
        e.preventDefault();
        commit();
      }}
      onKeyDown={(e: React.KeyboardEvent) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <input
        ref={titleRef}
        type="text"
        value={draft.title}
        onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
        maxLength={200}
        placeholder="What needs doing?"
        aria-label="Task title"
        className="h-11 w-full rounded-[12px] border border-border bg-surface px-3 text-lg text-foreground outline-none transition-colors placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus"
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Picker label="Value">
          <Select
            ariaLabel="Value"
            value={draft.valueId ?? NONE}
            onValueChange={(v) => chooseValue(v === NONE ? null : v)}
            placeholder="None"
            options={[{ value: NONE, label: "None" }, ...buildValueOptions(values)]}
          />
        </Picker>
        <Picker label="Goal">
          <Select
            ariaLabel="Goal"
            value={draft.goalId ?? NONE}
            onValueChange={(v) => setDraft((d) => ({ ...d, goalId: v === NONE ? null : v }))}
            placeholder="None"
            options={[
              { value: NONE, label: "None" },
              ...valueGoals.map((g) => ({ value: g.id, label: g.name })),
            ]}
          />
        </Picker>
        <Picker label="Habit">
          <Select
            ariaLabel="Habit"
            value={draft.habitId ?? NONE}
            onValueChange={(v) => chooseHabit(v === NONE ? null : v)}
            placeholder="None"
            options={[
              { value: NONE, label: "None" },
              ...habitOptions.map((h) => ({ value: h.id, label: h.name })),
            ]}
          />
        </Picker>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <DatePicker
          label="Date"
          value={draft.date}
          showClear={draft.habitId === null}
          onChange={(nextDate) =>
            setDraft((d) => ({ ...d, date: nextDate, time: nextDate === null ? null : d.time }))
          }
        />
        <TimeRange
          label="Time block"
          value={{ time: draft.date === null ? null : draft.time, durationMin: draft.durationMin }}
          onChange={({ time, durationMin }) =>
            setDraft((d) => ({ ...d, time: d.date === null ? null : time, durationMin }))
          }
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onPress={close}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" isDisabled={!canCommit}>
          Add task
        </Button>
      </div>
    </form>
  );
}

function Picker({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

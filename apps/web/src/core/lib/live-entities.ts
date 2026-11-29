import type { Goal } from "@/features/goals/model";
import type { Habit } from "@/features/habits/model";
import type { Value } from "@/features/values/model";
import { findById } from "./id-index";

type ArchivableValue = Pick<Value, "id" | "archivedAt">;
type ArchivableGoal = Pick<Goal, "id" | "valueId" | "status">;
type ArchivableHabit = Pick<Habit, "id" | "valueId" | "archivedAt">;

export const isValueArchived = (value: Pick<Value, "archivedAt">): boolean =>
  (value.archivedAt ?? null) !== null;

/** A goal has no archive stamp: abandoning it is what puts it away. */
export const isGoalArchived = (goal: Pick<Goal, "status">): boolean => goal.status === "abandoned";

export const isHabitArchived = (habit: Pick<Habit, "archivedAt">): boolean =>
  (habit.archivedAt ?? null) !== null;

const hasArchivedValue = (values: readonly ArchivableValue[], valueId: string): boolean => {
  const value = findById(values, valueId);
  return value !== undefined && isValueArchived(value);
};

/** Live = neither archived itself nor under an archived value. */
export const isGoalLive = (goal: ArchivableGoal, values: readonly ArchivableValue[]): boolean =>
  !isGoalArchived(goal) && !hasArchivedValue(values, goal.valueId);

/** A paused habit is still live, and so is one whose goal was abandoned: it keeps generating. */
export const isHabitLive = (habit: ArchivableHabit, values: readonly ArchivableValue[]): boolean =>
  !isHabitArchived(habit) && !hasArchivedValue(values, habit.valueId);

export const getLiveGoals = <G extends ArchivableGoal>(
  goals: readonly G[],
  values: readonly ArchivableValue[],
): G[] => goals.filter((goal) => isGoalLive(goal, values));

export const getLiveHabits = <H extends ArchivableHabit>(
  habits: readonly H[],
  values: readonly ArchivableValue[],
): H[] => habits.filter((habit) => isHabitLive(habit, values));

export function findLiveValue<V extends ArchivableValue>(
  values: readonly V[],
  valueId: string | null | undefined,
): V | undefined {
  const value = findById(values, valueId);
  return value && !isValueArchived(value) ? value : undefined;
}

export function findLiveGoal<G extends ArchivableGoal>(
  goals: readonly G[],
  values: readonly ArchivableValue[],
  goalId: string | null | undefined,
): G | undefined {
  const goal = findById(goals, goalId);
  return goal && isGoalLive(goal, values) ? goal : undefined;
}

const keepSelected = <T extends { id: string }>(
  live: T[],
  rows: readonly T[],
  selectedId: string | null | undefined,
): T[] => {
  const selected = findById(rows, selectedId);
  return selected && !live.includes(selected) ? [...live, selected] : live;
};

/** What a picker offers: the live rows, plus an archived one only while it is the selection. */
export const getOfferedGoals = <G extends ArchivableGoal>(
  goals: readonly G[],
  values: readonly ArchivableValue[],
  selectedId?: string | null,
): G[] => keepSelected(getLiveGoals(goals, values), goals, selectedId);

export const getOfferedHabits = <H extends ArchivableHabit>(
  habits: readonly H[],
  values: readonly ArchivableValue[],
  selectedId?: string | null,
): H[] => keepSelected(getLiveHabits(habits, values), habits, selectedId);

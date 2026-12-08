import type { Goal, GoalStatus } from "../entities/goal";
import { todayISO } from "./date";

export function deriveProgress(
  subgoals: Pick<Goal["subgoals"][number], "done">[],
  fallback: number,
): number {
  if (!subgoals.length) return fallback;
  return subgoals.filter((s) => s.done).length / subgoals.length;
}

export function planGoalDetach<
  H extends { goalId: string | null },
  T extends { goalId: string | null },
>(goalId: string, habits: H[], tasks: T[]) {
  const detach = <R extends { goalId: string | null }>(rows: R[]) =>
    rows.filter((row) => row.goalId === goalId).map((row) => ({ ...row, goalId: null }));
  return { habits: detach(habits), tasks: detach(tasks) };
}

export type GoalPhase = "upcoming" | "current" | "ended";

/** Where the goal sits relative to today: not yet started, in window, or past. */
export function getGoalPhase(
  goal: Pick<Goal, "start" | "end">,
  today: string = todayISO(),
): GoalPhase {
  if (today < goal.start) return "upcoming";
  if (today > goal.end) return "ended";
  return "current";
}

/** Active/paused are impossible while a goal's period is upcoming → fall back to backlog. */
export function coerceStatus(status: GoalStatus, phase: GoalPhase): GoalStatus {
  if (phase === "upcoming" && (status === "active" || status === "paused")) return "backlog";
  return status;
}

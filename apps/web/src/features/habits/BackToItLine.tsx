import { useTodayISO } from "@/core/lib/clock";
import { useStore } from "@/core/store";
import type { Task } from "@/features/tasks/model";
import { shouldNudgeBackToIt } from "./back-to-it";

export const BACK_TO_IT_TEXT = "Back to it today. Even a small version counts.";

/** Whether a habit task should carry the "back to it" nudge today. */
export function useBackToItNudge(task: Task): boolean {
  const habit = useStore((s) =>
    task.habitId == null ? undefined : s.habits.find((h) => h.id === task.habitId),
  );
  const tasks = useStore((s) => s.tasks);
  const today = useTodayISO();
  return task.habitId != null && shouldNudgeBackToIt(task, habit, tasks, today);
}

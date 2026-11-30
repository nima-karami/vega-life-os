import { unscheduleTask as buildUnscheduledTask, isResolved } from "@vega/shared";
import { useCallback, useEffect, useState } from "react";
import { pulseHaptic } from "@/core/lib/haptics";
import { useStore } from "@/core/store";
import { getTaskLineage } from "@/features/tasks/lineage";
import type { Task } from "@/features/tasks/model";
import type { Value } from "@/features/values/model";
import { buildVoteMessage } from "@/features/values/vote-message";
import {
  describeMove,
  describeTaskCompletion,
  getTaskDensity,
  quoteTitle,
  reorderTasksInDay,
  toggleDone,
} from "./today-logic";
import { type DoneSettle, useDoneSettle } from "./useDoneSettle";

const UNDO_WINDOW_MS = 6000;

/** The last undoable write: what the bar says, and how to take it back. */
interface PendingUndo {
  message: string;
  restore: () => void;
}

type Schedule = Pick<Task, "date" | "time" | "status">;

const getSchedule = ({ date, time, status }: Task): Schedule => ({ date, time, status });

/** The tasks an undo may still restore: those still exactly as the write left them. */
function findUntouched(before: Task[], getWritten: (task: Task) => Partial<Schedule>): Task[] {
  const live = new Map(useStore.getState().tasks.map((task) => [task.id, task]));
  return before.filter((task) => {
    const current = live.get(task.id);
    const written = getWritten(task);
    if (!current) return false;
    return (
      (written.date === undefined || current.date === written.date) &&
      (written.time === undefined || current.time === written.time) &&
      (written.status === undefined || current.status === written.status)
    );
  });
}

function resolveValue(task: Task): Value | undefined {
  const { values, goals, habits } = useStore.getState();
  return getTaskLineage(task, { values, goals, habits }).value;
}

/** Holds a fresh complete for its done moment and returns the vote it showed, if any. */
function holdCompletion(settle: DoneSettle, task: Task) {
  const value = resolveValue(task);
  const vote = settle.complete(task.id, value?.id ?? null, getTaskDensity(task));
  return value && vote ? buildVoteMessage(value, vote.isRepeat) : null;
}

/** The Today page's task writes, with the screen-reader announcement and undo they drive. */
export function useTodayTaskActions(tasks: Task[], viewDate: string, today: string) {
  const setStatus = useStore((s) => s.setStatus);
  const updateTasks = useStore((s) => s.updateTasks);
  const removeTask = useStore((s) => s.removeTask);
  const addTask = useStore((s) => s.addTask);
  const unscheduleTask = useStore((s) => s.unscheduleTask);
  const pushToast = useStore((s) => s.pushToast);
  const dismissToast = useStore((s) => s.dismissToast);
  const toast = useStore((s) => s.toast);
  const settle = useDoneSettle(viewDate);

  const [editing, setEditing] = useState<Task | null>(null);
  const [announce, setAnnouncement] = useState({ text: "", key: 0 });
  // a fresh node per announcement, so a repeat of the same text is still read
  const setAnnounce = useCallback(
    (text: string) => setAnnouncement((prev) => ({ text, key: prev.key + 1 })),
    [],
  );
  const [pendingUndo, setPendingUndo] = useState<PendingUndo | null>(null);

  // one message at a time: a newer toast takes the undo bar's place
  useEffect(() => {
    if (toast) setPendingUndo(null);
  }, [toast]);

  useEffect(() => {
    if (!pendingUndo) return;
    const timerId = setTimeout(() => setPendingUndo(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timerId);
  }, [pendingUndo]);

  function handleToggleDone(task: Task) {
    const next = toggleDone(task);
    setStatus(task.id, next);
    if (next !== "done") settle.undo(task.id);
    else pulseHaptic();
    // a skipped row is already in Done, so it completes in place with no hold and no vote
    const isHeld = next === "done" && !isResolved(task);
    const vote = isHeld ? holdCompletion(settle, task) : null;
    setAnnounce(describeTaskCompletion(task.title, next, vote));
  }

  function handleSkip(task: Task) {
    settle.cancel(task.id);
    setStatus(task.id, "skip");
    setAnnounce("Skipped");
  }

  function handleUnskip(task: Task) {
    setStatus(task.id, "todo");
    setAnnounce("Marked not done");
  }

  function handleReorderTasks(activeId: string, overId: string) {
    const updates = reorderTasksInDay(tasks, viewDate, activeId, overId);
    if (updates.length === 0) return;
    updateTasks(updates.map((u) => ({ id: u.id, patch: { order: u.order } })));
    setAnnounce("Tasks reordered");
  }

  function handleDelete(task: Task) {
    settle.cancel(task.id);
    removeTask(task.id);
    if (editing?.id === task.id) setEditing(null);
    offerUndo(`Deleted ${quoteTitle(task.title)}`, () => addTask({ ...task }));
  }

  function offerUndo(message: string, restore: () => void) {
    dismissToast();
    setAnnounce(message);
    setPendingUndo({ message, restore });
  }

  function undoLast() {
    if (!pendingUndo) return;
    pendingUndo.restore();
    setPendingUndo(null);
    pushToast("Undone");
  }

  function restoreSchedules(before: Task[], getWritten: (task: Task) => Partial<Schedule>) {
    const untouched = findUntouched(before, getWritten);
    updateTasks(untouched.map((task) => ({ id: task.id, patch: getSchedule(task) })));
  }

  /** Puts tasks on a day, keeping any time; an unscheduled one becomes committed. */
  function handleMoveTasks(picked: Task[], date: string) {
    const moved = picked.filter((task) => task.date !== date);
    if (moved.length === 0) return;
    moved.forEach((task) => {
      settle.cancel(task.id);
    });
    const getWritten = (task: Task) => ({
      date,
      time: task.time,
      status: task.status === "open" ? ("todo" as const) : task.status,
    });
    updateTasks(moved.map((task) => ({ id: task.id, patch: getWritten(task) })));
    if (moved.some((task) => task.id === editing?.id)) setEditing(null);
    offerUndo(describeMove(moved, date, today), () => restoreSchedules(moved, getWritten));
  }

  function handleUnschedule(task: Task) {
    settle.cancel(task.id);
    unscheduleTask(task.id);
    offerUndo(`Unscheduled ${quoteTitle(task.title)}`, () =>
      restoreSchedules([task], (prior) => getSchedule(buildUnscheduledTask(prior))),
    );
  }

  function handleLetGo(task: Task) {
    setStatus(task.id, "skip");
    offerUndo(`Skipped ${quoteTitle(task.title)}`, () => {
      if (findUntouched([task], () => ({ status: "skip" })).length) {
        setStatus(task.id, task.status);
      }
    });
  }

  return {
    editing,
    setEditing,
    announce,
    setAnnounce,
    pendingUndo,
    undoLast,
    settlingIds: settle.settlingIds,
    getMotion: settle.getMotion,
    handleToggleDone,
    handleSkip,
    handleUnskip,
    handleReorderTasks,
    handleDelete,
    handleMoveTasks,
    handleUnschedule,
    handleLetGo,
  };
}

import type { MenuItem } from "@/core/ui";
import type { Task, TaskStatus } from "./model";

export type CardAnim = "complete" | "undo";
type CardTravel = "leave" | "arrive";
/** `compact` is the slim Anytime row: same takeover, shorter travel and hold. */
export type CardDensity = "card" | "compact";

export interface TaskCardMotion {
  anim: CardAnim | null;
  isVoting: boolean;
  /** another row of the same value was mid-vote: "Another vote for …", no identity line */
  isRepeatVote: boolean;
  travel: CardTravel | null;
}

type CardStateAttributes = Record<`data-${string}`, string | undefined>;

function resolveCardAnim(status: TaskStatus, anim: CardAnim | null | undefined) {
  const isDone = status === "done";
  if (anim === "complete" && isDone) return anim;
  if (anim === "undo" && !isDone) return anim;
  return undefined;
}

/** The card's motion is pure CSS keyed off these attributes. */
export function buildCardStateAttributes(
  status: TaskStatus,
  motion: TaskCardMotion | undefined,
  isValued: boolean,
): CardStateAttributes {
  const isVoting = isValued && status === "done" && motion?.isVoting === true;
  return {
    "data-status": status,
    "data-anim": resolveCardAnim(status, motion?.anim),
    "data-valued": isValued ? "" : undefined,
    "data-vote": isVoting ? "" : undefined,
  };
}

export function getCheckLabel(task: Task): string {
  return task.status === "done" ? `Mark ${task.title} not done` : `Mark ${task.title} done`;
}

interface TaskMenuActions {
  onOpen: (task: Task) => void;
  onSkip: (task: Task) => void;
  onUnskip: (task: Task) => void;
  onDelete: (task: Task) => void;
  /** absent where the task cannot go to another day */
  onMove?: (task: Task) => void;
  onUnschedule?: (task: Task) => void;
}

function buildScheduleMenuItems(task: Task, actions: TaskMenuActions): MenuItem[] {
  if (task.status !== "todo") return [];
  const { onMove, onUnschedule } = actions;
  const items: MenuItem[] = [];
  if (onMove) items.push({ label: "Move to…", icon: "calendar", onSelect: () => onMove(task) });
  if (onUnschedule && task.habitId === null && task.date !== null)
    items.push({ label: "Unschedule", icon: "calendar-off", onSelect: () => onUnschedule(task) });
  return items;
}

export function buildTaskMenuItems(task: Task, actions: TaskMenuActions): MenuItem[] {
  return [
    task.status === "skip"
      ? { label: "Unskip", icon: "check", onSelect: () => actions.onUnskip(task) }
      : { label: "Skip", icon: "skip", onSelect: () => actions.onSkip(task) },
    ...buildScheduleMenuItems(task, actions),
    { label: "Edit", icon: "edit", onSelect: () => actions.onOpen(task) },
    { label: "Delete", icon: "trash", danger: true, onSelect: () => actions.onDelete(task) },
  ];
}

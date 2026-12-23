/**
 * Pure, store-free logic for the Today view.
 * Kept separate from the React components so it can be unit-tested in the
 * node vitest environment (no DOM). Components import these helpers.
 */
import type { CalendarEvent } from "@vega/shared";
import {
  carryHabitOrderForward,
  computeDayCounts,
  daysBetween,
  getAllDayLivedForDay,
  getTimedLivedForDay,
  getZonedWallClock,
  isAnytimeHabit,
  isReflected,
  isValidISODate,
  minutesOf,
  partitionToday,
  reorderByIds,
  shiftISO,
  type TodayGroups,
  todayISO,
} from "@vega/shared";
import { format, parseISO } from "date-fns";
import type { Goal } from "@/features/goals/model";
import type { DayEntry } from "@/features/journal";
import type { Task, TaskStatus } from "@/features/tasks/model";
import type { CardDensity } from "@/features/tasks/task-card";
import type { VoteMessage } from "@/features/values/vote-message";

/** Nothing left to do, and something was on the list: the day is settled. */
export function isDayCleared(groups: TodayGroups): boolean {
  const left = groups.remaining.length + groups.anytime.length;
  return left === 0 && groups.done.length + groups.anytimeDone.length > 0;
}

export function getTaskDensity(task: Task): CardDensity {
  return isAnytimeHabit(task) ? "compact" : "card";
}

/** Local draft state for the inline "Add a task" capture flow. */
export interface CaptureDraft {
  title: string;
  valueId: string | null;
  goalId: string | null;
  habitId: string | null;
  /** null files the task under Unscheduled */
  date: string | null;
  time: string | null;
  durationMin: number;
}

/**
 * Build the `addTask` payload from a capture draft.
 * - title trimmed
 * - a dated task is committed ("todo"); an undated one is "open" and carries no time
 * - kind "habit" when a habit was chosen, else "oneoff"
 * Value is NOT enforced — a title-only errand is allowed (DECISIONS §13-A).
 */
export function buildTaskPatch(draft: CaptureDraft): Partial<Task> {
  return {
    title: draft.title.trim(),
    valueId: draft.valueId,
    goalId: draft.goalId,
    habitId: draft.habitId,
    kind: draft.habitId ? "habit" : "oneoff",
    date: draft.date,
    time: draft.date === null ? null : draft.time,
    durationMin: draft.durationMin,
    status: draft.date === null ? "open" : "todo",
  };
}

const formatDayLabel = (isoDate: string) => format(parseISO(isoDate), "EEE · MMM d");

const TITLE_LIMIT = 32;

/** A task title as a message names it: in quotes, cut short when long. */
export function quoteTitle(title: string): string {
  const shown = title.length > TITLE_LIMIT ? `${title.slice(0, TITLE_LIMIT).trimEnd()}…` : title;
  return `“${shown}”`;
}

/** Where a task just went, as a message names it. */
export function describeDestination(date: string | null, today: string): string {
  if (date === null) return "Unscheduled";
  if (date === today) return "today";
  if (date === shiftISO(today, 1)) return "tomorrow";
  return format(parseISO(date), "EEE, MMM d");
}

/** The message for tasks put on a day; one that had no day was scheduled, not moved. */
export function describeMove(moved: Task[], date: string, today: string): string {
  const destination = describeDestination(date, today);
  const [only] = moved;
  if (moved.length !== 1 || !only) return `Moved ${moved.length} tasks to ${destination}`;
  return only.date == null
    ? `Scheduled ${quoteTitle(only.title)} for ${destination}`
    : `Moved ${quoteTitle(only.title)} to ${destination}`;
}

/** The day a task was first meant for; a habit task names its own turn, not a later move. */
export function describeOriginalDay(task: Task): string {
  const originalDay = task.slotDate ?? task.date;
  if (originalDay == null) return "";
  const label = formatDayLabel(originalDay);
  return task.habitId === null ? label : `Habit · was due ${label}`;
}

/** Goals selectable for a chosen value — only goals that serve that value. */
export function getGoalsForValue(goals: Goal[], valueId: string | null): Goal[] {
  if (valueId == null) return [];
  return goals.filter((g) => g.valueId === valueId);
}

/**
 * The status a binary done-toggle should move a task to.
 * Anything not already done → "done"; a done task → "todo".
 * (Skip is a separate secondary action; resolving a skipped task via the
 * primary control completes it.)
 */
export function toggleDone(task: Task): TaskStatus {
  return task.status === "done" ? "todo" : "done";
}

export function describeTaskCompletion(
  title: string,
  next: TaskStatus,
  vote: VoteMessage | null,
): string {
  if (next !== "done") return `${title}, not done`;
  return vote ? vote.announcement : "Done.";
}

export function describeEmptyDay(isToday: boolean): string {
  return isToday
    ? "Nothing scheduled yet. Add a task above, or press ⌘K to ask VEGA."
    : "Nothing scheduled for this day. Add a task above, or press ⌘K.";
}

/** The store's current copy of an item being edited, or null once it is gone. */
export function findLiveCopy<T extends { id: string }>(
  items: T[],
  id: string | undefined,
): T | null {
  if (id === undefined) return null;
  return items.find((item) => item.id === id) ?? null;
}

export interface OrderUpdate {
  id: string;
  order: number;
}

/** The habits of an Anytime group, in the sequence a reorder leaves them. */
function sequenceHabits(anytime: Task[], updates: OrderUpdate[]): string[] {
  const nextOrder = new Map(updates.map((u) => [u.id, u.order]));
  return anytime
    .map((t) => ({ habitId: t.habitId, order: nextOrder.get(t.id) ?? t.order }))
    .sort((a, b) => a.order - b.order)
    .flatMap((t) => (t.habitId === null ? [] : [t.habitId]));
}

/**
 * Drag-and-drop reorder within the day's to-do group that holds `activeId` (the cards,
 * or the Anytime rows): move it onto `overId`'s slot, renumbering the group to its new
 * visual sequence. Returns the minimal {id, order} updates to apply, or an empty array
 * for a no-op — including a drop across the two groups.
 *
 * An Anytime reorder carries forward to the same habits' instances on later days; earlier
 * days and resolved tasks on this day are never touched.
 */
export function reorderTasksInDay(
  tasks: Task[],
  date: string,
  activeId: string,
  overId: string,
): OrderUpdate[] {
  const { remaining, anytime } = partitionToday(tasks, date);
  if (!anytime.some((t) => t.id === activeId)) return reorderByIds(remaining, activeId, overId);
  const dayUpdates = reorderByIds(anytime, activeId, overId);
  if (dayUpdates.length === 0) return [];
  return [
    ...dayUpdates,
    ...carryHabitOrderForward(tasks, date, sequenceHabits(anytime, dayUpdates)),
  ];
}

/**
 * Split the Remaining group into timed (scheduled, `time !== null`) and untimed
 * rows, preserving the incoming time→order sequence. `byTime` already sorts all
 * timed tasks before all untimed ones, so timed is a clean prefix and untimed a
 * clean suffix — concatenating them back reproduces the original order. Only
 * untimed rows are draggable; timed rows are fixed by the time sort.
 */
export function splitRemaining(remaining: Task[]): { timed: Task[]; untimed: Task[] } {
  const timed: Task[] = [];
  const untimed: Task[] = [];
  for (const t of remaining) (t.time !== null ? timed : untimed).push(t);
  return { timed, untimed };
}

/** A clock-ordered row on Today: something you decided, or something that arrived. */
type DayRow =
  | { kind: "task"; id: string; task: Task }
  | { kind: "event"; id: string; event: CalendarEvent };

const rowTime = (row: DayRow) => (row.kind === "task" ? row.task.time : row.event.time) ?? "";
const kindRank = (row: DayRow) => (row.kind === "task" ? 0 : 1);

/**
 * Timed tasks and timed lived events in one sequence. A tie puts the task first —
 * what you decided reads before what landed on you.
 */
function mergeTimedRows(timed: Task[], events: CalendarEvent[]): DayRow[] {
  const rows: DayRow[] = [
    ...timed.map((task): DayRow => ({ kind: "task", id: task.id, task })),
    ...events.map((event): DayRow => ({ kind: "event", id: event.id, event })),
  ];
  return rows.sort(
    (a, b) =>
      rowTime(a).localeCompare(rowTime(b)) || kindRank(a) - kindRank(b) || a.id.localeCompare(b.id),
  );
}

export interface DayLayout {
  /** all-day and multi-day events — they frame the day the rest of it happens inside */
  allDay: CalendarEvent[];
  /** timed tasks and timed events interleaved by the clock */
  timedRows: DayRow[];
  /** untimed tasks, the only rows whose position you own */
  untimed: Task[];
}

/**
 * The Remaining section's three zones. Events never reach `untimed`: their place is
 * the clock, not your `order`, so the drag list stays purely yours.
 */
export function layoutDay(remaining: Task[], events: CalendarEvent[], date: string): DayLayout {
  const { timed, untimed } = splitRemaining(remaining);
  return {
    allDay: getAllDayLivedForDay(events, date),
    timedRows: mergeTimedRows(timed, getTimedLivedForDay(events, date)),
    untimed,
  };
}

/**
 * The one-line read under the date. Tasks are the only thing that completes, so a
 * day of pure meetings counts them rather than claiming nothing is scheduled.
 */
export function describeDay(total: number, eventCount: number): string {
  if (total > 0) return `${total} planned`;
  if (eventCount > 0) return `${eventCount} event${eventCount === 1 ? "" : "s"}, no tasks`;
  return "Nothing scheduled";
}

const NOON_HOUR = 12;
const EVENING_HOUR = 17;

export function getReminderSlot(now: Date): "morning" | "evening" | null {
  if (now.getHours() < NOON_HOUR) return "morning";
  return now.getHours() >= EVENING_HOUR ? "evening" : null;
}

/** Reflection is invited from the evening on, or sooner once the day's list is settled. */
export function shouldShowEveningCard(
  tasks: Task[],
  entry: DayEntry | undefined,
  date: string,
  now: Date,
): boolean {
  if (date !== todayISO(now) || isReflected(entry)) return false;
  if (now.getHours() >= EVENING_HOUR) return true;
  const counts = computeDayCounts(tasks, date);
  return counts.total > 0 && counts.todo === 0;
}

/** Whether an event is over. An all-day event has no end until the day itself does. */
export function hasEventEnded(event: CalendarEvent, nowMs: number, zone: string): boolean {
  if (event.date == null || event.time == null) return false;
  const { date, minutes } = getZonedWallClock(nowMs, zone);
  // Counted in wall-clock minutes from the event's own day, so a block that runs past
  // midnight is still running — and instant → wall clock never meets a DST gap.
  const elapsed = daysBetween(date, event.date) * 1440 + minutes;
  return elapsed >= minutesOf(event.time) + event.durationMin;
}

/** The day in view from the `?date=` param; absent or invalid means today. */
export function resolveViewDate(dateParam: string | null, today: string): string {
  return isValidISODate(dateParam) ? dateParam : today;
}

import {
  computeDayCounts,
  getGeneratingHabits,
  getZonedWallClock,
  partitionToday,
  todayISO,
} from "@vega/shared";
import { startOfHour } from "date-fns";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useNowMs } from "@/core/lib/clock";
import { useStore } from "@/core/store";
import { UndoBar } from "@/core/ui";
import { UnscheduledRail } from "@/features/calendar/components/UnscheduledRail";
import { EventEditor } from "@/features/calendar/EventEditor";
import { getUnscheduledTasks } from "@/features/calendar/grid-data";
import type { CalendarEvent } from "@/features/calendar-sync";
import { useDisplayZone } from "@/features/calendar-sync/useDisplayZone";
import {
  BackfillNudge,
  filterUnacknowledgedDays,
  getMissedGratitudeDays,
} from "@/features/journal";
import { AddTaskInline } from "@/features/tasks/components/AddTaskInline";
import { TaskDrawer } from "@/features/tasks/components/TaskDrawer";
import type { Task } from "@/features/tasks/model";
import { AlgorithmReminders } from "./components/AlgorithmReminders";
import { AllDoneMarker } from "./components/AllDoneMarker";
import { DoneTasks } from "./components/DoneTasks";
import { EarlierDays } from "./components/EarlierDays";
import { EveningCard } from "./components/EveningCard";
import { FreshStartCard } from "./components/FreshStartCard";
import { JournalEntryButton } from "./components/JournalEntryButton";
import { LazyReflectionDialog } from "./components/LazyReflectionDialog";
import { MoveTaskModal } from "./components/MoveTaskModal";
import { RemainingTasks } from "./components/RemainingTasks";
import { TodayHeader } from "./components/TodayHeader";
import { getForwardMoveWindow, hasOtherDay, isInWindow, listEarlierTasks } from "./earlier-days";
import {
  describeDestination,
  describeEmptyDay,
  findLiveCopy,
  isDayCleared,
  quoteTitle,
  shouldShowEveningCard,
} from "./today-logic";
import { useDayLayout } from "./useDayLayout";
import { useFreshStart } from "./useFreshStart";
import { useTodayTaskActions } from "./useTodayTaskActions";
import { useViewDate } from "./useViewDate";

/**
 * Today — the calm focus surface.
 *
 * A quiet, centered column: a date + progress header, an inline capture, then
 * today's tasks grouped Remaining / Done with lineage-aware cards. Completion,
 * skip, reorder, edit and delete all write through the store and persist.
 */
export function TodayPage() {
  const today = todayISO();
  const { viewDate, setViewDate, stepViewDate } = useViewDate(today);
  const isToday = viewDate === today;
  // The calendar layer is expressed in the account zone, so whether an event has
  // passed must be judged there — the rest of this page stays browser-zone.
  const displayZone = useDisplayZone();
  const isDisplayToday = viewDate === getZonedWallClock(Date.now(), displayZone).date;

  const navigate = useNavigate();

  const tasks = useStore((s) => s.tasks);
  const {
    editing,
    setEditing,
    announce,
    setAnnounce,
    pendingUndo,
    undoLast,
    handleToggleDone,
    handleSkip,
    handleUnskip,
    handleReorderTasks,
    handleDelete,
    handleMoveTasks,
    handleUnschedule,
    handleLetGo,
    settlingIds,
    getMotion,
  } = useTodayTaskActions(tasks, viewDate, today);

  const habits = useStore((s) => s.habits);
  const pushToast = useStore((s) => s.pushToast);
  const values = useStore((s) => s.values);
  const earlierTasks = useMemo(
    () => (isToday ? listEarlierTasks(tasks, getGeneratingHabits(habits, values), today) : []),
    [isToday, tasks, habits, values, today],
  );
  const unscheduledTasks = useMemo(
    () => (isToday ? getUnscheduledTasks(tasks) : []),
    [isToday, tasks],
  );
  const [isUnscheduledOpen, setIsUnscheduledOpen] = useState(false);
  const [moving, setMoving] = useState<Task | null>(null);
  const getMoveWindow = (task: Task) => getForwardMoveWindow(task, habits, tasks, today);
  const canMove = (task: Task) => hasOtherDay(getMoveWindow(task), task.date);
  const fitsToday = (task: Task) => isInWindow(getMoveWindow(task), today);

  function handleScheduleToday(task: Task) {
    if (fitsToday(task)) handleMoveTasks([task], today);
    else pushToast(`${quoteTitle(task.title)} is already on today`);
  }

  function handleAdded(task: Task) {
    setAnnounce(`Added ${task.title}`);
    if (task.date === viewDate) return;
    const destination = task.date;
    pushToast(
      `Added ${quoteTitle(task.title)} to ${describeDestination(destination, today)}`,
      destination === null
        ? undefined
        : {
            label: "View",
            onClick: () => setViewDate(destination),
          },
    );
  }

  const journal = useStore((s) => s.journal);
  const nudgeAckedThrough = useStore((s) => s.gratitudeNudgeAckedThrough);
  const acknowledgeGratitudeNudge = useStore((s) => s.acknowledgeGratitudeNudge);
  const eveningDismissedFor = useStore((s) => s.eveningDismissedFor);
  const dismissEvening = useStore((s) => s.dismissEvening);
  const nowMs = useNowMs();

  const todayEntry = journal.find((e) => e.date === today);
  const viewEntry = journal.find((e) => e.date === viewDate);

  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [isReflecting, setIsReflecting] = useState(false);

  const missedDays = useMemo(
    () => filterUnacknowledgedDays(getMissedGratitudeDays(journal, today), nudgeAckedThrough),
    [journal, today, nudgeAckedThrough],
  );

  const { isFreshStartVisible, dismissForWeek } = useFreshStart(today, viewDate);
  // The card only turns on the date and the hour, so the per-minute tick reuses the verdict.
  const currentHourMs = startOfHour(nowMs).getTime();
  const isEveningCardDue = useMemo(
    () => shouldShowEveningCard(tasks, todayEntry, viewDate, new Date(currentHourMs)),
    [tasks, todayEntry, viewDate, currentHourMs],
  );
  const showEvening = eveningDismissedFor !== today && isEveningCardDue;

  const groups = useMemo(
    () => partitionToday(tasks, viewDate, settlingIds),
    [tasks, viewDate, settlingIds],
  );
  const { remaining, done, anytime, anytimeDone } = groups;

  const { layout, eventCount } = useDayLayout(remaining, viewDate);

  // Events never count: attendance is not completion.
  const counts = useMemo(() => computeDayCounts(tasks, viewDate), [tasks, viewDate]);

  const isEmpty = counts.total === 0 && eventCount === 0;
  const allDone = isDayCleared(groups);

  // Keep the open editors in sync with the store (handles remote edits / deletes).
  const calendarEvents = useStore((s) => s.calendarEvents);
  const editingTask = findLiveCopy(tasks, editing?.id);
  const movingTask = findLiveCopy(tasks, moving?.id);
  const liveEvent = findLiveCopy(calendarEvents, editingEvent?.id);

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-6 sm:py-10">
      {isToday && (
        <BackfillNudge
          missedDays={missedDays}
          onAdd={(d) => navigate(`/journal/${d}`)}
          onReviewAll={() => navigate("/entries")}
          onDismiss={() => acknowledgeGratitudeNudge(missedDays[0])}
        />
      )}
      <TodayHeader
        viewDate={viewDate}
        today={today}
        taskCount={counts.total}
        eventCount={eventCount}
        onViewDateChange={setViewDate}
        onStepViewDate={stepViewDate}
        action={
          <JournalEntryButton
            entry={viewEntry}
            isCarryTarget={isToday}
            onPress={() => navigate(`/journal/${viewDate}`)}
          />
        }
      />

      <div aria-live="polite" className="sr-only">
        <span key={announce.key}>{announce.text}</span>
      </div>

      {isToday && <AlgorithmReminders today={today} hourMs={currentHourMs} />}

      {isFreshStartVisible && (
        <div className="mt-6">
          <FreshStartCard onDismiss={dismissForWeek} />
        </div>
      )}

      <div className="mt-8 flex flex-col gap-8">
        <section aria-label="Remaining" className="flex flex-col gap-3">
          <EarlierDays
            tasks={earlierTasks}
            today={today}
            getMoveWindow={getMoveWindow}
            onMove={(task, date) => handleMoveTasks([task], date)}
            onMoveAll={() => handleMoveTasks(earlierTasks.filter(fitsToday), today)}
            onLetGo={handleLetGo}
          />
          {allDone ? (
            <AllDoneMarker isToday={isToday} />
          ) : (
            !isEmpty && <h2 className="text-sm font-medium text-foreground">Remaining</h2>
          )}
          <AddTaskInline date={viewDate} onAdded={handleAdded} />
          {isEmpty ? (
            <p className="text-sm text-muted">{describeEmptyDay(isToday)}</p>
          ) : (
            <RemainingTasks
              layout={layout}
              anytime={anytime}
              hasAnytimeHabits={anytime.length + anytimeDone.length > 0}
              isToday={isDisplayToday}
              zone={displayZone}
              onOpen={setEditing}
              onOpenEvent={setEditingEvent}
              onToggleDone={handleToggleDone}
              onSkip={handleSkip}
              onUnskip={handleUnskip}
              onDelete={handleDelete}
              onMove={setMoving}
              canMove={canMove}
              onUnschedule={handleUnschedule}
              onReorder={handleReorderTasks}
              getMotion={getMotion}
            />
          )}
          {unscheduledTasks.length > 0 && (
            <UnscheduledRail
              isOpen={isUnscheduledOpen}
              backlog={unscheduledTasks}
              onToggle={() => setIsUnscheduledOpen((wasOpen) => !wasOpen)}
              onOpenTask={setEditing}
              onScheduleTask={handleScheduleToday}
            />
          )}
        </section>

        {done.length + anytimeDone.length > 0 && (
          <DoneTasks
            tasks={done}
            anytime={anytimeDone}
            getMotion={getMotion}
            onOpen={setEditing}
            onToggleDone={handleToggleDone}
            onSkip={handleSkip}
            onUnskip={handleUnskip}
            onDelete={handleDelete}
          />
        )}
      </div>

      {showEvening && (
        <div className="mt-8">
          <EveningCard
            onReflect={() => setIsReflecting(true)}
            onDismiss={() => dismissEvening(today)}
          />
        </div>
      )}

      {pendingUndo && <UndoBar message={pendingUndo.message} onUndo={undoLast} />}

      <MoveTaskModal
        task={movingTask}
        moveWindow={movingTask ? getMoveWindow(movingTask) : { min: today, max: null }}
        today={today}
        onPick={(task, date) => {
          handleMoveTasks([task], date);
          setMoving(null);
        }}
        onClose={() => setMoving(null)}
      />

      <TaskDrawer task={editingTask} onClose={() => setEditing(null)} />

      <EventEditor event={liveEvent} onClose={() => setEditingEvent(null)} />

      <LazyReflectionDialog
        shouldPrefetch={showEvening}
        date={today}
        isOpen={isReflecting}
        onClose={() => setIsReflecting(false)}
        onSaved={() => setAnnounce("Day closed.")}
      />
    </div>
  );
}

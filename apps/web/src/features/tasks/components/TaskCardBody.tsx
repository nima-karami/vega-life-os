import type { IconName } from "@/core/lib/icon-names";
import { Icon, Lineage } from "@/core/ui";
import { BACK_TO_IT_TEXT, useBackToItNudge } from "@/features/habits/BackToItLine";
import type { TaskLineage } from "../lineage";
import type { Task } from "../model";
import { SkippedBadge } from "./SkippedBadge";
import { TaskTitle } from "./TaskTitle";

interface TaskCardBodyProps {
  task: Task;
  lineage: TaskLineage | null;
  /** the habit's icon; absent on a one-off */
  icon: IconName | null;
  /** a start time, "Anytime", or nothing */
  timeLabel: string | null;
  onOpen: (t: Task) => void;
}

/** The card's open button: always two lines (title, then what it serves) and the time. */
export function TaskCardBody({ task, lineage, icon, timeLabel, onOpen }: TaskCardBodyProps) {
  const isNudging = useBackToItNudge(task);
  return (
    <button
      type="button"
      onClick={() => onOpen(task)}
      className="task-card__body flex h-full min-w-0 flex-1 items-center gap-3 text-left"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex w-full items-center gap-2">
          <TaskTitle title={task.title} />
          {task.status === "skip" && <SkippedBadge />}
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 text-xs text-muted">
          {isNudging ? (
            <span className="truncate" title={BACK_TO_IT_TEXT}>
              {BACK_TO_IT_TEXT}
            </span>
          ) : (
            <>
              {icon && <Icon name={icon} size={12} className="shrink-0" />}
              {lineage && <Lineage lineage={lineage} variant="line" />}
              {task.detached && (
                <Icon
                  name="unlink"
                  size={12}
                  className="shrink-0"
                  aria-label="Detached from habit"
                />
              )}
            </>
          )}
        </span>
      </span>
      {timeLabel && <span className="shrink-0 text-xs tabular-nums text-muted">{timeLabel}</span>}
    </button>
  );
}

import { Button, Card } from "@heroui/react";
import { useState } from "react";
import { CalendarPopover, Icon } from "@/core/ui";
import type { Task } from "@/features/tasks/model";
import { isInWindow, type MoveWindow } from "../earlier-days";
import { describeOriginalDay } from "../today-logic";

const ROW_BUTTON_CLASS = "min-h-11 sm:min-h-8";
const PICK_TRIGGER_CLASS =
  "inline-grid h-11 w-11 shrink-0 place-items-center rounded-full bg-default text-foreground outline-none transition-colors hover:bg-default-hover focus-visible:ring-2 focus-visible:ring-focus sm:h-8 sm:w-8";

/**
 * Unfinished tasks from before today, folded into one quiet row above the day's list.
 * Each can go to today, to a picked day, or be let go.
 */
export function EarlierDays({
  tasks,
  today,
  getMoveWindow,
  onMove,
  onMoveAll,
  onLetGo,
}: {
  tasks: Task[];
  today: string;
  getMoveWindow: (task: Task) => MoveWindow;
  onMove: (task: Task, date: string) => void;
  onMoveAll: () => void;
  onLetGo: (task: Task) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  if (tasks.length === 0) return null;

  return (
    <Card className="rounded-[16px] border border-border bg-surface">
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => setIsOpen((wasOpen) => !wasOpen)}
          aria-expanded={isOpen}
          aria-controls="earlier-days"
          className="flex min-w-0 flex-1 items-center gap-2 px-5 py-3.5 text-left"
        >
          <Icon name={isOpen ? "chevD" : "chevR"} size={14} className="text-muted" />
          <span className="text-sm font-medium text-foreground">
            From earlier days ({tasks.length})
          </span>
        </button>
        {isOpen && tasks.length > 1 && (
          <Button
            size="sm"
            variant="ghost"
            className={`me-3 shrink-0 ${ROW_BUTTON_CLASS}`}
            onPress={onMoveAll}
          >
            All to today
          </Button>
        )}
      </div>
      {isOpen && (
        <ul id="earlier-days" className="flex flex-col gap-3 border-t border-border p-4">
          {tasks.map((task) => {
            const moveWindow = getMoveWindow(task);
            return (
              <li
                key={task.id}
                className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="flex min-w-0 flex-1 flex-col text-sm text-foreground">
                  {task.title}
                  <span className="text-xs text-muted">{describeOriginalDay(task)}</span>
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    className={ROW_BUTTON_CLASS}
                    aria-label={`Move ${task.title} to today`}
                    isDisabled={!isInWindow(moveWindow, today)}
                    onPress={() => onMove(task, today)}
                  >
                    Today
                  </Button>
                  <CalendarPopover
                    value={null}
                    onChange={(date) => date && onMove(task, date)}
                    showClear={false}
                    align="end"
                    minDate={moveWindow.min}
                    maxDate={moveWindow.max}
                    triggerLabel={`Pick a day for ${task.title}`}
                    triggerClassName={PICK_TRIGGER_CLASS}
                    triggerContent={<Icon name="calendar" size={15} />}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className={ROW_BUTTON_CLASS}
                    aria-label={`Let ${task.title} go`}
                    onPress={() => onLetGo(task)}
                  >
                    Let it go
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

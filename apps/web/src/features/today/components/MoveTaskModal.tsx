import { Button } from "@heroui/react";
import { shiftISO } from "@vega/shared";
import { DatePicker } from "@/core/ui";
import { PickerModal } from "@/features/calendar/components/PickerModal";
import type { Task } from "@/features/tasks/model";
import { isInWindow, type MoveWindow } from "../earlier-days";

/** "Move to…": send a task to another day without opening the full editor. */
export function MoveTaskModal({
  task,
  moveWindow,
  today,
  onPick,
  onClose,
}: {
  task: Task | null;
  moveWindow: MoveWindow;
  today: string;
  onPick: (task: Task, date: string) => void;
  onClose: () => void;
}) {
  const tomorrow = shiftISO(today, 1);
  const canPickTomorrow = task?.date !== tomorrow && isInWindow(moveWindow, tomorrow);

  return (
    <PickerModal
      isOpen={!!task}
      label="Move to a day"
      title="Move to a day"
      subtitle={task?.title ?? null}
      onClose={onClose}
    >
      {task && (
        <div className="flex flex-col gap-3">
          {canPickTomorrow && (
            <Button variant="secondary" onPress={() => onPick(task, tomorrow)}>
              Tomorrow
            </Button>
          )}
          <DatePicker
            label="Date"
            value={task.date}
            showClear={false}
            minDate={moveWindow.min}
            maxDate={moveWindow.max}
            onChange={(date) => date && onPick(task, date)}
          />
        </div>
      )}
    </PickerModal>
  );
}

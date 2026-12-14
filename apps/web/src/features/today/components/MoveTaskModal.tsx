import { Button } from "@heroui/react";
import { DatePicker } from "@/core/ui";
import { PickerModal } from "@/features/calendar/components/PickerModal";
import type { Task } from "@/features/tasks/model";
import type { MoveWindow } from "../earlier-days";
import { listMovePresets } from "../move-presets";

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
  const presets = task ? listMovePresets(today, task.date, moveWindow) : [];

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
          {presets.length > 0 && (
            <div className="flex gap-2">
              {presets.map((preset) => (
                <Button
                  key={preset.label}
                  variant="secondary"
                  className="flex-1"
                  onPress={() => onPick(task, preset.date)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          )}
          <DatePicker
            label="Date"
            value={task.date}
            minDate={moveWindow.min}
            maxDate={moveWindow.max}
            onChange={(date) => date && onPick(task, date)}
          />
        </div>
      )}
    </PickerModal>
  );
}

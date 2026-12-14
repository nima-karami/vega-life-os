import { shiftISO } from "@vega/shared";
import { addMonths, format, parseISO } from "date-fns";
import { isInWindow, type MoveWindow } from "./earlier-days";

export interface MovePreset {
  label: string;
  date: string;
}

/** Tomorrow, a week out and a month out, counted from today and kept inside the task's window. */
export function listMovePresets(
  today: string,
  currentDate: string | null,
  window: MoveWindow,
): MovePreset[] {
  return [
    { label: "Tomorrow", date: shiftISO(today, 1) },
    { label: "Next week", date: shiftISO(today, 7) },
    { label: "Next month", date: format(addMonths(parseISO(today), 1), "yyyy-MM-dd") },
  ].filter((preset) => preset.date !== currentDate && isInWindow(window, preset.date));
}

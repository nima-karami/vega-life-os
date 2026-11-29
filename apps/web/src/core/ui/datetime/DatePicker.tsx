import { format, parseISO } from "date-fns";
import { Icon } from "../icons";
import { CalendarPopover } from "./CalendarPopover";
import { ClearFieldButton } from "./ClearFieldButton";
import { PickerField, triggerCx } from "./picker-field";

/** Custom calendar-grid date picker. value/onChange use ISO yyyy-mm-dd or null. */
export function DatePicker({
  label = "date",
  ariaLabel,
  value,
  onChange,
  showClear = false,
  minDate,
  maxDate,
}: {
  label?: string;
  ariaLabel?: string;
  value: string | null;
  onChange: (v: string | null) => void;
  /** true where the date may be empty: a filled field swaps its icon for a clearing X */
  showClear?: boolean;
  minDate?: string | null;
  maxDate?: string | null;
}) {
  const canClear = showClear && value !== null;
  return (
    <PickerField label={label}>
      <div className="flex items-center gap-2">
        <CalendarPopover
          value={value}
          onChange={onChange}
          minDate={minDate}
          maxDate={maxDate}
          align="start"
          triggerLabel={ariaLabel}
          triggerClassName={triggerCx}
          triggerContent={
            <>
              <span className={value ? "" : "text-[var(--color-muted)]"}>
                {value ? format(parseISO(value), "EEE · MMM d, yyyy") : "No date"}
              </span>
              {!canClear && (
                <Icon name="calendar" size={13} className="shrink-0 text-[var(--color-muted)]" />
              )}
            </>
          }
        />
        {canClear && <ClearFieldButton label={label} onClear={() => onChange(null)} />}
      </div>
    </PickerField>
  );
}

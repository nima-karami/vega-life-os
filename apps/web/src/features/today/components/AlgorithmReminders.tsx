import { Button } from "@heroui/react";
import type { CardAlgorithm } from "@vega/shared";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { useStore } from "@/core/store";
import { Icon } from "@/core/ui";
import {
  buildSelectPatch,
  countAlgorithmCards,
  describeAlgorithmCount,
  listAlgorithms,
} from "@/features/cards/algorithms";
import { getReminderSlot } from "../today-logic";

const SLOT_COPY = {
  morning: { icon: "sun", label: "This morning" },
  evening: { icon: "moon", label: "This evening" },
} as const;

/** The algorithms set to remind at this time of day, each a tap away from opening. */
export function AlgorithmReminders({ today, hourMs }: { today: string; hourMs: number }) {
  const navigate = useNavigate();
  const cards = useStore((s) => s.cards);
  const prefs = useStore((s) => s.cardPrefs);
  const setCardPrefs = useStore((s) => s.setCardPrefs);
  const slot = getReminderSlot(new Date(hourMs));

  const reminders = useMemo(
    () =>
      listAlgorithms(prefs)
        .filter((algorithm) => algorithm.remind === slot)
        .map((algorithm) => ({
          algorithm,
          count: countAlgorithmCards(cards, prefs, algorithm, today),
        }))
        .filter(({ count }) => count > 0),
    [cards, prefs, slot, today],
  );

  if (slot === null || reminders.length === 0) return null;

  const handleOpen = (algorithm: CardAlgorithm) => {
    setCardPrefs(buildSelectPatch(prefs, algorithm));
    navigate("/brainwrite");
  };

  return (
    <section aria-label="BrainWrite reminders" className="mt-6 flex flex-col gap-3">
      {reminders.map(({ algorithm, count }) => (
        <Button
          key={algorithm.id}
          variant="ghost"
          onPress={() => handleOpen(algorithm)}
          className="flex h-auto w-full items-center justify-start gap-3.5 rounded-[16px] border border-border bg-surface px-4 py-3 text-left"
        >
          <Icon name={SLOT_COPY[slot].icon} size={18} className="shrink-0 text-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground text-sm">{algorithm.name}</span>
            <span className="font-normal text-muted text-xs">
              {`${SLOT_COPY[slot].label} · ${describeAlgorithmCount(algorithm.mode, count)}`}
            </span>
          </span>
          <Icon name="chevR" size={18} className="shrink-0 text-muted" />
        </Button>
      ))}
    </section>
  );
}

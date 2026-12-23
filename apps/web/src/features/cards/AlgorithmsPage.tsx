import { Button } from "@heroui/react";
import { ALGORITHMS_MAX, type CardAlgorithm, todayISO, uid } from "@vega/shared";
import { useState } from "react";
import { useStore } from "@/core/store";
import { cx, Icon, SortableList } from "@/core/ui";
import { AlgorithmEditor } from "./AlgorithmEditor";
import {
  buildDeletePatch,
  buildReorderPatch,
  buildRestorePatch,
  buildSavePatch,
  countAlgorithmCards,
  describeAlgorithm,
  describeAlgorithmCount,
  EVERYTHING,
  listAlgorithms,
} from "./algorithms";
import { FeedOverlayPage } from "./FeedOverlayPage";
import { BARE_CONTROL } from "./feed-chrome";

const createBlankAlgorithm = (): CardAlgorithm => ({
  id: uid("alg_"),
  name: "",
  ...EVERYTHING,
  remind: "off",
});

export function AlgorithmsPage({ onClose }: { onClose: () => void }) {
  const cards = useStore((s) => s.cards);
  const prefs = useStore((s) => s.cardPrefs);
  const setCardPrefs = useStore((s) => s.setCardPrefs);
  const pushToast = useStore((s) => s.pushToast);
  const [editing, setEditing] = useState<CardAlgorithm | null>(null);

  const today = todayISO();
  const algorithms = listAlgorithms(prefs);

  const handleDelete = (algorithm: CardAlgorithm) => {
    setCardPrefs(buildDeletePatch(prefs, algorithm.id));
    setEditing(null);
    pushToast(`Deleted ${algorithm.name}`, {
      label: "Undo",
      onClick: () =>
        setCardPrefs(buildRestorePatch(prefs, useStore.getState().cardPrefs, algorithm.id)),
    });
  };

  if (editing) {
    const canDelete =
      algorithms.length > 1 && algorithms.some((algorithm) => algorithm.id === editing.id);
    return (
      <AlgorithmEditor
        key={editing.id}
        algorithm={editing}
        cards={cards}
        prefs={prefs}
        today={today}
        onSave={(saved) => {
          setCardPrefs(buildSavePatch(prefs, saved));
          onClose();
        }}
        onDelete={canDelete ? () => handleDelete(editing) : undefined}
        onBack={() => setEditing(null)}
      />
    );
  }

  return (
    <FeedOverlayPage title="Your algorithms" backLabel="Back to the feed" onBack={onClose}>
      <SortableList
        inlineHandle
        className="mt-4"
        items={algorithms}
        getId={(algorithm) => algorithm.id}
        getLabel={(algorithm) => algorithm.name}
        onReorder={(activeId, overId) => setCardPrefs(buildReorderPatch(prefs, activeId, overId))}
        renderItem={(algorithm) => (
          <Button
            variant="ghost"
            onPress={() => setEditing(algorithm)}
            className={cx(
              BARE_CONTROL,
              "flex min-h-[60px] w-full items-center gap-3 border-border border-t bg-surface py-2 focus-visible:ring-2 focus-visible:ring-accent",
            )}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-[16px] text-foreground">
                {algorithm.name}
              </span>
              <span className="truncate font-normal text-[13px] text-muted">
                {describeAlgorithm(algorithm)}
              </span>
            </span>
            <span className="shrink-0 font-normal text-[13px] text-muted tabular-nums">
              {describeAlgorithmCount(
                algorithm.mode,
                countAlgorithmCards(cards, prefs, algorithm, today),
              )}
            </span>
          </Button>
        )}
      />
      {algorithms.length < ALGORITHMS_MAX && (
        <Button
          variant="ghost"
          onPress={() => setEditing(createBlankAlgorithm())}
          className={cx(
            BARE_CONTROL,
            "flex min-h-[60px] w-full items-center gap-[14px] border-border border-t focus-visible:ring-2 focus-visible:ring-accent",
          )}
        >
          <Icon name="plus" size={16} className="text-muted" />
          <span className="font-medium text-[16px] text-foreground">New algorithm</span>
        </Button>
      )}
    </FeedOverlayPage>
  );
}

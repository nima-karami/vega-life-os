import { Button } from "@heroui/react";
import type { CardAlgorithm } from "@vega/shared";
import { type RefObject, useEffect, useRef } from "react";
import { cx, Icon } from "@/core/ui";
import { BARE_CONTROL } from "../feed-chrome";

const FADE_RIGHT_EDGE =
  "[mask-image:linear-gradient(to_right,black_calc(100%_-_20px),transparent)]";

/** Sits in the empty band above the card header, on the card's own side insets. */
export function AlgorithmBar({
  algorithms,
  activeId,
  settingsButtonRef,
  onSelect,
  onOpenSettings,
}: {
  algorithms: CardAlgorithm[];
  activeId: string | null;
  settingsButtonRef: RefObject<HTMLButtonElement | null>;
  onSelect: (algorithm: CardAlgorithm) => void;
  onOpenSettings: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeId === null) return;
    stripRef.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [activeId]);

  return (
    <div className="absolute inset-x-0 top-0 z-10 bg-background pt-2">
      <div className="mx-auto flex h-11 max-w-3xl items-center gap-1 px-[30px]">
        <fieldset aria-label="Algorithm" className="min-w-0 flex-1">
          <div
            ref={stripRef}
            className={cx(
              "no-scrollbar flex gap-3 overflow-x-auto overscroll-x-contain pr-5",
              FADE_RIGHT_EDGE,
            )}
          >
            {algorithms.map((algorithm) => {
              const isActive = algorithm.id === activeId;
              return (
                <Button
                  key={algorithm.id}
                  variant="ghost"
                  aria-pressed={isActive}
                  onPress={() => onSelect(algorithm)}
                  className={cx(
                    BARE_CONTROL,
                    "min-h-11 min-w-0 shrink-0 whitespace-nowrap text-[14px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset",
                    isActive ? "font-semibold text-foreground" : "font-medium text-muted",
                  )}
                >
                  {algorithm.name}
                </Button>
              );
            })}
          </div>
        </fieldset>
        <Button
          ref={settingsButtonRef}
          isIconOnly
          variant="ghost"
          aria-label="Edit algorithms"
          onPress={onOpenSettings}
          className="-mr-[13px] [&_svg]:!size-[18px] grid size-11 shrink-0 place-items-center rounded-none bg-transparent p-0 shadow-none focus-visible:ring-2 focus-visible:ring-accent data-[hovered=true]:bg-transparent"
        >
          <Icon name="sliders" size={18} className="text-muted" />
        </Button>
      </div>
    </div>
  );
}

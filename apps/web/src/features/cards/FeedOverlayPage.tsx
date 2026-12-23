import { Button } from "@heroui/react";
import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/core/ui";

/** The full-screen surface the feed's settings open on: a back arrow, a title, and what's below. */
export function FeedOverlayPage({
  title,
  backLabel,
  onBack,
  children,
}: {
  title: string;
  backLabel: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => pageRef.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The command bar opens above this page and its Escape bubbles here too.
      const { target } = event;
      const isOurs = target === document.body || pageRef.current?.contains(target as Node);
      if (isOurs) onBack();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onBack]);

  return createPortal(
    <div
      ref={pageRef}
      role="dialog"
      tabIndex={-1}
      aria-label={title}
      className="safe-pt fixed inset-0 z-40 overflow-y-auto bg-surface outline-none"
    >
      <div className="mx-auto flex min-h-full max-w-3xl flex-col px-[30px] pt-5 pb-[26px]">
        <div className="flex min-h-11 items-center gap-1">
          <Button
            isIconOnly
            variant="ghost"
            aria-label={backLabel}
            onPress={onBack}
            className="-ml-3 grid size-11 place-items-center rounded-none bg-transparent p-0 shadow-none focus-visible:ring-2 focus-visible:ring-accent data-[hovered=true]:bg-transparent"
          >
            <Icon name="chevL" size={20} className="text-foreground" />
          </Button>
          <h1 className="flex-1 truncate font-semibold text-[19px] text-foreground tracking-[-.02em]">
            {title}
          </h1>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

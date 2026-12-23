import { Drawer } from "@heroui/react";
import { useEffect } from "react";
import { Link } from "react-router";
import { useQuietMode } from "@/core/store";
import { Icon } from "@/core/ui";
import { listMorePlaces } from "./phone-nav";

interface MoreSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onSearch: () => void;
}

export function MoreSheet({ isOpen, onOpenChange, onSearch }: MoreSheetProps) {
  const isQuiet = useQuietMode();

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        onSearch();
      } else if (event.key.length === 1 && event.key !== " ") {
        event.stopPropagation();
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onSearch]);

  return (
    <Drawer.Backdrop className="bg-black/30">
      <Drawer.Content placement="bottom">
        <Drawer.Dialog
          aria-label="More"
          className="max-h-[min(85dvh,var(--visual-viewport-height))] rounded-t-[26px] bg-surface p-0 motion-reduce:transition-none!"
        >
          <Drawer.Handle className="h-[29px] shrink-0 p-0 [&>[data-slot=drawer-handle-bar]]:h-[3px] [&>[data-slot=drawer-handle-bar]]:w-[34px]" />
          <Drawer.Body className="m-0 pr-[max(24px,env(safe-area-inset-right))] pt-0 pb-[calc(24px_+_env(safe-area-inset-bottom))] pl-[max(24px,env(safe-area-inset-left))]">
            <button
              type="button"
              aria-haspopup="dialog"
              disabled={!isOpen}
              onClick={onSearch}
              className="mb-3 flex h-[46px] w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border px-3.5 text-left text-sm text-muted outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
            >
              <Icon aria-hidden name="search" size={16} className="shrink-0" />
              Search, navigate, or ask…
            </button>

            <nav aria-label="More places">
              {listMorePlaces(isQuiet).map((place) => (
                <Link
                  key={place.to}
                  to={place.to}
                  onClick={() => onOpenChange(false)}
                  className="flex min-h-[72px] items-center gap-3.5 border-t border-border py-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
                >
                  <Icon aria-hidden name={place.icon} size={20} className="shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-base leading-6 font-medium">{place.label}</span>
                    <span className="text-[13px] leading-[18px] text-muted">
                      {place.description}
                    </span>
                  </span>
                  <Icon aria-hidden name="chevR" size={16} className="shrink-0 text-muted" />
                </Link>
              ))}
            </nav>
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

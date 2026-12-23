import { Drawer } from "@heroui/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { useStore } from "@/core/store";
import { cx, Icon, publishNavBandHeight, useCompact } from "@/core/ui";
import { MoreSheet } from "./MoreSheet";
import { isMorePlace, PRIMARY_PLACES } from "./phone-nav";

// Only the buttons capture touches so BrainWrite can receive swipes through the gaps.
const CELL =
  "pointer-events-auto flex h-[52px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-full whitespace-nowrap text-[12px]/[14px] outline-none focus-visible:ring-2 focus-visible:ring-accent";

function getCellClass(isCurrent: boolean) {
  return cx(CELL, isCurrent ? "font-semibold text-accent" : "font-medium text-muted");
}

export function BottomNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isCompact = useCompact();
  const openCommand = useStore((state) => state.openCommand);
  const lastPathname = useRef(pathname);
  const bandRef = useRef<HTMLDivElement>(null);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [sheetVersion, setSheetVersion] = useState(0);
  const isMoreCurrent = isMorePlace(pathname);

  useEffect(() => {
    if (!isCompact || pathname !== lastPathname.current) setIsMoreOpen(false);
    lastPathname.current = pathname;
  }, [isCompact, pathname]);

  const handleSearch = useCallback(() => {
    // Unmount the modal before focusing the input within the same gesture.
    flushSync(() => {
      setIsMoreOpen(false);
      setSheetVersion((version) => version + 1);
    });
    flushSync(openCommand);
  }, [openCommand]);

  // Measured rather than queried, so unmounting (the gratitude card) and sm:hidden report.
  useLayoutEffect(() => {
    const band = bandRef.current;
    if (band === null) return;
    const measure = () => publishNavBandHeight(band.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(band);
    return () => {
      observer.disconnect();
      publishNavBandHeight(null);
    };
  }, []);

  const isSheetOpen = isCompact && isMoreOpen;

  return (
    <div
      ref={bandRef}
      data-bottom-nav
      className="pointer-events-none bg-canvas px-1 pt-[4px] pb-[calc(env(safe-area-inset-bottom)_+_0.875rem)] sm:hidden"
    >
      <nav aria-label="Primary" className="flex w-full items-center gap-px">
        {PRIMARY_PLACES.map((place) => {
          const isCurrent = place.matches(pathname);
          return (
            <button
              key={place.to}
              type="button"
              onClick={() => navigate(place.to)}
              aria-current={isCurrent ? "page" : undefined}
              className={getCellClass(isCurrent)}
            >
              <Icon
                aria-hidden
                name={place.icon}
                size={20}
                strokeWidth={isCurrent ? 2.5 : undefined}
              />
              <span>{place.label}</span>
            </button>
          );
        })}
        <Drawer isOpen={isSheetOpen} onOpenChange={setIsMoreOpen}>
          <Drawer.Trigger
            aria-haspopup="dialog"
            aria-expanded={isSheetOpen}
            aria-current={isMoreCurrent ? "true" : undefined}
            className={getCellClass(isMoreCurrent)}
          >
            <Icon aria-hidden name="dots" size={20} strokeWidth={isMoreCurrent ? 2.5 : undefined} />
            <span>More</span>
          </Drawer.Trigger>
          <MoreSheet
            key={sheetVersion}
            isOpen={isSheetOpen}
            onOpenChange={setIsMoreOpen}
            onSearch={handleSearch}
          />
        </Drawer>
      </nav>
    </div>
  );
}

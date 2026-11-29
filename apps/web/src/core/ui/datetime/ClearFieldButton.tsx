import { Icon } from "../icons";

/** The quiet X at the end of a filled picker field; its tap area reaches 44px on touch. */
export function ClearFieldButton({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Clear ${label}`}
      onClick={onClear}
      className="relative -my-1 -me-1 grid size-6 shrink-0 place-items-center rounded-full text-[var(--color-muted)] outline-none transition-colors duration-150 before:absolute before:-inset-2.5 before:content-[''] hover:bg-[var(--color-canvas)] hover:text-[var(--color-ink)] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
    >
      <Icon name="close" size={13} />
    </button>
  );
}

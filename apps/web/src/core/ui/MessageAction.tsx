import { Button } from "@heroui/react";
import { cx } from "./cx";

/** The one action a bottom message carries (Undo, View, Retry), styled the same everywhere. */
export function MessageAction({
  label,
  onPress,
  className,
}: {
  label: string;
  onPress: () => void;
  className?: string;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className={cx("shrink-0 font-semibold text-accent", className)}
      onPress={onPress}
    >
      {label}
    </Button>
  );
}

import { isHabitArchived } from "@/core/lib/live-entities";
import { useStore } from "@/core/store";
import { Disclosure } from "@/core/ui";
import { HabitEntityCard } from "@/features/habits/HabitEntityCard";
import type { Habit } from "@/features/habits/model";
import type { Value } from "../model";
import { DetailAction, DetailSection } from "./DetailPage";

/** The habits standing under a value or a goal — same section on both detail pages. */
export function HabitSection({
  habits,
  value,
  onAdd,
}: {
  habits: Habit[];
  value: Value | undefined;
  onAdd: () => void;
}) {
  const tasks = useStore((s) => s.tasks);
  const renderCard = (habit: Habit) => (
    <HabitEntityCard key={habit.id} habit={habit} value={value} tasks={tasks} />
  );
  const archived = habits.filter(isHabitArchived);

  return (
    <DetailSection label="Habits" caps>
      <div className="space-y-3">{habits.filter((h) => !isHabitArchived(h)).map(renderCard)}</div>
      <div className="mt-1">
        <DetailAction icon="plus" label="Add habit" onPress={onAdd} />
      </div>
      <Disclosure label="archived habits" count={archived.length}>
        <div className="space-y-3">{archived.map(renderCard)}</div>
      </Disclosure>
    </DetailSection>
  );
}

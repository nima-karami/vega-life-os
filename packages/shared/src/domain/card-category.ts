import type { Card } from "../entities/card";
import { normalizeCategory } from "./card-write";

export function planCardCategoryRename(
  cards: readonly Pick<Card, "id" | "category">[],
  from: string,
  to: string,
) {
  const target = normalizeCategory(to);
  const sourceKey = normalizeCategory(from).toLowerCase();
  const targetKey = target.toLowerCase();
  const isRename = target !== "" && target !== from;
  const matches = (label: string) => {
    const key = normalizeCategory(label).toLowerCase();
    return key === sourceKey || key === targetKey;
  };
  return {
    target,
    ids: isRename ? cards.filter((card) => matches(card.category)).map((card) => card.id) : [],
    renamePreferences: (held: string[]) => {
      if (!isRename) return held;
      const next = [...new Set(held.map((label) => (matches(label) ? target : label)))];
      return next.length !== held.length || next.some((label, index) => label !== held[index])
        ? next
        : held;
    },
  };
}

import {
  type Card,
  type CardCreate,
  type CardPrefs,
  canPromote,
  conformCardWrite,
  DEFAULT_CARD_PREFS,
  isLearnable,
  mapAlgorithmCategories,
  NO_SCHEDULE,
  planCardCategoryRename,
  todayISO,
  uid,
} from "@vega/shared";
import { savePut, saveRemove } from "@/core/store/persist";
import type { Slice } from "@/core/store/slice";
import { stepLeitner } from "./leitner";
import { matchKey } from "./model";

export interface CardsSlice {
  cards: Card[];
  cardPrefs: CardPrefs;
  addCard: (input: CardCreate) => Card;
  updateCard: (id: string, patch: Partial<Card>) => void;
  removeCard: (id: string) => void;
  restoreCard: (card: Card) => void;
  hideCard: (id: string) => void;
  toggleCardLike: (id: string) => void;
  setCardLearning: (id: string, learning: boolean) => void;
  promoteCard: (id: string) => void;
  gradeCard: (id: string, correct: boolean) => void;
  setCardPrefs: (patch: Partial<CardPrefs>) => void;
  renameCardCategory: (from: string, to: string) => Promise<void>;
  deleteCardCategory: (category: string) => Promise<void>;
}

/** One document, so the loaded collection resolves to the single record the store holds. */
export function resolveCardPrefs(rows: CardPrefs[]): CardPrefs {
  return rows.find((row) => row.id === "feed") ?? DEFAULT_CARD_PREFS;
}

// A correct grade pushes nextDue past today, so this is true once — a duplicate same-day
// fire is blocked. A wrong grade leaves nextDue at today, so the card stays gradeable and
// can still be cleared this session (the whole point of forced reinsertion).
export function hasClearedToday(card: Card, today: string): boolean {
  return card.lastReviewed === today && card.nextDue !== null && card.nextDue > today;
}

function mapPrefsCategories(
  prefs: CardPrefs,
  mapCategories: (categories: string[]) => string[],
): Partial<CardPrefs> | null {
  const categories = mapCategories(prefs.categories);
  const algorithms = mapAlgorithmCategories(prefs.algorithms, mapCategories);
  if (categories === prefs.categories && algorithms === prefs.algorithms) return null;
  return { categories, ...(algorithms && { algorithms }) };
}

export const createCardsSlice: Slice<CardsSlice> = (set, get) => {
  const write = (next: Card) => {
    set((s) => ({ cards: s.cards.map((c) => (c.id === next.id ? next : c)) }));
    savePut("cards", next);
  };

  return {
    cards: [],
    cardPrefs: DEFAULT_CARD_PREFS,

    addCard: (input) => {
      const card = conformCardWrite({
        ...input,
        id: uid("c_"),
        updatedAt: "",
        fieldUpdatedAt: {},
      });
      set((s) => ({ cards: [...s.cards, card] }));
      savePut("cards", card);
      return card;
    },

    updateCard: (id, patch) => {
      const card = get().cards.find((c) => c.id === id);
      if (!card) return;
      const merged = { ...card, ...patch, id };
      write(
        conformCardWrite({
          ...merged,
          reviewCount: patch.reviewCount ?? card.reviewCount,
        }),
      );
    },

    removeCard: (id) => {
      set((s) => ({ cards: s.cards.filter((c) => c.id !== id) }));
      saveRemove("cards", id);
    },

    restoreCard: (card) => {
      set((s) => ({ cards: [...s.cards.filter((c) => c.id !== card.id), card] }));
      savePut("cards", card);
    },

    hideCard: (id) => get().updateCard(id, { hiddenAt: new Date().toISOString() }),

    toggleCardLike: (id) => {
      const card = get().cards.find((c) => c.id === id);
      if (!card) return;
      get().updateCard(id, { likedAt: card.likedAt === null ? new Date().toISOString() : null });
    },

    setCardLearning: (id, learning) => {
      const card = get().cards.find((c) => c.id === id);
      if (!card) return;
      if (!learning) {
        get().updateCard(id, NO_SCHEDULE);
        return;
      }
      if (!isLearnable(card)) return;
      get().updateCard(id, { box: 1, nextDue: todayISO(), lastReviewed: null });
    },

    promoteCard: (id) => {
      const card = get().cards.find((c) => c.id === id);
      if (!card || !canPromote(card)) return;
      get().updateCard(id, { hasRecall: true });
    },

    gradeCard: (id, correct) => {
      const card = get().cards.find((c) => c.id === id);
      const today = todayISO();
      if (!card || card.box === null || hasClearedToday(card, today)) return;
      get().updateCard(id, {
        ...stepLeitner(card.box, correct, today),
        reviewCount: card.reviewCount + 1,
      });
    },

    setCardPrefs: (patch) => {
      const next: CardPrefs = { ...get().cardPrefs, ...patch, id: "feed" };
      set({ cardPrefs: next });
      savePut("cardPrefs", next);
    },

    renameCardCategory: async (from, to) => {
      const rename = planCardCategoryRename(get().cards, from, to);
      if (rename.ids.length > 0) await get().patchCards(rename.ids, { category: rename.target });

      const prefsPatch = mapPrefsCategories(get().cardPrefs, rename.renamePreferences);
      if (prefsPatch) get().setCardPrefs(prefsPatch);
    },

    deleteCardCategory: async (category) => {
      const key = matchKey(category);
      const touchedIds = get()
        .cards.filter((card) => matchKey(card.category) === key)
        .map((card) => card.id);
      if (touchedIds.length > 0) await get().patchCards(touchedIds, { category: "" });

      const prefsPatch = mapPrefsCategories(get().cardPrefs, (held) => {
        const kept = held.filter((label) => matchKey(label) !== key);
        return kept.length === held.length ? held : kept;
      });
      if (prefsPatch) get().setCardPrefs(prefsPatch);
    },
  };
};

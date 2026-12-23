import { Button, ButtonGroup } from "@heroui/react";
import {
  ALGORITHM_NAME_MAX,
  CARD_TYPE_IDS,
  type Card,
  type CardAlgorithm,
  type CardPrefs,
  isCardCategoryIncluded,
} from "@vega/shared";
import { type ReactNode, useId, useMemo, useState } from "react";
import { pluralize } from "@/core/lib/plural";
import { cx, FIELD_CLASS } from "@/core/ui";
import { countAlgorithmCards, TYPE_PLURALS } from "./algorithms";
import { FeedOverlayPage } from "./FeedOverlayPage";
import { isSameCategory } from "./model";
import { listCardCategories } from "./queries";

type Choice<T extends string> = { value: T; label: string };

const MODE_CHOICES: Choice<CardAlgorithm["mode"]>[] = [
  { value: "due", label: "Only what's due" },
  { value: "mix", label: "Mix" },
  { value: "read", label: "Just read" },
];

const MODE_HINTS: Record<CardAlgorithm["mode"], string> = {
  due: "Only cards you're learning that are up for review.",
  mix: "Every card. The ones you're learning are still graded.",
  read: "Only cards you aren't learning. Nothing is graded.",
};

const REMIND_CHOICES: Choice<CardAlgorithm["remind"]>[] = [
  { value: "off", label: "Off" },
  { value: "morning", label: "Morning" },
  { value: "evening", label: "Evening" },
];

const FIELD_LABEL = "mb-2.5 block font-medium text-[13px] text-muted";

function toggleInList<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function ChoiceChip({
  label,
  isOn,
  onToggle,
}: {
  label: string;
  isOn: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      aria-pressed={isOn}
      onPress={onToggle}
      className={cx(
        "inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-[15px] font-medium text-[14px] shadow-none focus-visible:ring-2 focus-visible:ring-accent",
        isOn
          ? "border-accent bg-accent/9 text-foreground data-[hovered=true]:bg-accent/9"
          : "border-ink/14 text-muted data-[hovered=true]:bg-transparent",
      )}
    >
      {label}
    </Button>
  );
}

function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  const labelId = useId();
  return (
    <fieldset aria-labelledby={labelId} className="mt-6 min-w-0">
      <span id={labelId} className={FIELD_LABEL}>
        {label}
      </span>
      {children}
    </fieldset>
  );
}

function SegmentedChoice<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ButtonGroup aria-label={label} fullWidth>
      {choices.map((choice) => (
        <Button
          key={choice.value}
          aria-pressed={choice.value === value}
          variant={choice.value === value ? "primary" : "outline"}
          onPress={() => onChange(choice.value)}
          className="h-11 min-w-0 flex-1 px-2 text-[13px]"
        >
          {choice.label}
        </Button>
      ))}
    </ButtonGroup>
  );
}

export function AlgorithmEditor({
  algorithm,
  cards,
  prefs,
  today,
  onSave,
  onDelete,
  onBack,
}: {
  algorithm: CardAlgorithm;
  cards: Card[];
  prefs: CardPrefs;
  today: string;
  onSave: (algorithm: CardAlgorithm) => void;
  /** Absent on a new algorithm and on the last one left. */
  onDelete?: () => void;
  onBack: () => void;
}) {
  const [draft, setDraft] = useState(algorithm);
  const patchDraft = (patch: Partial<CardAlgorithm>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const nameId = useId();
  // A category no card uses any more keeps its chip, or it would filter with no way to clear it.
  const categories = useMemo(() => {
    const inUse = listCardCategories(cards);
    const isUnused = (held: string) => !inUse.some((label) => isSameCategory(label, held));
    return [...inUse, ...algorithm.categories.filter(isUnused)];
  }, [cards, algorithm.categories]);
  const cardCount = countAlgorithmCards(cards, prefs, draft, today);
  const name = draft.name.trim();
  // Empty means "any", so a chip is lit only when the list actually names it.
  const isCategoryOn = (label: string) =>
    draft.categories.length > 0 && isCardCategoryIncluded(draft, label);
  const toggleCategory = (label: string) =>
    patchDraft({
      categories: isCategoryOn(label)
        ? draft.categories.filter((held) => !isSameCategory(held, label))
        : [...draft.categories, label],
    });

  return (
    <FeedOverlayPage
      title={algorithm.name === "" ? "New algorithm" : algorithm.name}
      backLabel="Back to your algorithms"
      onBack={onBack}
    >
      <label htmlFor={nameId} className={cx(FIELD_LABEL, "mt-4")}>
        Name
      </label>
      <input
        id={nameId}
        type="text"
        value={draft.name}
        maxLength={ALGORITHM_NAME_MAX}
        placeholder="Good things"
        onChange={(event) => patchDraft({ name: event.target.value })}
        className={FIELD_CLASS}
      />

      <FieldGroup label="What's in it">
        <div className="flex flex-wrap gap-2">
          <ChoiceChip
            label="Everything"
            isOn={draft.types.length === 0}
            onToggle={() => patchDraft({ types: [] })}
          />
          {CARD_TYPE_IDS.map((type) => (
            <ChoiceChip
              key={type}
              label={TYPE_PLURALS[type]}
              isOn={draft.types.includes(type)}
              onToggle={() => patchDraft({ types: toggleInList(draft.types, type) })}
            />
          ))}
        </div>
      </FieldGroup>

      <FieldGroup label="From">
        <div className="flex flex-wrap gap-2">
          <ChoiceChip
            label="Any category"
            isOn={draft.categories.length === 0}
            onToggle={() => patchDraft({ categories: [] })}
          />
          {categories.map((category) => (
            <ChoiceChip
              key={category}
              label={category}
              isOn={isCategoryOn(category)}
              onToggle={() => toggleCategory(category)}
            />
          ))}
        </div>
      </FieldGroup>

      <FieldGroup label="Grading">
        <SegmentedChoice
          label="Grading"
          choices={MODE_CHOICES}
          value={draft.mode}
          onChange={(mode) => patchDraft({ mode })}
        />
        <p className="mt-2 text-[13px] text-muted">{MODE_HINTS[draft.mode]}</p>
      </FieldGroup>

      <FieldGroup label="Remind me on Today">
        <SegmentedChoice
          label="Remind me on Today"
          choices={REMIND_CHOICES}
          value={draft.remind}
          onChange={(remind) => patchDraft({ remind })}
        />
      </FieldGroup>

      <span className="min-h-8 flex-1" />

      {onDelete && (
        <Button variant="ghost" onPress={onDelete} className="mb-2 h-11 w-full text-danger">
          Delete algorithm
        </Button>
      )}
      <Button
        variant="primary"
        isDisabled={name === ""}
        onPress={() => onSave({ ...draft, name })}
        className="h-12 w-full"
      >
        {`Save · ${pluralize(cardCount, "card")}`}
      </Button>
    </FeedOverlayPage>
  );
}

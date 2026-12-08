import { CARD_TYPES, listTypeSlots } from "@vega/shared";
import { describe, expect, it } from "vitest";
import { describeCollection } from "../read-tools";

describe("describe_collection", () => {
  it("describes the slots available for each card type", () => {
    const cardTypes = Object.keys(CARD_TYPES) as Array<keyof typeof CARD_TYPES>;
    const expectedSlots = Object.fromEntries(
      cardTypes.map((type) => [
        type,
        Object.fromEntries(
          listTypeSlots(type).map(([slot, def]) => [
            slot,
            {
              label: def.label,
              required: def.required === true,
              max: def.max,
              ...(def.maxItems === undefined ? {} : { maxItems: def.maxItems }),
            },
          ]),
        ),
      ]),
    );
    expect(describeCollection("cards")).toHaveProperty("slotsByType", expectedSlots);
  });

  it("explains which card types use hasRecall", () => {
    expect(describeCollection("cards").notes).toContain("hasRecall only applies to quote and fact");
  });

  it("describes the review period key as the week's Monday", () => {
    expect(describeCollection("reviews").schema).toHaveProperty(
      "properties.periodKey.description",
      "ISO date of the Monday that starts the week (YYYY-MM-DD)",
    );
  });

  it("explains the weekly review key in the collection notes", () => {
    expect(describeCollection("reviews").notes).toMatch(/weekly.*periodKey.*Monday/i);
  });
});

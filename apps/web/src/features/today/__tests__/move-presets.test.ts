import { describe, expect, it } from "vitest";
import { listMovePresets } from "../move-presets";

const OPEN = { min: null, max: null };

describe("listMovePresets", () => {
  it("offers tomorrow, a week out and a month out from today", () => {
    expect(listMovePresets("2026-12-13", "2026-12-01", OPEN)).toEqual([
      { label: "Tomorrow", date: "2026-12-14" },
      { label: "Next week", date: "2026-12-20" },
      { label: "Next month", date: "2027-01-13" },
    ]);
  });

  it("lands next month on the last day of a shorter month", () => {
    expect(listMovePresets("2027-01-31", null, OPEN).at(-1)).toEqual({
      label: "Next month",
      date: "2027-02-28",
    });
  });

  it("drops the day the task is already on", () => {
    const labels = listMovePresets("2026-12-13", "2026-12-20", OPEN).map((p) => p.label);
    expect(labels).toEqual(["Tomorrow", "Next month"]);
  });

  it("drops a day outside the task's window", () => {
    const window = { min: "2026-12-13", max: "2026-12-19" };
    expect(listMovePresets("2026-12-13", null, window).map((p) => p.label)).toEqual(["Tomorrow"]);
  });
});

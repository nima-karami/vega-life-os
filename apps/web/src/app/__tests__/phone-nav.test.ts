import { describe, expect, it } from "vitest";
import { isMorePlace, listMorePlaces, PRIMARY_PLACES } from "../phone-nav";

describe("phone navigation", () => {
  it("lists the primary places in bar order", () => {
    expect(PRIMARY_PLACES.map(({ label }) => label)).toEqual([
      "Today",
      "Calendar",
      "Values",
      "BrainWrite",
    ]);
  });

  it.each([
    [true, "Weekly review", "/analytics?tab=review"],
    [false, "Analytics", "/analytics"],
  ])("lists More places in sheet order with quiet mode %s", (isQuiet, reviewLabel, reviewTo) => {
    expect(listMorePlaces(isQuiet).map(({ label, to }) => [label, to])).toEqual([
      ["Habits", "/habits"],
      [reviewLabel, reviewTo],
      ["Finance", "/finance"],
      ["Cards", "/cards"],
      ["Entries", "/entries"],
      ["Settings", "/settings"],
    ]);
  });

  it.each([
    ["/", "Today"],
    ["/today", "Today"],
    ["/calendar/callback", "Calendar"],
    ["/goals/x", "Values"],
    ["/values/x", "Values"],
    ["/brainwrite", "BrainWrite"],
    ["/habits/x", "More"],
    ["/analytics", "More"],
    ["/finance/transactions", "More"],
    ["/cards/x", "More"],
    ["/journal/2026-12-22", "More"],
    ["/entries", "More"],
    ["/settings", "More"],
    ["/cardsx", "Neither"],
    ["/valuesx", "Neither"],
    ["/unknown", "Neither"],
  ])("matches %s only to %s", (pathname, label) => {
    const matches = PRIMARY_PLACES.filter((place) => place.matches(pathname)).map(
      (place) => place.label,
    );
    if (isMorePlace(pathname)) matches.push("More");
    expect(matches).toEqual(label === "Neither" ? [] : [label]);
  });

  it("does not highlight any More row for unknown routes", () => {
    expect(listMorePlaces(false).filter((place) => place.matches("/cardsx"))).toEqual([]);
  });
});

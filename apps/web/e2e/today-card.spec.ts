import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";

const CARD_HEIGHT = 64;

async function readCardHeights(page: import("@playwright/test").Page): Promise<number[]> {
  return page
    .locator("main .task-card")
    .evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().height)));
}

test.describe("task cards on Today", () => {
  test.beforeEach(async ({ page }) => {
    await enterApp(page);
  });

  test("every task card is the same height, timed or anytime", async ({ page }) => {
    await expect(page.locator("main .task-card").first()).toBeVisible();
    const heights = await readCardHeights(page);

    expect(heights.length).toBeGreaterThan(1);
    expect(new Set(heights)).toEqual(new Set([CARD_HEIGHT]));
  });

  test("an anytime habit shows Anytime where a timed task shows its time", async ({ page }) => {
    const anytime = page.locator("main .task-card", { hasText: "Drink water" });
    await expect(anytime.getByText("Anytime", { exact: true })).toBeVisible();
  });
});

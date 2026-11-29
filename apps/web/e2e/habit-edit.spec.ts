import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";

const HABIT = "Read 1h before bed";
const RENAMED = "Read before sleep";

test("renaming a habit and moving its time updates the task already on Today", async ({ page }) => {
  await enterApp(page);
  const today = page.locator("main section[aria-label=Remaining]");
  await expect(today.locator(".task-card", { hasText: HABIT })).toContainText("21:30");

  await page.goto("/habits", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: HABIT, exact: true }).click();
  await page.getByRole("button", { name: /Time$/ }).click();
  await page.getByRole("option", { name: "20:00", exact: true }).click();
  // the rename comes last: a time change alone rebuilds the upcoming tasks under the current name
  await page.getByRole("textbox", { name: "Habit name" }).fill(RENAMED);

  await page.goto("/today", { waitUntil: "domcontentloaded" });
  const card = today.locator(".task-card", { hasText: RENAMED });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("20:00");
  await expect(today.locator(".task-card", { hasText: HABIT })).toHaveCount(0);
});

import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp, turnQuietModeOff, upcomingMondayNoon } from "./helpers/app";

test("More switches between Weekly review and Analytics with quiet mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await enterApp(page);
  const more = page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "More" });
  const sheet = page.getByRole("dialog", { name: "More" });
  const analytics = sheet.getByRole("link", { name: /^Analytics/ });
  const review = sheet.getByRole("link", { name: /^Weekly review/ });

  await more.click();
  await expect(review).toHaveText(/Reflect on the week/);
  await expect(analytics).toHaveCount(0);
  await review.click();
  await expect(page).toHaveURL(/\/analytics\?tab=review$/);

  await turnQuietModeOff(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await more.click();
  await expect(analytics).toHaveText(/Patterns and review/);
  await expect(review).toHaveCount(0);
  await analytics.click();
  await expect(page).toHaveURL(/\/analytics$/);
});

test("the Monday card stacks inside a 320px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.clock.install({ time: upcomingMondayNoon() });
  await enterApp(page);
  await page.goto("/today", { waitUntil: "domcontentloaded" });
  const card = page.getByRole("region", { name: "A new week" });
  await expect(card).toContainText("A new week starts today.", { timeout: 15_000 });

  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

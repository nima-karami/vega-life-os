import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";
import { readStoredRows } from "./helpers/stored-rows";

// not the reading habit: the seed renames its Wednesday task
const HABIT = "Lights out by 22:30";
const RENAMED = "Asleep on time";

test("renaming a habit and moving its time updates the task already on Today", async ({ page }) => {
  await enterApp(page);
  const today = page.locator("main section[aria-label=Remaining]");
  await expect(
    today.locator(".task-card", { hasText: HABIT }).getByText("22:30", { exact: true }),
  ).toBeVisible();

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

test("switching a scheduled habit to Anytime keeps its tasks on their days", async ({ page }) => {
  const name = "Practice scales";
  await enterApp(page);
  await page.goto("/habits");
  await page.getByRole("button", { name: "Add habit" }).click();
  await page.getByRole("textbox", { name: "Habit name" }).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);
  await page.getByRole("button", { name: "Scheduled", exact: true }).click();

  const readInstances = async () =>
    (
      await readStoredRows<{ id: string; title: string; date: string | null; time: string | null }>(
        page,
        "tasks",
      )
    ).filter((task) => task.title === name);
  await expect.poll(async () => (await readInstances()).length).toBeGreaterThan(1);
  await expect
    .poll(async () => (await readInstances()).every(({ time }) => time === "09:00"))
    .toBe(true);
  const datedInstances = (await readInstances()).map(({ id, date }) => ({ id, date }));
  const dates = datedInstances.map(({ date }) => date).sort();
  expect(dates).not.toContain(null);

  await page.getByRole("button", { name: "Anytime", exact: true }).click();
  await expect
    .poll(async () => (await readInstances()).map(({ date }) => date).sort())
    .toEqual(dates);
  await expect
    .poll(async () => (await readInstances()).every(({ time }) => time === null))
    .toBe(true);

  await page.goto("/today");
  const remaining = page.getByRole("region", { name: "Remaining" });
  await expect(remaining.getByText("Anytime today", { exact: true })).toBeVisible();
  await expect(remaining.locator(".task-card", { hasText: name })).toContainText("Anytime");
  const unscheduled = page.getByRole("button", { name: /Unscheduled/ });
  await unscheduled.click();
  await expect(page.locator("#unscheduled-rail")).toBeVisible();
  await expect(page.locator("#unscheduled-rail").getByText(name, { exact: true })).toHaveCount(0);
  expect((await readInstances()).map(({ id, date }) => ({ id, date }))).toEqual(datedInstances);
});

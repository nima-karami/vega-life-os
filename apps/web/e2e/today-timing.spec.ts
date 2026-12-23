import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";
import { readStoredRows } from "./helpers/stored-rows";

/**
 * Where a task lives in time, from Today: unfinished tasks from earlier days wait in one
 * row, undated tasks sit under Unscheduled, and the capture and the task menu can both
 * send a task to another day or to no day.
 */

interface StoredTask {
  title: string;
  date: string | null;
  time: string | null;
  status: string;
}

// not the reading habit: the seed renames its Wednesday task
const DAILY_HABIT = "Lights out by 22:30";

const remaining = (page: Page) => page.locator("main section[aria-label=Remaining]");
const earlierToggle = (page: Page) => page.getByRole("button", { name: /^From earlier days/ });
const unscheduledToggle = (page: Page) => page.getByRole("button", { name: /^Unscheduled \(/ });
const taskCard = (scope: Locator, title: string) => scope.locator(".task-card", { hasText: title });

function toISO(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isoDaysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toISO(date);
}

async function storedTask(page: Page, title: string): Promise<StoredTask | undefined> {
  const tasks = await readStoredRows<StoredTask>(page, "tasks");
  return tasks.find((task) => task.title === title);
}

async function openCapture(page: Page, title: string): Promise<Locator> {
  await page.getByRole("button", { name: "Add task" }).click();
  const form = page.getByRole("form", { name: "Add a task" });
  await form.getByRole("textbox", { name: "Task title" }).fill(title);
  return form;
}

async function captureTask(page: Page, title: string) {
  const form = await openCapture(page, title);
  await form.getByRole("button", { name: "Add task" }).click();
  await form.getByRole("button", { name: "Cancel" }).click();
}

async function captureUndatedTask(page: Page, title: string) {
  const form = await openCapture(page, title);
  await form.getByRole("button", { name: "Clear Date" }).click();
  await form.getByRole("button", { name: "Add task" }).click();
  await form.getByRole("button", { name: "Cancel" }).click();
}

async function leaveTaskOnYesterday(page: Page, title: string) {
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Yesterday" })).toBeVisible();
  await captureTask(page, title);
  await expect(taskCard(remaining(page), title)).toHaveCount(1);
  await page.getByRole("button", { name: "Jump to today" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
}

async function chooseMenuItem(page: Page, title: string, item: string) {
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test.describe("task timing on Today", () => {
  test.beforeEach(async ({ page }) => {
    await enterApp(page);
  });

  test("an unfinished task from yesterday waits in the row and moves to today", async ({
    page,
  }) => {
    const title = "E2E leftover errand";
    await leaveTaskOnYesterday(page, title);

    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await earlierToggle(page).click();
    await page.getByRole("button", { name: `Move ${title} to today` }).click();

    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect.poll(async () => (await storedTask(page, title))?.date).toBe(isoDaysFromToday(0));

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Move ${title} to today` })).toBeVisible();
    await expect.poll(async () => (await storedTask(page, title))?.date).toBe(isoDaysFromToday(-1));
  });

  test("letting an earlier task go skips it and takes it out of the row", async ({ page }) => {
    const title = "E2E let-go errand";
    await leaveTaskOnYesterday(page, title);

    await earlierToggle(page).click();
    await page.getByRole("button", { name: `Let ${title} go` }).click();

    await expect(page.getByRole("button", { name: `Let ${title} go` })).toHaveCount(0);
    await expect.poll(async () => (await storedTask(page, title))?.status).toBe("skip");
  });

  test("an earlier task can only be sent to today or later", async ({ page }) => {
    const title = "E2E pick-a-day errand";
    await leaveTaskOnYesterday(page, title);

    await earlierToggle(page).click();
    await page.getByRole("button", { name: `Pick a day for ${title}` }).click();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(page.getByRole("button", { name: "15", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: "Today", exact: true }).click();

    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect.poll(async () => (await storedTask(page, title))?.date).toBe(isoDaysFromToday(0));
  });

  test("all earlier tasks move to today at once and undo sends them back", async ({ page }) => {
    const titles = ["E2E first leftover", "E2E second leftover"];
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Yesterday" })).toBeVisible();
    for (const title of titles) await captureTask(page, title);
    await page.getByRole("button", { name: "Jump to today" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

    await earlierToggle(page).click();
    await page.getByRole("button", { name: "All to today" }).click();
    for (const title of titles) await expect(taskCard(remaining(page), title)).toHaveCount(1);

    await page.getByRole("button", { name: "Undo" }).click();
    for (const title of titles) {
      await expect(taskCard(remaining(page), title)).toHaveCount(0);
      await expect
        .poll(async () => (await storedTask(page, title))?.date)
        .toBe(isoDaysFromToday(-1));
    }
  });

  test("undo leaves a task alone once it has been ticked done", async ({ page }) => {
    const title = "E2E ticked-first errand";
    await captureUndatedTask(page, title);
    await unscheduledToggle(page).click();
    await page.getByRole("button", { name: `Schedule ${title} for today` }).click();
    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect.poll(async () => (await storedTask(page, title))?.status).toBe("todo");

    await page.getByRole("button", { name: `Mark ${title} done` }).click();
    await expect.poll(async () => (await storedTask(page, title))?.status).toBe("done");
    await page.getByRole("button", { name: "Undo" }).click();

    await expect
      .poll(async () => await storedTask(page, title))
      .toMatchObject({ date: isoDaysFromToday(0), status: "done" });
  });

  test("a task added for another day offers a way to view that day", async ({ page }) => {
    const title = "E2E capture for today";
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Tomorrow" })).toBeVisible();
    const form = await openCapture(page, title);
    await form.getByText("Date", { exact: true }).locator("..").getByRole("button").first().click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await form.getByRole("button", { name: "Add task" }).click();

    const toast = page.getByRole("status").filter({ hasText: "to today" });
    await toast.getByRole("button", { name: "View" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect(toast).toHaveCount(0);
  });

  test("a task added with no date sits under Unscheduled until it is scheduled", async ({
    page,
  }) => {
    const title = "E2E someday errand";
    await captureUndatedTask(page, title);

    await expect(page.getByRole("status").filter({ hasText: "to Unscheduled" })).toBeVisible();
    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await expect
      .poll(async () => await storedTask(page, title))
      .toMatchObject({ date: null, time: null, status: "open" });

    await unscheduledToggle(page).click();
    await page.getByRole("button", { name: `Schedule ${title} for today` }).click();

    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect
      .poll(async () => await storedTask(page, title))
      .toMatchObject({ date: isoDaysFromToday(0), time: null, status: "todo" });
  });

  test("the task menu unschedules a task and undo brings it back", async ({ page }) => {
    const title = "E2E menu errand";
    await captureTask(page, title);
    await expect(taskCard(remaining(page), title)).toHaveCount(1);

    await chooseMenuItem(page, title, "Unschedule");
    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await expect.poll(async () => (await storedTask(page, title))?.date).toBeNull();

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(taskCard(remaining(page), title)).toHaveCount(1);
    await expect
      .poll(async () => await storedTask(page, title))
      .toMatchObject({ date: isoDaysFromToday(0), status: "todo" });
  });

  test("the task menu moves a task to tomorrow", async ({ page }) => {
    const title = "E2E tomorrow errand";
    await captureTask(page, title);

    await chooseMenuItem(page, title, "Move to…");
    await page
      .getByRole("dialog", { name: "Move to a day" })
      .getByRole("button", { name: "Tomorrow" })
      .click();

    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await expect.poll(async () => (await storedTask(page, title))?.date).toBe(isoDaysFromToday(1));
  });

  test("the move dialog sends a task a week or a month out", async ({ page }) => {
    const title = "E2E later errand";
    await captureTask(page, title);

    await chooseMenuItem(page, title, "Move to…");
    const dialog = page.getByRole("dialog", { name: "Move to a day" });
    await expect(dialog.getByRole("button", { name: "Tomorrow" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Next month" })).toBeVisible();
    await dialog.getByRole("button", { name: "Next week" }).click();

    await expect(taskCard(remaining(page), title)).toHaveCount(0);
    await expect.poll(async () => (await storedTask(page, title))?.date).toBe(isoDaysFromToday(7));
  });

  test("a daily habit task cannot be moved or unscheduled from its menu", async ({ page }) => {
    await page.getByRole("button", { name: `Actions for ${DAILY_HABIT}` }).click();
    await expect(page.getByRole("menuitem", { name: "Skip" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to…" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Unschedule" })).toHaveCount(0);
  });
});

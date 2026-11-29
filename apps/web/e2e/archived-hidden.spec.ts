import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";
import { readStoredRows } from "./helpers/stored-rows";

const HABIT = "Probe habit";
const GOAL = "Probe goal";
const TASK = "Probe task";

type StoredGoal = { name: string; status: string };
type StoredHabit = { name: string; archivedAt: string | null };

const taskCard = (page: Page, title: string) => page.locator("main .task-card", { hasText: title });

async function createHabit(page: Page): Promise<string> {
  await page.goto("/habits", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Add habit" }).click();
  await page.getByRole("textbox", { name: "Habit name" }).fill(HABIT);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);
  return page.url();
}

async function createGoalUnderCourage(page: Page): Promise<string> {
  await page.goto("/values", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Courage actions" }).click();
  await page.getByRole("menuitem", { name: "Add goal" }).click();
  await page.getByRole("textbox", { name: "Goal name" }).fill(GOAL);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/goals\/[^/]+$/);
  return page.url();
}

async function openPicker(page: Page, scope: Locator, label: string): Promise<Locator> {
  await scope.getByRole("button", { name: new RegExp(label) }).click();
  const listbox = page.getByRole("listbox");
  await expect(listbox.getByRole("option", { name: "None", exact: true })).toBeVisible();
  return listbox;
}

async function closePicker(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

async function pickOption(page: Page, scope: Locator, label: string, option: string) {
  const listbox = await openPicker(page, scope, label);
  await listbox.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

async function openCaptureForm(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Add task" }).click();
  const form = page.getByRole("form", { name: "Add a task" });
  await expect(form).toBeVisible();
  return form;
}

test("an archived goal and habit leave Today and the task pickers, and stay on their archive path", async ({
  page,
}) => {
  await enterApp(page);
  const habitUrl = await createHabit(page);
  const goalUrl = await createGoalUnderCourage(page);

  await page.goto("/today", { waitUntil: "domcontentloaded" });
  await expect(taskCard(page, HABIT)).toBeVisible();
  const capture = await openCaptureForm(page);
  await capture.getByRole("textbox", { name: "Task title" }).fill(TASK);
  await pickOption(page, capture, "Value", "Courage");
  await pickOption(page, capture, "Goal", GOAL);
  const habitChoices = await openPicker(page, capture, "Habit");
  await expect(habitChoices.getByRole("option", { name: HABIT, exact: true })).toBeVisible();
  await closePicker(page);
  await capture.getByRole("button", { name: "Add task", exact: true }).click();
  await expect(taskCard(page, TASK)).toContainText(GOAL);

  await page.goto(goalUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Abandoned", exact: true }).click();
  await expect
    .poll(async () => {
      const goals = await readStoredRows<StoredGoal>(page, "goals");
      return goals.find((goal) => goal.name === GOAL)?.status;
    })
    .toBe("abandoned");

  await page.goto(habitUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await expect
    .poll(async () => {
      const habits = await readStoredRows<StoredHabit>(page, "habits");
      return habits.find((habit) => habit.name === HABIT)?.archivedAt ?? null;
    })
    .not.toBeNull();

  await page.goto("/today", { waitUntil: "domcontentloaded" });
  await expect(taskCard(page, TASK)).toBeVisible();
  await expect(taskCard(page, TASK)).toContainText("Courage");
  await expect(page.locator("main").getByText(GOAL)).toHaveCount(0);
  await expect(page.locator("main").getByText(HABIT)).toHaveCount(0);

  const recapture = await openCaptureForm(page);
  await pickOption(page, recapture, "Value", "Courage");
  const goalChoices = await openPicker(page, recapture, "Goal");
  await expect(goalChoices.getByRole("option", { name: GOAL, exact: true })).toHaveCount(0);
  await closePicker(page);
  const habitChoicesAfter = await openPicker(page, recapture, "Habit");
  await expect(habitChoicesAfter.getByRole("option", { name: "Drink water" })).toBeVisible();
  await expect(habitChoicesAfter.getByRole("option", { name: HABIT, exact: true })).toHaveCount(0);
  await closePicker(page);
  await recapture.getByRole("button", { name: "Cancel" }).click();

  await taskCard(page, TASK).locator(".task-card__body").click();
  const editor = page.getByRole("dialog", { name: "Edit task" });
  await expect(editor.getByRole("button", { name: /Goal/ })).toContainText(GOAL);
  const editorHabits = await openPicker(page, editor, "Habit");
  await expect(editorHabits.getByRole("option", { name: "Drink water" })).toBeVisible();
  await expect(editorHabits.getByRole("option", { name: HABIT, exact: true })).toHaveCount(0);
  await closePicker(page);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await page.goto("/habits", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: HABIT, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /Show archived/ }).click();
  await expect(page.getByRole("link", { name: HABIT, exact: true })).toBeVisible();

  await page.goto("/values", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: GOAL })).toHaveCount(0);
  await page.getByRole("button", { name: /Show closed/ }).click();
  await expect(page.getByRole("link", { name: GOAL })).toBeVisible();
});

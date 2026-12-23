import { expect, type Page } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";

const deck = "[data-brainwrite-scroll]";

test("the deck lives at /brainwrite and the retired feed route lands on it", async ({ page }) => {
  await enterApp(page);
  await page.goto("/scroll", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/brainwrite$/);
  await expect(page.getByRole("region", { name: "BrainWrite deck" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator("article").first()).toBeVisible();
});

test("a card's sheet opens on right-click and reaches your algorithms", async ({ page }) => {
  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  await expect(page.locator(deck)).toBeVisible({ timeout: 15_000 });

  await page.locator("article").first().click({ button: "right" });
  const sheet = page.getByRole("dialog", { name: "Card actions" });
  await expect(sheet).toBeVisible();

  await sheet.getByRole("button", { name: "Customize feed" }).click();
  await expect(page.getByRole("heading", { name: "Your algorithms" })).toBeVisible();

  await page.getByRole("button", { name: "Back to the feed" }).click();
  await expect(page.getByRole("heading", { name: "Your algorithms" })).toBeHidden();
  await expect(page.locator(deck)).toBeVisible();
});

test("the deck pages with the keyboard and logs nothing", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  const scroller = page.locator(deck);
  await expect(scroller).toBeVisible({ timeout: 15_000 });

  await scroller.focus();
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => scroller.evaluate((node) => node.scrollTop), { timeout: 5_000 })
    .toBeGreaterThan(0);
  // Only the slots around the current card exist; spacers stand in for the rest of the deck.
  expect(await scroller.locator("[data-index]").count()).toBeLessThanOrEqual(5);
  expect(errors).toEqual([]);
});

test("an excerpt shows its title and reveals the passage and its source on a tap", async ({
  page,
}) => {
  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  await expect(page.locator(deck)).toBeVisible({ timeout: 15_000 });

  // The deck seed is per-session, so narrow the feed to the type rather than hunt for a card.
  await page.getByRole("button", { name: "Edit algorithms" }).click();
  await page.getByRole("button", { name: "New algorithm" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Passages");
  await page.getByRole("button", { name: "Excerpts", exact: true }).click();
  await page.getByRole("button", { name: /^Save · \d+ cards?$/ }).click();
  await expect(page.locator(deck)).toBeVisible();

  const card = page.getByRole("article", { name: /, showing the (front|reveal)$/ }).first();
  const stage = card.locator("[data-brainwrite-flip]");
  // The bounce hints are aria-hidden too, so narrow to the turning card's own sides.
  const hidden = card.locator('[class*="backface"][aria-hidden="true"]');
  await expect(stage).toHaveAttribute("data-brainwrite-flip", "face");
  // The passage and its page reference sit on the back, withheld until the tap.
  await expect(hidden).toContainText(/p\. \d+/);

  await card.click();
  await expect(stage).toHaveAttribute("data-brainwrite-flip", "reveal");
  await expect(card).toHaveAttribute("aria-label", /, showing the reveal$/);
  await expect(hidden).not.toContainText(/p\. \d+/);
});

test("algorithms switch in one tap, save, delete with undo, and survive a reload", async ({
  page,
}) => {
  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  const bar = page.getByRole("group", { name: "Algorithm", exact: true });
  const nameInBar = (name: string) => bar.getByRole("button", { name, exact: true });
  await expect(nameInBar("Everything")).toHaveAttribute("aria-pressed", "true");

  await nameInBar("Quotes").click();
  await expect(nameInBar("Quotes")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-index="0"] article')).toContainText("Quote");

  await page.getByRole("button", { name: "Edit algorithms" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "New algorithm" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Save/ })).toBeDisabled();
  await page.getByRole("textbox", { name: "Name" }).fill("Good things");
  await page.getByRole("dialog").getByRole("button", { name: "Facts", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Save/ }).click();
  await expect(nameInBar("Good things")).toHaveAttribute("aria-pressed", "true");
  await expect(nameInBar("Good things")).toBeInViewport();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(nameInBar("Good things")).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Edit algorithms" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Good things/ })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete algorithm" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Good things/ })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /^Good things/ }),
  ).toBeVisible();
});

/** Shifts only the date: page.clock also fakes frames, which stalls route fades on a busy machine. */
async function startAtHour(page: Page, hour: number) {
  const shiftMs = new Date().setHours(hour, 0, 0, 0) - Date.now();
  await page.addInitScript((shift) => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + shift;
    window.Date = new Proxy(Date, {
      construct: (target, args) => Reflect.construct(target, args.length ? args : [Date.now()]),
    });
  }, shiftMs);
}

test("a morning algorithm is offered on Today and opens the feed on it", async ({ page }) => {
  await startAtHour(page, 9);
  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Edit algorithms" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Inspire/ })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Morning", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Save/ }).click();
  const bar = page.getByRole("group", { name: "Algorithm", exact: true });
  await bar.getByRole("button", { name: "Everything", exact: true }).click();

  await page.goto("/today", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("region", { name: "BrainWrite reminders" })
    .getByRole("button", { name: /^Inspire/ })
    .click();
  await expect(page).toHaveURL(/\/brainwrite$/);
  await expect(bar.getByRole("button", { name: "Inspire", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Escape in the command bar leaves an algorithm draft alone, and closing returns focus", async ({
  page,
}) => {
  await enterApp(page);
  await page.goto("/brainwrite", { waitUntil: "domcontentloaded" });
  const openSettings = page.getByRole("button", { name: "Edit algorithms" });
  await openSettings.click();
  await page.getByRole("dialog").getByRole("button", { name: "New algorithm" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Half written");

  await page.keyboard.press("Control+k");
  const commandBar = page.getByRole("dialog", { name: "Command bar" });
  await expect(commandBar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(commandBar).toHaveCount(0);
  await expect(name).toHaveValue("Half written");

  await name.focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Your algorithms" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(openSettings).toBeFocused();
});

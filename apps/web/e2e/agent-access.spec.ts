import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { enterApp } from "./helpers/app";

test("signed out, agent access asks you to sign in and offers no token", async ({ page }) => {
  await enterApp(page);
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Agent access (MCP)" })).toBeVisible();
  await expect(page.getByText("Sign in to connect agents to your VEGA account.")).toBeVisible();
  await expect(page.getByRole("button", { name: "New token" })).toHaveCount(0);
});

test("signed out, the consent page asks for sign-in and offers no decision", async ({ page }) => {
  await enterApp(page);
  await page.goto("/connect?request=unknown", { waitUntil: "domcontentloaded" });
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Connect an app to VEGA");
  await expect(heading).toHaveCount(1);
  await expect(heading).toBeFocused();
  await expect(page.getByText("Sign in to choose what this app may do.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Deny" })).toHaveCount(0);
});

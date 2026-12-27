import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";

const figures = (page: Page) => page.getByRole("region", { name: "Key figures" });

test("root redirects to the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("shows figures, work and activity as not available, with quick actions", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  for (const label of [
    "Registered patients", "Today's appointments", "OPD patients", "Waiting in queue",
    "Admitted patients", "Available beds", "Emergency cases",
  ]) {
    await expect(figures(page).getByText(label)).toBeVisible();
  }
  await expect(figures(page).getByText("Not available")).toHaveCount(7);
  await expect(figures(page)).not.toContainText(/\d/);
  await expect(page.getByRole("row")).toHaveCount(0);
  // This account holds no role, so it is offered no hospital.
  await expect(page.locator("header").first()).toContainText("No branch yet");

  const actions = {
    "Book appointment": "/appointments",
    "Patient queue": "/appointments/queue",
    "Admit patient": "/ipd",
    "Emergency case": "/emergency",
    "Lab order": "/laboratory",
    "New bill": "/billing",
  };
  for (const [name, href] of Object.entries(actions)) {
    await expect(page.getByRole("link", { name })).toHaveAttribute("href", href);
  }
});

test.describe("with two branches", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the selector offers only those two and remembers the choice", async ({ page }) => {
    await signIn(page, "TWOBRANCH");
    const selector = page.getByRole("button", { name: /^Hospital and branch/ });
    const before = await selector.getAttribute("aria-label");
    await selector.click();
    const options = page.getByRole("menuitemradio");
    await expect(options).toHaveCount(2);
    await options.and(page.locator('[aria-checked="false"]')).click();
    await expect(selector).not.toHaveAttribute("aria-label", before!);
    const after = await selector.getAttribute("aria-label");
    await page.reload();
    await expect(selector).toHaveAttribute("aria-label", after!);
  });
});

test("patient search opens with Ctrl+K, and refuses a role without patient access", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Register patient" })).toHaveAttribute("href", "/patients");
  await expect(page.getByRole("button", { name: "Search patients" })).toBeVisible();
  const dialog = page.getByRole("dialog");
  // Retried because the shortcut is attached only once the page has hydrated.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();

  await dialog.getByRole("combobox").fill("Asha");
  await expect(dialog.getByText("Your role does not open patient records.")).toBeVisible();
  await expect(dialog.getByRole("option")).toHaveCount(0);
});

test("the bell shows only real work; the profile shows who is signed in", async ({ page }) => {
  await page.goto("/dashboard");
  // This account holds no role, so nothing can wait for it.
  await page.getByRole("button", { name: "Notifications, 0 waiting" }).click();
  await expect(page.getByRole("menu")).toContainText("Waiting for you");
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "User profile" }).click();
  await expect(page.getByRole("menu")).toContainText("Test STAFF");
});

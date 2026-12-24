import { expect, test, type Page } from "@playwright/test";

const figures = (page: Page) => page.getByRole("region", { name: "Key figures" });

test("root redirects to the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("shows labelled demo figures, work, activity and quick actions", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("Fictional demonstration data")).toBeVisible();

  for (const label of [
    "Registered patients", "Today's appointments", "OPD patients",
    "Admitted patients", "Available beds", "Emergency cases",
  ]) {
    await expect(figures(page).getByText(label)).toBeVisible();
  }
  await expect(figures(page).getByText("12,480")).toBeVisible();
  await expect(page.getByText("Pending department work: 69")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(6); // header and five activities

  const actions = {
    "Register patient": "/patients",
    "Book appointment": "/appointments",
    "Admit patient": "/ipd",
    "Emergency case": "/emergency",
    "Lab order": "/laboratory",
    "New bill": "/billing",
  };
  for (const [name, href] of Object.entries(actions)) {
    await expect(page.getByRole("link", { name })).toHaveAttribute("href", href);
  }
});

test("switching branch changes the figures and survives a reload", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^Hospital and branch/ }).click();
  await page.getByRole("menuitemradio", { name: "City Centre" }).click();
  await expect(figures(page).getByText("6,890")).toBeVisible();
  await page.reload();
  await expect(figures(page).getByText("6,890")).toBeVisible();
});

test("patient search opens with Ctrl+K and finds a demo patient", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: "Search patients" })).toBeVisible();
  const dialog = page.getByRole("dialog");
  // Retried because the shortcut is attached only once the page has hydrated.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();

  await dialog.getByRole("combobox").fill("DEMO-000102");
  await dialog.getByRole("option", { name: /Ravi Example/ }).click();
  await expect(dialog.getByRole("status")).toContainText("IPD, Cardiology");

  await dialog.getByRole("combobox").fill("nobody");
  await expect(dialog.getByText("No demo patient matches.")).toBeVisible();
});

test("notifications can be marked read; the profile says nobody is signed in", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Notifications, 3 unread" }).click();
  await page.getByRole("menuitem", { name: "Mark all as read" }).click();
  await expect(page.getByRole("button", { name: "Notifications, 0 unread" })).toBeVisible();

  await page.getByRole("button", { name: "User profile" }).click();
  await expect(page.getByRole("menu")).toContainText("Not signed in");
});

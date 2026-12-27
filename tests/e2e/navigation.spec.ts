import { expect, test, type Page } from "@playwright/test";

// Written out on purpose: an accidental change to the navigation must fail here.
const sections = [
  ["Dashboard", "dashboard"], ["My Work", "my-work"], ["Patient Management", "patients"],
  ["Appointments", "appointments"], ["OPD", "opd"], ["IPD", "ipd"], ["Emergency", "emergency"],
  ["Clinical Management", "clinical"], ["Operation Theatre", "operation-theatre"], ["ICU", "icu"],
  ["Laboratory", "laboratory"], ["Radiology", "radiology"], ["Pharmacy", "pharmacy"],
  ["Billing", "billing"], ["Insurance", "insurance"], ["Hospital Operations", "operations"],
  ["Departments", "departments"], ["Reports", "reports"], ["Administration", "administration"],
  ["Settings", "settings"],
] as const;

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const sidebar = (page: Page) => page.locator('[data-slot="sidebar"][data-state]');

test("all 20 sidebar items open their page", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(nav(page).getByRole("link")).toHaveCount(sections.length);

  for (const [title, slug] of sections) {
    const link = nav(page).getByRole("link", { name: title, exact: true });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/${slug}$`));
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    // Built screens tell this account, which holds no role, what it cannot open.
    const own: Record<string, string> = { patients: "No access for your role", "my-work": "Your role has no queue or appointments to show." };
    const notBuilt = ["operation-theatre", "departments", "reports", "administration", "settings"];
    if (slug !== "dashboard") await expect(page.getByText(own[slug] ?? (notBuilt.includes(slug) ? "Not implemented" : "Access denied"), { exact: true }).first()).toBeVisible();
  }
});

test("an unknown address shows the not-found page", async ({ page }) => {
  const response = await page.goto("/no-such-section");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test.describe("sidebar", () => {
  test("desktop: collapses, and the choice survives a reload", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard");
    await expect(sidebar(page)).toHaveAttribute("data-state", "expanded");
    await expect(async () => {
      await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
      await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed", { timeout: 1000 });
    }).toPass();
    await page.reload();
    await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");
  });

  test("tablet: starts as an icon rail", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1000 });
    await page.goto("/dashboard");
    await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");
  });

  test("mobile: opens as a drawer and closes after navigating", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/dashboard");
    await expect(nav(page)).toBeHidden();
    const drawer = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
      await expect(drawer).toBeVisible({ timeout: 1000 });
    }).toPass();
    await drawer.getByRole("link", { name: "Laboratory" }).click();
    await expect(page).toHaveURL(/\/laboratory$/);
    await expect(drawer).toBeHidden();
  });
});

import { expect, test, type Page } from "@playwright/test";

import { account, signInAndEnrol } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const main = (page: Page) => page.getByRole("main");

/** Follows every link the given pages offer and expects each to open a real page. */
async function checkLinks(page: Page, starts: string[]) {
  const links = new Set<string>(starts);
  for (const start of starts) {
    await page.goto(start);
    for (const href of await main(page).locator("a[href^='/']").evaluateAll((all) => all.map((a) => a.getAttribute("href")!))) {
      links.add(href);
    }
  }
  // One of each kind of address is enough; 100 departments share one page.
  const kinds = new Map([...links].map((l) => [l.replace(/[0-9a-f-]{36}/g, ":id"), l]));
  for (const href of kinds.values()) {
    await page.goto(href);
    await expect(main(page).getByRole("heading", { level: 1 }), href).toBeVisible();
    await expect(page.getByRole("heading", { name: "Page not found" }), href).toHaveCount(0);
  }
  return [...kinds.keys()];
}

test("the Super Admin moves from a branch to its departments and configures them", async ({ page }) => {
  test.slow(); // A long journey through many pages, run beside the other tests.
  await signInAndEnrol(page, account("SUPER"));
  await page.goto("/administration/organisation");
  await main(page).getByRole("link", { name: "City Centre", exact: true }).click();
  await expect(page).toHaveURL(/\/branches\/[0-9a-f-]{36}$/);
  await expect(heading(page, "City Centre")).toBeVisible();
  await expect(main(page)).toContainText("of 100 departments switched on");
  await expect(page.getByRole("list", { name: "Departments" }).getByRole("listitem")).toHaveCount(100);
  for (const card of ["Locations", "Teams", "Services", "Assigned users"]) {
    await expect(main(page).getByText(new RegExp(`^${card} \\(\\d+\\)$`))).toBeVisible();
  }
  const branchUrl = page.url();

  // Switching a department is per branch, and survives a reload.
  const off = page.getByRole("list", { name: "Departments" }).getByRole("listitem").filter({ hasText: "Switched off" }).first();
  const name = await off.getByRole("link").innerText();
  const row = page.getByRole("list", { name: "Departments" }).getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
  await row.getByRole("button", { name: "Switch on" }).click();
  await expect(row.getByRole("button", { name: "Switch off" })).toBeVisible();
  await page.reload();
  await expect(row.getByRole("button", { name: "Switch off" })).toBeVisible();
  await row.getByRole("button", { name: "Switch off" }).click();
  await expect(row.getByRole("button", { name: "Switch on" })).toBeVisible();

  await row.getByRole("link").click();
  await expect(heading(page, name)).toBeVisible();
  await main(page).getByRole("link", { name: "Back to City Centre" }).click();
  await expect(page).toHaveURL(branchUrl);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Departments", exact: true }).click();
  await expect(heading(page, "Departments")).toBeVisible();
  await expect(page.getByRole("list", { name: "Departments" }).getByRole("listitem")).toHaveCount(100);
  const branches = page.getByRole("navigation", { name: "Branches" });
  await branches.getByRole("link", { name: /Main Campus/ }).click();
  await expect(main(page).getByText("Departments of Main Campus")).toBeVisible();

  const kinds = await checkLinks(page, [
    "/administration", "/administration/organisation", "/departments", branchUrl,
    "/administration/users", "/administration/modules", "/administration/services", "/administration/routing",
  ]);
  expect(kinds).toEqual(expect.arrayContaining([
    "/administration/organisation/branches/:id", "/administration/departments/:id", "/administration/users/:id",
  ]));
});

test("a Hospital Admin cannot open another hospital's branch, and others get no management", async ({ browser }) => {
  const open = async () => (await browser.newContext()).newPage();
  const admin = await open();
  await signInAndEnrol(admin, account("ADMIN4"));
  await admin.goto("/administration/organisation");
  await expect(main(admin).getByRole("link", { name: "Main Campus", exact: true })).toHaveCount(0);
  await main(admin).getByRole("link", { name: "City Centre", exact: true }).click();
  await expect(heading(admin, "City Centre")).toBeVisible();

  // A route for their own branch: refused while wrong, added, then switched off.
  await admin.goto(`/administration/routing?branch=${process.env.E2E_CARD_BRANCH}`);
  await expect(admin.getByLabel("Branch", { exact: true })).not.toContainText("Main Campus");
  const routes = admin.getByRole("list", { name: "Routes" }).getByRole("listitem", { name: /^Route / });
  const before = await routes.count();
  await admin.getByLabel("When this is requested").selectOption({ label: "Operation theatre booking" });
  await admin.getByLabel("Priority", { exact: true }).selectOption("EMERGENCY");
  await admin.getByRole("button", { name: "Add route" }).click();
  await expect(main(admin).getByRole("alert")).toContainText("from 1 to 6 steps");
  await admin.getByLabel("Step 1 service").selectOption({ label: "Pre-anaesthesia assessment" });
  await admin.getByLabel("Step 1 due in minutes").fill("15");
  await admin.getByLabel("Step 2 service").selectOption({ label: "Operation theatre booking" });
  await admin.getByLabel("Step 2 waits for").selectOption({ label: "Step 1" });
  await admin.getByRole("button", { name: "Add route" }).click();
  await expect(main(admin).getByText("Route added.")).toBeVisible();
  const added = routes.filter({ hasText: "Emergency" });
  await expect(added).toContainText("within 15 minutes");
  await expect(added).toContainText("after Pre-anaesthesia assessment");
  if (process.env.SHOTS) await admin.screenshot({ path: `${process.env.SHOTS}/routing.png`, fullPage: true });
  await added.getByRole("button", { name: "Switch off" }).click();
  await expect(routes).toHaveCount(before);

  await admin.goto(`/administration/organisation/branches/${process.env.E2E_OTHER_BRANCH}`);
  await expect(admin.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await admin.goto(`/departments?branch=${process.env.E2E_OTHER_BRANCH}`);
  await expect(main(admin).getByText("Departments of City Centre")).toBeVisible();
  await expect(admin.getByRole("navigation", { name: "Branches" })).not.toContainText("Main Campus"); // Only the breadcrumb list, not the header switcher.

  const staff = await open();
  await staff.goto("/sign-in");
  await staff.getByLabel("Employee ID").fill(account("STAFF"));
  await staff.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await staff.getByRole("button", { name: "Sign in" }).click();
  await expect(staff).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await staff.goto("/departments");
  await expect(main(staff).getByText("Not implemented")).toBeVisible();
  await expect(staff.getByRole("list", { name: "Departments" })).toHaveCount(0);
  await staff.goto(`/administration/organisation/branches/${process.env.E2E_CARD_BRANCH}`);
  await expect(staff.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

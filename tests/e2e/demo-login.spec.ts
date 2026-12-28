import { expect, test } from "@playwright/test";

import { ROLES } from "../../src/modules/access/catalogue";
import { account, signIn, submitSignIn } from "./helpers";

// The copy started with HIMS_SECOND_FACTOR=off-demo-only. Employee ID and password are enough.
const keys = [...ROLES.filter((r) => r.isActive !== false).map((r) => `ROLE_${r.code}`), "HASAPP", "HASKEY"];

for (const key of keys) {
  test(`${key} signs in with Employee ID and password only`, async ({ page }) => {
    await signIn(page, key);
    await expect(page.getByText("Demo: two-step verification is off.")).toBeVisible();
    for (const path of ["/set-up-mfa", "/verify-passkey", "/sign-in/verify"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dashboard$/);
    }
  });
}

test("a wrong password is still refused", async ({ page }) => {
  await submitSignIn(page, account("ROLE_NURSE"), "not-the-password-1");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Employee ID or password is incorrect.");
});

test("a Super Admin opens staff logins in tabs of their own, and stays signed in", async ({ page, context }) => {
  await signIn(page, "ROLE_SUPER_ADMIN");
  const me = async (tab: typeof page) => {
    await tab.getByRole("button", { name: "User profile" }).click();
    const text = await tab.getByRole("menu").getByText("Employee ID").innerText();
    await tab.keyboard.press("Escape");
    return text.replace("Employee ID ", "");
  };
  const open = async (key: string) => {
    await page.goto(`/administration/users?q=${account(key)}`);
    const [tab] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: /^Open the login of/ }).click()]);
    await expect(tab).toHaveURL(/\/dashboard$/);
    await expect(tab.getByRole("note", { name: "Opened login" })).toContainText(account(key));
    return tab;
  };
  const desk = await open("ROLE_RECEPTIONIST"), quality = await open("ROLE_QUALITY_OFFICER");
  const who = async () => [await me(page), await me(desk), await me(quality)];
  const right = [account("ROLE_SUPER_ADMIN"), account("ROLE_RECEPTIONIST"), account("ROLE_QUALITY_OFFICER")];
  expect(await who()).toEqual(right);

  // All at once, several times: a shared cookie must never hand one tab the login of another.
  for (let i = 0; i < 3; i++) {
    await Promise.all([page, desk, quality].map((tab) => tab.reload()));
    for (const tab of [page, desk, quality]) await expect(tab.getByRole("button", { name: "User profile" })).toBeVisible();
    expect(await who()).toEqual(right);
  }

  // Work is saved in the staff member's name, also after moving between pages by link.
  await page.goto("/administration/users");
  await desk.getByRole("link", { name: "Patient Management" }).first().click();
  await expect(desk).toHaveURL(/\/patients$/);
  await desk.goto("/patients/feedback");
  await desk.getByLabel("About").selectOption({ index: 1 });
  await desk.getByLabel("What was said").fill("Written in an opened login (demo).");
  await desk.getByRole("button", { name: "Save", exact: true }).click();
  await expect(desk.getByRole("main").getByRole("status").first()).toContainText("CMP-");
  await page.goto(`/administration/audit?person=${account("ROLE_RECEPTIONIST")}&action=concern`);
  await expect(page.getByRole("table", { name: "Audit entries" })).toContainText(`login opened by Test Super Admin (${account("ROLE_SUPER_ADMIN")})`);

  // The library would change the Super Admin's own account from here, so account pages are closed.
  for (const path of ["/change-password", "/set-up-mfa", "/verify-passkey"]) {
    await desk.goto(path);
    await expect(desk, path).toHaveURL(/\/dashboard$/);
  }
  // A staff login cannot open another one.
  await quality.goto("/administration/users");
  await expect(quality.getByRole("button", { name: /^Open the login of/ })).toHaveCount(0);

  await desk.getByRole("button", { name: "Close this login" }).click();
  await expect(desk.getByRole("heading", { name: "This login is closed" })).toBeVisible();
  await page.reload();
  expect(await me(page)).toBe(right[0]);
  await quality.reload();
  expect(await me(quality)).toBe(right[2]);

  // Signing out ends every login opened from here.
  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await quality.goto("/dashboard");
  await expect(quality.getByRole("heading", { name: "This login is closed" })).toBeVisible();
});

test("nobody else can open a login, even knowing the ID of an open one", async ({ page, browser }) => {
  await signIn(page, "ROLE_SUPER_ADMIN");
  await page.goto(`/administration/users?q=${account("ROLE_NURSE")}`);
  const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("button", { name: /^Open the login of/ }).click()]);
  await expect(tab).toHaveURL(/\/dashboard$/);
  const id = await tab.evaluate(() => sessionStorage.getItem("hims-login"));
  const ask = (other: typeof page) => other.request.get("/api/notices", { headers: { "x-hims-login": id! } });
  expect((await ask(page)).status()).toBe(200);

  const context = await browser.newContext(), other = await context.newPage();
  expect((await ask(other)).status()).toBe(401);
  await signIn(other, "ROLE_HOSPITAL_ADMIN");
  expect((await ask(other)).status()).toBe(401);
  await other.goto("/administration/users");
  await expect(other.getByRole("list", { name: "Accounts" })).toBeVisible();
  await expect(other.getByRole("button", { name: /^Open the login of/ })).toHaveCount(0);
  await context.close();
});

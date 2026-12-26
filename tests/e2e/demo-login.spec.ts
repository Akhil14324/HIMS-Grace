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

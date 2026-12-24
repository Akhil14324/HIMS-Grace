import "dotenv/config";
import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Request } from "@playwright/test";
import { Client } from "pg";

import { account, password, signIn, submitSignIn, totp } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const openFromMenu = async (page: Page) => {
  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Emergency access" }).click();
  await expect(page).toHaveURL(/\/emergency-access$/);
};

test("a user without the permission gets no link and no page", async ({ page }) => {
  await signIn(page, "STAFF");
  await page.getByRole("button", { name: "User profile" }).click();
  await expect(page.getByRole("menuitem", { name: "Emergency access" })).toHaveCount(0);
  await page.goto("/emergency-access");
  await expect(page.getByRole("heading", { name: "Emergency access" })).toHaveCount(0);
  await expect(page.getByText(/not found|could not be found/i).first()).toBeVisible();
});

test("a doctor opens a record in an emergency and an administrator reviews it", async ({ browser }) => {
  const doctor = await (await browser.newContext()).newPage();
  await signIn(doctor, "DOCTOR");
  await openFromMenu(doctor);
  await expect(doctor.getByTestId("emergency-record")).toHaveCount(0);

  await doctor.getByLabel("Patient ID").fill("HSP-999999");
  await doctor.getByLabel("Reason").fill("Collapsed in outpatients, need allergies");
  await doctor.getByRole("button", { name: "Open record" }).click();
  await expect(doctor.getByRole("main").getByRole("alert")).toHaveText("No patient has that Patient ID.");

  await doctor.getByLabel("Patient ID").fill("HSP-000103");
  await doctor.getByLabel("Reason").fill("Collapsed in outpatients, need allergies");
  await doctor.getByRole("button", { name: "Open record" }).click();
  const record = doctor.getByTestId("emergency-record");
  await expect(record).toContainText("HSP-000103");
  await expect(record).toContainText("Allergies: not recorded");

  // An administrator must use two-step verification before reaching anything.
  const admin = await (await browser.newContext()).newPage();
  await submitSignIn(admin, account("HADMIN"));
  await expect(admin).toHaveURL(/\/set-up-mfa$/);
  await admin.getByLabel("Your password").fill(password());
  await admin.getByRole("button", { name: "Continue" }).click();
  await admin.getByLabel("Code from the app").fill(totp(await admin.getByTestId("totp-secret").innerText()));
  await admin.getByRole("button", { name: "Turn on two-step verification" }).click();
  await expect(admin).toHaveURL(/\/dashboard$/);

  await openFromMenu(admin);
  await expect(admin.getByLabel("Patient ID")).toHaveCount(0);
  const entry = admin.getByRole("listitem").filter({ hasText: account("DOCTOR") });
  await entry.getByRole("button", { name: "Justified", exact: true }).click();
  await expect(entry).toHaveCount(0);

  await record.getByRole("button", { name: "End access" }).click();
  await expect(record).toHaveCount(0);
});

/** Calls the server action directly, as an attacker would, with and without the right session. */
test("the server action itself refuses people without the permission", async ({ browser, baseURL }) => {
  const db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const reason = `Direct call check ${randomUUID()}`;
  const entries = async () => (await db.query("SELECT count(*)::int AS n FROM emergency_access WHERE reason = $1", [reason])).rows[0].n;

  const doctor = await (await browser.newContext()).newPage();
  await signIn(doctor, "DOCTOR2");
  await openFromMenu(doctor);
  await doctor.getByLabel("Patient ID").fill("HSP-000104");
  await doctor.getByLabel("Reason").fill(reason);
  const sent = doctor.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
  await doctor.getByRole("button", { name: "Open record" }).click();
  const original: Request = await sent;
  await expect(doctor.getByTestId("emergency-record")).toBeVisible();

  const replay = async (page: Page | null) => {
    const context = page ? page.context() : await browser.newContext();
    const headers = await original.allHeaders();
    delete headers.cookie;
    return context.request.post(original.url(), {
      headers: { ...headers, origin: baseURL! }, data: original.postDataBuffer()!, maxRedirects: 0,
    });
  };

  await doctor.getByRole("button", { name: "End access" }).click();
  await expect(doctor.getByTestId("emergency-record")).toHaveCount(0);

  await replay(null); // signed out
  const staff = await (await browser.newContext()).newPage();
  await signIn(staff, "STAFF");
  await replay(staff);
  expect(await entries()).toBe(1);

  await replay(doctor); // Control: the same call does work for someone allowed.
  expect(await entries()).toBe(2);

  // Revoking the role takes effect on the next request, without signing out.
  await db.query(`UPDATE user_role SET "revokedAt" = now() WHERE "userId" = (SELECT id FROM "user" WHERE "employeeId" = $1)`, [account("DOCTOR2")]);
  await doctor.goto("/emergency-access");
  await expect(doctor.getByRole("heading", { name: "Emergency access" })).toHaveCount(0);
  await replay(doctor);
  expect(await entries()).toBe(2);
  await db.end();
});

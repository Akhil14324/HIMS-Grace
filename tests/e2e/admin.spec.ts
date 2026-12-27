import { expect, test, type Page } from "@playwright/test";

import { account, enrol, password, signIn, signInAndEnrol, submitSignIn } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

test("people without the permission find no setup screens", async ({ page }) => {
  await signIn(page, "STAFF");
  await page.goto("/administration");
  await expect(page.getByText("Access denied")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Go to the dashboard" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link")).toHaveCount(1);
  for (const path of ["users", "organisation", "services"]) {
    await page.goto(`/administration/${path}`);
    await expect(page.getByText(/not found|could not be found/i).first()).toBeVisible();
  }
});

/** Calls the server action directly, as an attacker would. */
test("administration actions refuse people without the permission", async ({ browser, baseURL }) => {
  const admin = await (await browser.newContext()).newPage();
  await signInAndEnrol(admin, account("ADMIN3"));
  await admin.goto("/administration/users");
  const employeeId = `E2E-REPLAY-${Date.now()}`;
  await admin.getByLabel("Employee ID", { exact: true }).fill(employeeId);
  await admin.getByLabel("Full name").fill("Replay Person");
  const sent = admin.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
  await admin.getByRole("button", { name: "Create account" }).click();
  const original = await sent;
  await expect(admin.getByRole("status")).toContainText("One-time password");

  const replay = async (page: Page | null) => {
    const context = page ? page.context() : await browser.newContext();
    const headers = await original.allHeaders();
    delete headers.cookie;
    const body = original.postDataBuffer()!.toString("latin1").replace(employeeId, `${employeeId}-2`);
    const response = await context.request.post(original.url(), {
      headers: { ...headers, origin: baseURL! }, data: Buffer.from(body, "latin1"), maxRedirects: 0,
    });
    return response.text();
  };
  expect(await replay(null)).not.toContain("One-time password"); // signed out
  const staff = await (await browser.newContext()).newPage();
  await signIn(staff, "STAFF");
  expect(await replay(staff)).not.toContain("One-time password");
  expect(await replay(admin)).toContain("One-time password"); // Control: the replay itself works.

  // Filtered lists and saved changes survive a reload.
  await admin.goto("/administration/users?q=Replay+Person");
  await admin.reload();
  await expect(admin.getByRole("list", { name: "Accounts" })).toContainText(employeeId);
  await admin.goto("/administration/modules");
  await expect(admin.getByRole("heading", { name: "Functional modules (45)" }).or(admin.getByText("Functional modules (45)"))).toBeVisible();
});

test("a new doctor is onboarded by two administrators", async ({ browser }) => {
  const open = async () => (await browser.newContext()).newPage();
  const employeeId = `E2E-NEW-${Date.now()}`;

  const first: Page = await open();
  await signInAndEnrol(first, account("ADMIN1"));
  await first.goto("/administration/users");
  await first.getByLabel("Employee ID", { exact: true }).fill(employeeId);
  await first.getByLabel("Full name").fill("Test Newdoctor");
  await first.getByRole("button", { name: "Create account" }).click();
  const shown = first.getByRole("status");
  await expect(shown).toContainText("One-time password");
  const oneTime = (await shown.innerText()).match(/password: (\S+)/)![1];

  await first.getByRole("list", { name: "Accounts" }).getByRole("link", { name: "Test Newdoctor" }).first().click();
  await first.getByLabel("Role", { exact: true }).selectOption("DOCTOR");
  await first.getByLabel("Branch", { exact: true }).selectOption(process.env.E2E_CARD_BRANCH!);
  await first.getByLabel("Department", { exact: true }).selectOption(process.env.E2E_CARD!);
  await first.getByRole("button", { name: "Give role" }).click();
  await expect(first.getByRole("list", { name: "Roles" })).toContainText("waiting for approval");

  const second = await open();
  await signInAndEnrol(second, account("ADMIN2"));
  await second.goto("/administration/users");
  const request = second.getByRole("listitem").filter({ hasText: employeeId }).filter({ hasText: "Doctor ·" });
  await request.getByRole("button", { name: "Approve" }).click();
  await expect(request).toHaveCount(0);

  // The doctor must replace the one-time password, then set up two-step verification.
  const doctor = await open();
  await submitSignIn(doctor, employeeId, oneTime);
  await expect(doctor).toHaveURL(/\/change-password$/, { timeout: 15_000 });
  await doctor.getByLabel("Current password").fill(oneTime);
  await doctor.getByLabel(/^New password/).fill(password());
  await doctor.getByLabel("Repeat new password").fill(password());
  await doctor.getByRole("button", { name: /change password/i }).click();
  await expect(doctor).toHaveURL(/\/set-up-mfa$/, { timeout: 15_000 });
  await enrol(doctor);
});

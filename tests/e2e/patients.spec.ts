import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";

import { account, signIn, signInAndEnrol } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const letters = () => Array.from({ length: 8 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");

test("reception registers, is warned of duplicates, and asks for a merge an administrator approves", async ({ page, browser }) => {
  test.slow();
  const given = `Zz${letters()}`;
  const mobile = `9${randomInt(100_000_000, 999_999_999)}`;
  // Hospital management approves the seeded placeholder notice, once per test database.
  const admin = await (await browser.newContext()).newPage();
  await signInAndEnrol(admin, account("MERGEADMIN"));
  await admin.goto("/administration/consent");
  const notice = admin.locator('[data-slot="card"]').filter({ hasText: "Privacy notice · 0.1-draft" });
  const approve = notice.getByRole("button", { name: "Approve for use" });
  if (await approve.count()) await approve.click();
  await expect(notice).toContainText("In use");

  await signIn(page, "DESK");
  await page.getByRole("link", { name: "Register patient" }).click();
  await expect(page).toHaveURL(/\/patients\/new$/);

  const fill = async () => {
    await page.goto("/patients/new");
    await page.getByLabel("Given name", { exact: true }).fill(given);
    await page.getByLabel("Family name").fill("Testcase");
    await page.getByLabel("Sex").selectOption("FEMALE");
    await page.getByLabel("or age", { exact: true }).fill("9");
    await page.getByLabel("Mobile", { exact: true }).fill(mobile);
    await page.getByRole("button", { name: "Register patient" }).click();
  };
  await fill();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("guardian is required");
  // Nothing typed is lost when the server refuses.
  await expect(page.getByLabel("Given name", { exact: true })).toHaveValue(given);
  await page.getByLabel("Guardian name").fill("Meena Testcase");
  await page.getByLabel("Relationship", { exact: true }).fill("Mother");
  await page.getByLabel("Guardian phone").fill(mobile);
  await page.getByRole("button", { name: "Register patient" }).click();
  await expect(page.getByRole("status")).toContainText("Patient ID is HSP-");
  const keep = (await page.getByRole("status").innerText()).match(/HSP-\d+/)![0];

  await fill();
  await page.getByLabel("Guardian name").fill("Meena Testcase");
  await page.getByLabel("Relationship", { exact: true }).fill("Mother");
  await page.getByLabel("Guardian phone").fill(mobile);
  await page.getByRole("button", { name: "Register patient" }).click();
  await expect(page.getByRole("list", { name: "Possible duplicates" })).toContainText(keep);
  await page.getByLabel("If this is a different person, say why").fill("Made on purpose to test merging");
  await page.getByRole("button", { name: "Register anyway" }).click();
  await expect(page.getByRole("status")).toContainText("Patient ID is HSP-");

  await page.getByLabel("Allergic to").fill("Fictionomycin");
  await page.getByRole("button", { name: "Record allergy" }).click();
  await expect(page.getByText("Allergy recorded.")).toBeVisible();

  await page.getByLabel("Answer: Privacy notice").selectOption("GIVEN");
  await page.getByLabel("Answered by: Privacy notice").selectOption({ label: "Meena Testcase (Mother)" });
  await page.getByRole("button", { name: "Record", exact: true }).first().click();
  await expect(page.getByRole("list", { name: "Consent status" })).toContainText("Received");

  const profile = page.url().split("?")[0];
  await page.getByRole("link", { name: "Print ID card" }).click();
  const card = page.getByRole("region", { name: "Patient ID card" });
  await expect(card).toContainText(given);
  await expect(card).not.toContainText(mobile);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.goto(profile.replace("/patients/", "/print/patients/") + "/acknowledgement");
  const slip = page.getByRole("region", { name: "Registration acknowledgement" });
  await expect(slip).toContainText(given);
  await expect(slip).toContainText("HSP-");
  await expect(slip).toContainText("it is not a consent, a bill or a medical record");
  for (const private_ of ["Fictionomycin", mobile, "Meena", "Received", "Privacy notice"]) {
    await expect(slip).not.toContainText(private_);
  }
  await page.goto(profile);

  await page.getByRole("button", { name: "Search patients" }).click();
  await page.getByRole("dialog").getByRole("combobox").fill(keep);
  await page.getByRole("dialog").getByRole("option", { name: new RegExp(keep) }).click();
  await expect(page.getByText(`${keep} · female`)).toBeVisible();
  await page.goto(profile);

  await page.getByLabel("Patient ID to keep").fill(keep);
  await page.getByLabel("Why they are the same person").fill("Registered twice by mistake");
  await page.getByRole("button", { name: "Request merge" }).click();
  await expect(page.getByText("A Hospital Admin has to approve it.")).toBeVisible();
  await page.goto("/patients/merges");
  await expect(page.getByText("Access denied")).toBeVisible();

  await admin.goto("/patients");
  await admin.getByRole("link", { name: "Merge requests" }).click();
  const request = admin.locator('[data-slot="card"]').filter({ hasText: `into ${keep}` });
  await request.getByRole("button", { name: "Approve merge" }).click();
  await expect(request).toContainText("Merged");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Patient Management" }).click();
  await page.getByLabel("Patient ID, mobile or name").fill(keep);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Page 1" })).toContainText("1 patients");
  expect(page.url()).not.toContain(keep);
  await page.getByRole("table", { name: "Patients" }).getByRole("link", { name: keep }).click();
  await expect(page.getByText(/also HSP-/)).toBeVisible();
  await expect(page.getByText("Allergies and history: Allergies recorded")).toBeVisible();
});

test("people without patient access cannot open records or print views", async ({ page }) => {
  await signIn(page, "STAFF");
  const nowhere = "00000000-0000-7000-8000-000000000000";
  const paths = ["/patients/new", `/patients/${nowhere}`, "/patients/merges", "/administration/consent", `/print/patients/${nowhere}/card`];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByText("Access denied")).toBeVisible();
    await expect(page.getByText(/HSP-|Page not found/)).toHaveCount(0);
  }
  await page.context().clearCookies();
  await page.goto(`/print/patients/${nowhere}/card`);
  await expect(page).toHaveURL(/\/sign-in/);
});

const sidebar = (page: import("@playwright/test").Page) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Patient Management" });

test("reception works from the sidebar: list, filters, pages, profile and editing", async ({ page }) => {
  test.slow();
  await signIn(page, "DESK");
  await sidebar(page).click();
  await expect(sidebar(page)).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Not implemented")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Register Patient", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Merge requests" })).toHaveCount(0);

  const table = page.getByRole("table", { name: "Patients" });
  const summary = page.getByRole("status").filter({ hasText: "Page " });
  await page.getByLabel("Sex filter").selectOption("FEMALE");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("female");
  await expect(table.getByRole("cell", { name: "male", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear" }).click();

  // The test database keeps every earlier patient, so there is more than one page after a few runs.
  if (await page.getByRole("button", { name: "Next" }).isEnabled()) {
    const first = await table.getByRole("row").nth(1).innerText();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(summary).toContainText("Page 2 of");
    await expect(table.getByRole("row").nth(1)).not.toContainText(first);
    await page.getByRole("button", { name: "Previous" }).click();
    await expect(summary).toContainText("Page 1 of");
  }

  await page.getByLabel("Patient ID, mobile or name").fill("HSP-000101");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  // The earlier list stays on screen until the search has loaded.
  await expect(table.getByRole("row")).toHaveCount(2);
  await table.getByRole("link", { name: /Asha/ }).click();
  await expect(sidebar(page)).toHaveAttribute("aria-current", "page");
  await page.getByText(/^(Complete or correct|Correct) details$/).click();
  await expect(page.getByLabel("Reason for the change")).toBeVisible();
  await expect(page.getByRole("link", { name: "Print ID card" })).toBeVisible();
  await expect(page.getByText("Consent and privacy notice")).toBeVisible();
});

test("a Hospital Admin reaches patients and the merge queue from the sidebar, without editing", async ({ page }) => {
  await signInAndEnrol(page, account("LISTADMIN"));
  await sidebar(page).click();
  await expect(page.getByRole("link", { name: "Register Patient", exact: true })).toHaveCount(0);
  await page.getByRole("table", { name: "Patients" }).getByRole("row").nth(1).getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Details" }).or(page.getByText("Details", { exact: true }))).toBeVisible();
  await expect(page.getByText(/^Correct details$/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Print ID card" })).toHaveCount(0);
  await sidebar(page).click();
  await page.getByRole("link", { name: "Merge requests" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Merge requests" })).toBeVisible();
});

test("someone without patient access is told why, instead of being shown a placeholder", async ({ page }) => {
  await signIn(page, "ROLE_STORE_KEEPER");
  await sidebar(page).click();
  await expect(page.getByText("No access for your role")).toBeVisible();
  await expect(page.getByText("Not implemented")).toHaveCount(0);
});

test("the Super Admin opens patients and may register one", async ({ page }) => {
  await signInAndEnrol(page, account("LISTSUPER"));
  await sidebar(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("No access for your role")).toHaveCount(0);
  await page.goto("/patients/new");
  await expect(page.getByRole("button", { name: /^Register/ }).first()).toBeVisible();
});

test("a closed record and a missing one look the same", async ({ page }) => {
  await signIn(page, "DESK");
  const message = "This record does not exist, or your role does not open it.";
  await page.goto("/patients/00000000-0000-7000-8000-000000000000");
  await expect(page.getByText(message)).toBeVisible();
});

import { randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

import { account, signIn, signInAndEnrol } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const letters = () => Array.from({ length: 8 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");
const main = (page: Page) => page.getByRole("main");
const sidebar = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true });
const screens = (page: Page) => page.getByRole("navigation", { name: "Appointment screens" });

async function fitsWidth(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

async function register(page: Page) {
  const given = `Zz${letters()}`;
  await page.goto("/patients/new");
  await page.getByLabel("Given name", { exact: true }).fill(given);
  await page.getByLabel("Family name").fill("Testcase");
  await page.getByLabel("Sex").selectOption("FEMALE");
  await page.getByLabel("or age", { exact: true }).fill("41");
  await page.getByLabel("Mobile", { exact: true }).fill(`9${randomInt(100_000_000, 999_999_999)}`);
  await page.getByRole("button", { name: "Register patient" }).click();
  await expect(page.getByRole("status")).toContainText("Patient ID is HSP-");
  return { given, uhid: (await page.getByRole("status").innerText()).match(/HSP-\d+/)![0], url: page.url().split("?")[0] };
}

async function pick(page: Page, uhid: string, action: string) {
  await page.getByLabel("Find patient: Patient ID, name or mobile").fill(uhid);
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByRole("link", { name: `${action} ${uhid}` }).click();
}

test("availability, booking, check-in, queue and consultation, reached through the menus", async ({ browser }) => {
  test.setTimeout(240_000);
  const open = async () => {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(20_000); // So that a missing control is reported where it is.
    return page;
  };

  // An administrator sets the doctor's consultation times.
  const admin = await open();
  await signInAndEnrol(admin, account("OPDADMIN"));
  await sidebar(admin, "Appointments").click();
  await screens(admin).getByRole("link", { name: "Doctor availability" }).click();
  await admin.goto(`/appointments/availability?branch=${account("CARD_BRANCH")}`);
  await admin.getByLabel("Department", { exact: true }).selectOption(account("OPD"));
  const doctorId = account("OPDDOC_ID");
  await admin.getByLabel("Doctor", { exact: true }).selectOption(doctorId);
  for (const day of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) await admin.getByLabel(day).check();
  await admin.getByLabel("Starts").fill("00:00");
  await admin.getByLabel("Ends").fill("23:55");
  await admin.getByLabel("Appointment length (minutes)").fill("5");
  await admin.getByRole("button", { name: "Add consultation time" }).click();
  await expect(admin.getByText("Session added.")).toBeVisible();

  // Reception books for today and checks the patient in.
  const desk = await open();
  await signIn(desk, "OPDDESK");
  const patient = await register(desk);
  await desk.goto("/dashboard");
  await desk.getByRole("link", { name: "Book appointment" }).click();
  await expect(desk).toHaveURL(/\/appointments\/new$/);
  await pick(desk, patient.uhid, "Book for");
  await desk.getByLabel("Branch", { exact: true }).selectOption(account("CARD_BRANCH"));
  await desk.getByLabel("Department", { exact: true }).selectOption(account("OPD"));
  await desk.getByLabel("Doctor", { exact: true }).selectOption(doctorId);
  await desk.getByRole("button", { name: "Show free times" }).click();
  await desk.getByRole("group", { name: "Free times" }).getByRole("radio").first().check();
  await desk.getByLabel("Reason for the appointment").fill("Fictional review");
  await desk.getByRole("button", { name: "Book appointment" }).click();
  await expect(desk.getByRole("status")).toContainText("Booked.");
  const appointment = desk.url().split("?")[0];
  await desk.getByRole("button", { name: "Check in: patient has arrived" }).click();
  await expect(main(desk)).toContainText("The patient has arrived.");
  await expect(desk.getByRole("list", { name: "Appointment history" })).toContainText("Checked in");

  // The calendar, the patient's tabs and the walk-in screen all lead back to it.
  await sidebar(desk, "Appointments").click();
  for (const view of ["Day", "Week", "Table"]) {
    await desk.getByRole("navigation", { name: "Calendar view" }).getByRole("link", { name: view }).click();
    await expect(main(desk)).toContainText(patient.uhid);
  }
  await desk.goto(patient.url);
  await desk.getByRole("navigation", { name: "Patient sections" }).getByRole("link", { name: "Appointments" }).click();
  await expect(desk.getByRole("table", { name: "Appointment history" }).getByRole("link")).toHaveCount(1);
  await desk.getByRole("navigation", { name: "Patient sections" }).getByRole("link", { name: "Visits" }).click();
  await expect(desk.getByRole("table", { name: "Visit history" })).toContainText("Open");

  const walker = await register(desk);
  await sidebar(desk, "Appointments").click();
  await screens(desk).getByRole("link", { name: "Walk-in" }).click();
  await expect(desk).toHaveURL(/\/appointments\/walk-in$/);
  // Someone not yet registered can be registered from here.
  await desk.getByRole("link", { name: "Register the patient" }).click();
  await expect(desk.getByRole("heading", { level: 1, name: /register/i })).toBeVisible();
  await desk.goBack();
  await pick(desk, walker.uhid, "Walk-in for");
  await desk.getByLabel("Branch", { exact: true }).selectOption(account("CARD_BRANCH"));
  await desk.getByLabel("Department", { exact: true }).selectOption(account("OPD"));
  await desk.getByLabel("Doctor", { exact: true }).selectOption(doctorId);
  await desk.getByRole("button", { name: "Check in and issue token" }).click();
  await expect(desk.getByText(/^Checked in\. Token \S+, visit V\d/)).toBeVisible();
  await desk.getByRole("button", { name: "Check in and issue token" }).click();
  await expect(desk.getByText(/^Already in the queue/)).toBeVisible();
  // Reception may move a waiting place, but not set how urgent it is.
  await screens(desk).getByRole("link", { name: "Queue" }).click();
  await expect(desk.getByRole("row").filter({ hasText: walker.uhid })).toContainText("Waiting");
  const waiting = desk.getByRole("row").filter({ hasText: walker.uhid });
  await waiting.getByRole("button", { name: "Hold" }).click();
  await expect(waiting).toContainText("On hold");
  await waiting.getByRole("button", { name: "Back to waiting" }).click();
  await expect(waiting).toContainText("Waiting");
  await expect(waiting.getByRole("button", { name: "Set" })).toHaveCount(0);
  await expect(waiting.getByRole("textbox", { name: /^Reason for cancelling/ })).toBeVisible();

  // A nurse calls the patient, on a phone-sized screen.
  const nurse = await open();
  await signInAndEnrol(nurse, account("OPDNURSE"));
  await nurse.setViewportSize({ width: 375, height: 812 });
  await nurse.goto(`/appointments/queue?branch=${account("CARD_BRANCH")}`);
  const row = nurse.getByRole("row").filter({ hasText: patient.uhid });
  const token = (await row.getByRole("cell").first().innerText()).trim();
  await row.getByRole("button", { name: "Call" }).click();
  await expect(row).toContainText("Called");
  await fitsWidth(nurse);
  // Status and buttons are reachable without scrolling sideways, at phone, pane and desktop widths.
  for (const width of [375, 825, 1280]) {
    await nurse.setViewportSize({ width, height: 812 });
    await expect(row.getByRole("button", { name: "Recall" })).toBeInViewport({ ratio: 1 });
    await expect.poll(() => nurse.locator('[data-slot="table-container"]').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    if (process.env.SHOTS) await nurse.screenshot({ path: `${process.env.SHOTS}/queue-${width}.png` });
  }
  await nurse.setViewportSize({ width: 375, height: 812 });
  await nurse.goto(`/appointments/queue/display?departmentId=${account("OPD")}`);
  await expect(nurse.getByRole("list", { name: "Now called" })).toContainText(token);
  await expect(main(nurse)).not.toContainText(patient.given);

  // The doctor starts and completes the consultation from My Work.
  const doctor = await open();
  await signInAndEnrol(doctor, account("OPDDOC"));
  await sidebar(doctor, "My Work").click();
  await doctor.getByRole("table", { name: "Open encounters" }).getByRole("row").filter({ hasText: patient.uhid }).getByRole("link").click();
  await doctor.getByRole("button", { name: "Start consultation" }).click();
  await expect(doctor.getByRole("button", { name: "Complete consultation" })).toBeVisible();
  // A complaint and a diagnosis are asked for before completing.
  await doctor.getByRole("button", { name: "Complete consultation" }).click();
  await expect(doctor.getByText("Before completing, write the chief complaint and at least one diagnosis.")).toBeVisible();
  await doctor.getByLabel("Chief complaint (required)").fill("Fictional review");
  await doctor.getByLabel("Diagnosis 1", { exact: true }).fill("Fictional finding");
  await doctor.getByRole("button", { name: "Save draft" }).click();
  await expect(doctor.getByText(/^Saved at \d\d:\d\d$/)).toBeVisible();
  await doctor.getByRole("button", { name: "Complete consultation" }).click();
  await expect(doctor.getByText("This encounter is closed and cannot be changed.")).toBeVisible();
  await doctor.getByRole("link", { name: /^Visit V/ }).click();
  await expect(main(doctor)).toContainText("Completed");
  await sidebar(doctor, "OPD").click();
  await doctor.getByRole("navigation", { name: "Which patients" }).getByRole("link", { name: "Completed" }).click();
  await expect(doctor.getByRole("table", { name: "Today's patients" })).toContainText(patient.uhid);

  // A colleague takes the walk-in over, with a reason, before seeing that patient (G6).
  const colleague = await open();
  await signInAndEnrol(colleague, account("OPDDOC2"));
  await colleague.goto(`/appointments/queue?branch=${account("CARD_BRANCH")}`);
  await colleague.getByRole("row").filter({ hasText: walker.uhid }).getByRole("link", { name: "Encounter" }).click();
  await expect(colleague.getByRole("button", { name: "Start consultation" })).toHaveCount(0);
  await colleague.getByText("Take over this patient").click();
  await colleague.getByLabel("Reason for taking over").fill("Covering a fictional colleague");
  await colleague.getByRole("button", { name: "Take over encounter" }).click();
  await expect(colleague.getByRole("button", { name: "Take over encounter" })).toHaveCount(0);
  await colleague.getByText("Status history").click();
  await expect(colleague.getByRole("list", { name: "Status history" })).toContainText("Taken over from Test OPDDOC: Covering a fictional colleague");
  await expect(colleague.getByRole("button", { name: "Start consultation" })).toBeVisible();

  // Previous, Next and Today move the calendar by the period on screen.
  await desk.goto("/appointments");
  const shown = desk.locator("#shown-period");
  for (const view of ["Day", "Week", "Table"]) {
    await desk.getByRole("link", { name: view, exact: true }).click();
    await expect(desk.locator('[aria-label="Calendar view"] [aria-current="page"]')).toHaveText(view);
    await expect(shown).toContainText("today");
    const now = await shown.innerText();
    await desk.getByRole("link", { name: "Next", exact: true }).click();
    await expect(shown).not.toContainText("today");
    await desk.getByRole("link", { name: "Previous", exact: true }).click();
    await expect(shown).toHaveText(now);
    await desk.getByRole("link", { name: "Previous", exact: true }).click();
    await expect(shown).not.toHaveText(now);
    await desk.getByRole("link", { name: "Today", exact: true }).click();
    await expect(shown).toHaveText(now);
  }

  // Unfinished work from earlier days has its own screen; everything above happened today.
  await screens(desk).getByRole("link", { name: "Earlier days" }).click();
  await expect(desk.getByRole("heading", { level: 1, name: "Earlier days" })).toBeVisible();
  await expect(main(desk)).not.toContainText(walker.uhid);

  await desk.setViewportSize({ width: 375, height: 812 });
  for (const path of [appointment, "/appointments", "/appointments?view=week", "/appointments/queue", "/appointments/earlier", patient.url, "/dashboard"]) {
    await desk.goto(path);
    await expect(desk.getByRole("heading", { level: 1 })).toBeVisible();
    await fitsWidth(desk);
  }
});

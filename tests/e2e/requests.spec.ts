import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";

import { account, signIn, signInAndEnrol } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const letters = () => Array.from({ length: 8 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");

test("a theatre booking goes to anaesthesia first, and the theatre task opens when the assessment is done", async ({ browser }) => {
  test.setTimeout(180_000);
  const open = async () => {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(20_000);
    return page;
  };

  // Reception registers a fictional patient and sends them to General Medicine.
  const desk = await open();
  await signIn(desk, "OPDDESK");
  await desk.goto("/patients/new");
  await desk.getByLabel("Given name", { exact: true }).fill(`Zz${letters()}`);
  await desk.getByLabel("Family name").fill("Testcase");
  await desk.getByLabel("Sex").selectOption("FEMALE");
  await desk.getByLabel("or age", { exact: true }).fill("52");
  await desk.getByLabel("Mobile", { exact: true }).fill(`9${randomInt(100_000_000, 999_999_999)}`);
  await desk.getByRole("button", { name: "Register patient" }).click();
  await expect(desk.getByRole("status")).toContainText("Patient ID is HSP-");
  const uhid = (await desk.getByRole("status").innerText()).match(/HSP-\d+/)![0];
  const record = desk.url().split("?")[0];
  await desk.goto("/appointments/walk-in");
  await desk.getByLabel("Find patient: Patient ID, name or mobile").fill(uhid);
  await desk.getByRole("button", { name: "Find" }).click();
  await desk.getByRole("link", { name: `Walk-in for ${uhid}` }).click();
  await desk.getByLabel("Branch", { exact: true }).selectOption(account("CARD_BRANCH"));
  await desk.getByLabel("Department", { exact: true }).selectOption(account("GENMED"));
  await desk.getByRole("button", { name: "Check in and issue token" }).click();
  await expect(desk.getByText(/^Checked in\. Token \S+, visit V\d/)).toBeVisible();

  // The doctor requests the booking from the encounter.
  const doctor = await open();
  await signInAndEnrol(doctor, account("GMDOC"));
  await doctor.goto(record + "?tab=visits");
  await doctor.getByRole("list", { name: "Encounter history" }).getByRole("link").click();
  await doctor.getByLabel("Find a test or service").fill("theatre booking");
  await doctor.getByRole("button", { name: "Add Operation theatre booking" }).click();
  await doctor.getByRole("button", { name: "Request service" }).click();
  await expect(doctor.getByText(/^Request SR\d\d-\d{7} raised/)).toBeVisible();
  const request = doctor.getByRole("list", { name: "Services requested" });
  await expect(request).toContainText("Pre-anaesthesia assessment");
  await expect(request).toContainText("Waiting on another task");
  if (process.env.SHOTS) await doctor.screenshot({ path: `${process.env.SHOTS}/encounter.png`, fullPage: true });

  // The theatre cannot start yet.
  const surgeon = await open();
  await signInAndEnrol(surgeon, account("SURGDOC"));
  await surgeon.goto(`/my-work?branch=${account("CARD_BRANCH")}`);
  const theatre = surgeon.getByRole("list", { name: "My department's tasks" }).getByRole("listitem", { name: /^Request SR/ }).filter({ hasText: uhid });
  await expect(theatre).toContainText("Waiting on another task");
  await expect(theatre.getByRole("button", { name: "Accept" })).toHaveCount(0);

  // Anaesthesia works through the assessment, on a phone-sized screen.
  const anaesthetist = await open();
  await signInAndEnrol(anaesthetist, account("ANAESDOC"));
  await anaesthetist.setViewportSize({ width: 375, height: 812 });
  await anaesthetist.goto(`/my-work?branch=${account("CARD_BRANCH")}`);
  const assessment = anaesthetist.getByRole("list", { name: "My department's tasks" }).getByRole("listitem", { name: /^Request SR/ }).filter({ hasText: uhid });
  await assessment.getByRole("button", { name: "Accept" }).click();
  await expect(assessment.getByRole("button", { name: "Start" })).toBeVisible();
  if (process.env.SHOTS) await assessment.screenshot({ path: `${process.env.SHOTS}/task-phone.png` });
  await assessment.getByRole("button", { name: "Start" }).click();
  await assessment.getByLabel("Outcome").fill("Fit for anaesthesia (fictional)");
  await assessment.getByRole("button", { name: "Complete" }).click();
  await expect(assessment).toHaveCount(0); // Nothing left for this department.
  await expect.poll(() => anaesthetist.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await surgeon.reload();
  await expect(theatre.getByRole("button", { name: "Accept" })).toBeVisible();

  // The finished assessment stays in the department's queue, with who did it and when.
  await anaesthetist.getByRole("link", { name: "Department queues" }).click();
  await anaesthetist.getByLabel("Status", { exact: true }).selectOption("completed");
  await anaesthetist.getByRole("button", { name: "Show" }).click();
  const done = anaesthetist.getByRole("list", { name: "Department queue" }).getByRole("listitem", { name: /^Request SR/ }).filter({ hasText: uhid });
  await expect(done).toContainText("Pending on: no one");
  await expect(done).toContainText("by Test ANAESDOC");

  // The doctor sees the progress on the patient's record.
  await doctor.goto(record + "?tab=requests");
  const history = doctor.getByRole("list", { name: "Service requests" });
  await expect(history).toContainText("Outcome: Fit for anaesthesia (fictional)");
  await expect(history).toContainText("Under way");
});

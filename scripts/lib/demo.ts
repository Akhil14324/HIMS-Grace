/**
 * FICTIONAL demonstration data. Accounts, roles, patients, consent, merges and emergency access go
 * through the application's services, so its rules apply. Past visits cannot (a service always acts
 * now), so they are written directly in the shape the services leave behind.
 * Each stage skips what is already there, so an interrupted run can be repeated.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { departmentCatalogue } from "../../prisma/department-catalogue";
import { loadFees, loadMasters } from "../../prisma/demo-masters";
import { departmentModules } from "../../prisma/demo-setup";
import { ADMIN_ROLES } from "../../src/modules/access/catalogue";
import type { AppointmentStatus, EncounterStatus, Prisma, Priority, QueueStatus, VisitStatus } from "../../src/generated/prisma/client";
import { loadActor, type Actor } from "../../src/modules/access/service";
import * as availability from "../../src/modules/appointments/availability";
import { addDays, localParts, weekdayOf, zonedTime } from "../../src/modules/appointments/policy";
import * as emergency from "../../src/modules/emergency-access/service";
import { demoHospitals } from "../../src/modules/organization/demo-data";
import * as org from "../../src/modules/organization/service";
import * as consent from "../../src/modules/patients/consent";
import * as merge from "../../src/modules/patients/merge";
import * as patients from "../../src/modules/patients/service";
import * as users from "../../src/modules/users/service";
import { getDb } from "../../src/server/db/client";
import { approveFromServer } from "./approve-admin";
import { createUser } from "./create-user";
import { careUnderWay } from "./demo-care";
import { operationsUnderWay } from "./demo-operations";
import { addRouting } from "./demo-routing";

const ZONE = "Asia/Kolkata";
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const SLOT = 20;
const SETUP = "DEMO-SETUP";
const PAST_DAYS = 45;
const FUTURE_DAYS = 21;
const hospitalCodes = demoHospitals.map((h) => h.branches[0].id.split("-")[0]);

/** The same numbers every run, so that a repeated run makes the same choices. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(from: readonly T[]) => from[Math.floor(next() * from.length)] };
}

/** Throws unless the database is prepared and holds nothing but this demonstration. */
export async function assertDemoOnly() {
  const db = getDb();
  if (!(await db.role.count()) || !(await db.module.count())) throw new Error("Run migrations and npm run db:bootstrap first.");
  if (await db.hospital.count({ where: { code: { notIn: hospitalCodes } } })) {
    throw new Error("This database has a hospital that is not a demonstration. Nothing was changed.");
  }
}

// ───── Places ─────

interface Branch { id: string; code: string; hospital: string; hospitalId: string; departments: Map<string, string> }

async function places(): Promise<Branch[]> {
  const db = getDb();
  const modules = new Map((await db.module.findMany({ select: { id: true, code: true } })).map((m) => [m.code, m.id]));
  const result: Branch[] = [];
  for (const [i, hospital] of demoHospitals.entries()) {
    const code = hospitalCodes[i];
    const { id: hospitalId } = await db.hospital.upsert({ where: { code }, update: {}, create: { code, name: hospital.name } });
    for (const branch of hospital.branches) {
      const { id } = await db.branch.upsert({
        where: { hospitalId_code: { hospitalId, code: branch.id } }, update: {},
        create: { hospitalId, code: branch.id, name: branch.name, timezone: ZONE },
      });
      await db.department.createMany({ skipDuplicates: true, data: departmentCatalogue.map(([dept, name, type]) =>
        ({ branchId: id, code: dept, name, type, isActive: dept in departmentModules })) });
      const departments = new Map((await db.department.findMany({ where: { branchId: id }, select: { id: true, code: true } })).map((d) => [d.code, d.id]));
      await db.departmentModule.createMany({ skipDuplicates: true, data: Object.entries(departmentModules).flatMap(([dept, list]) =>
        list.map((module) => ({ departmentId: departments.get(dept)!, moduleId: modules.get(module)! }))) });
      await db.location.createMany({ skipDuplicates: true, data: ([
        ["BLOCK-A", "Block A", "BUILDING"], ["GF", "Ground floor", "FLOOR"], ["REG-1", "Registration counter 1", "COUNTER"],
        ["REG-2", "Registration counter 2", "COUNTER"], ["ROOM-101", "Consultation room 101", "ROOM"],
        ["ROOM-102", "Consultation room 102", "ROOM"], ["WARD-1", "General ward", "WARD"],
      ] as const).map(([location, name, type]) => ({ branchId: id, code: location, name, type })) });
      result.push({ id, code: branch.id, hospital: hospital.name, hospitalId, departments });
    }
  }
  await addRouting(db);
  await loadMasters(db);
  return result;
}

// ───── Staff ─────

interface Person { id: string; actor: Actor; department?: string }
interface Staff { branch: Branch; admin: Actor; desks: Actor[]; doctors: Person[]; nurses: Person[]; others: Map<string, Person> }

const doctorNames = ["Dr Anita Demo", "Dr Rahul Demo", "Dr Kavya Demo", "Dr Imran Demo", "Dr Leela Demo", "Dr Thomas Demo"];
const clinics = ["GENMED", "GENMED", "CARD", "PAED", "GENSURG", "EMERG"];

async function staff(setup: Actor, branches: Branch[], showPassword?: (line: string) => void) {
  const db = getDb();
  /** Creates the account unless it exists. Clinical roles are approved by the second administrator. */
  async function account(employeeId: string, name: string, roleCode: string, branch: Branch, dept = "", approver?: Actor, show = false) {
    const found = await db.user.findUnique({ where: { employeeId }, select: { id: true } });
    let id = found?.id;
    if (!id) {
      const made = await users.createUser(setup, { employeeId, name, email: "" });
      id = made.id;
      // Shown at once, because it cannot be read back. The other accounts' passwords are known to nobody.
      if (show) showPassword?.(`  ${employeeId.padEnd(15)} ${made.password.padEnd(24)} ${roleCode}, ${branch.code}`);
    }
    if (!(await db.userRole.count({ where: { userId: id, revokedAt: null } }))) {
      await users.assignRole(setup, id, {
        roleCode, hospitalId: branch.hospitalId, branchId: branch.id, departmentId: dept ? branch.departments.get(dept)! : "",
      });
    }
    const pending = await db.userRole.findFirst({ where: { userId: id, pendingApproval: true, revokedAt: null }, select: { id: true } });
    if (pending && approver) await users.approveRole(approver, pending.id);
    // The demonstration's first administrators have nobody to approve them; the script does.
    else if (pending && ADMIN_ROLES.includes(roleCode)) await approveFromServer(db, pending.id);
    return { id, actor: await loadActor(id), department: dept ? branch.departments.get(dept)! : undefined };
  }

  const teams: Staff[] = [];
  for (const [i, branch] of branches.entries()) {
    const main = i === 0;
    const first = branches.findIndex((b) => b.hospitalId === branch.hospitalId) === i;
    const owner = branches.find((b) => b.hospitalId === branch.hospitalId)!;
    const tag = `DEMO${i + 1}`;
    const adminTag = `DEMO${branches.indexOf(owner) + 1}`;
    const admin = (await account(`${adminTag}-ADMIN`, "Hema Demo (administrator)", "HOSPITAL_ADMIN", owner, "", undefined, main)).actor;
    if (first) await account(`${tag}-REVIEWER`, "Dr Victor Demo (reviewer)", "CLINICAL_REVIEWER", branch, "", admin, main);
    const desks = [
      (await account(`${tag}-DESK1`, "Rekha Demo (reception)", "RECEPTIONIST", branch, "", admin, main)).actor,
      (await account(`${tag}-DESK2`, "Suresh Demo (reception)", "RECEPTIONIST", branch, "", admin)).actor,
    ];
    const doctors: Person[] = [];
    for (const [d, dept] of clinics.entries()) {
      doctors.push(await account(`${tag}-DOC${d + 1}`, doctorNames[d], "DOCTOR", branch, dept, admin, main && d < 2));
    }
    const nurses = [
      await account(`${tag}-NURSE1`, "Nisha Demo (nurse)", "NURSE", branch, "GENMED", admin, main),
      await account(`${tag}-NURSE2`, "Joseph Demo (nurse)", "NURSE", branch, "EMERG", admin),
    ];
    const others = new Map<string, Person>();
    for (const [suffix, name, role, dept] of [
      ["LAB", "Lata Demo (laboratory)", "LAB_TECHNICIAN", "LAB"], ["RAD", "Dr Rohan Demo (radiology)", "RADIOLOGIST", "RAD"],
      ["PHARM", "Farida Demo (pharmacy)", "PHARMACIST", "PHARM"], ["BILL", "Bala Demo (billing)", "BILLING_EXECUTIVE", ""],
      ["INS", "Indira Demo (insurance)", "INSURANCE_EXECUTIVE", ""], ["MGR", "Mohan Demo (manager)", "DEPARTMENT_MANAGER", "GENMED"],
      ["PATH", "Dr Pooja Demo (pathology)", "PATHOLOGIST", "LAB"], ["XRAY", "Ganesh Demo (X-ray)", "RADIOLOGY_TECHNICIAN", "RAD"],
      ["HEAD", "Harish Demo (billing head)", "BILLING_HEAD", ""], ["CASH", "Chandra Demo (cashier)", "CASHIER", ""], ["STORE", "Satish Demo (stores)", "STORE_KEEPER", ""],
      ["QUAL", "Kavita Demo (quality)", "QUALITY_OFFICER", ""], ["HR", "Hema Demo (HR)", "HR_EXECUTIVE", ""], ["ACC", "Ashok Demo (accounts)", "ACCOUNTANT", ""],
      ["ANAES", "Dr Arvind Demo (anaesthesia)", "DOCTOR", "ANAES"], ["NURSE3", "Reena Demo (nurse)", "NURSE", "GENMED"], ["NURSE4", "Sheela Demo (theatre nurse)", "NURSE", "GENSURG"],
    ]) others.set(suffix, await account(`${tag}-${suffix}`, name, role, branch, dept, admin, main));
    teams.push({ branch, admin, desks, doctors, nurses, others });
  }
  await loadFees(db);
  return teams;
}

/** Consultation times, one absence, token prefixes and a team per branch. */
async function rota({ branch, admin, doctors, nurses }: Staff, today: string) {
  const db = getDb();
  for (const [i, doctor] of doctors.entries()) {
    if (clinics[i] === "EMERG" || await db.doctorSchedule.count({ where: { userId: doctor.id } })) continue;
    const session = { departmentId: doctor.department!, providerId: doctor.id, weekdays: [1, 2, 3, 4, 5, 6, 0], breakStart: "", breakEnd: "", slotMinutes: SLOT };
    await availability.addSchedule(admin, { ...session, start: "09:00", end: "13:00", breakStart: "11:00", breakEnd: "11:20" });
    await availability.addSchedule(admin, { ...session, start: "15:00", end: "18:00" });
  }
  if (!(await db.doctorLeave.count({ where: { userId: doctors[1].id } }))) {
    await availability.addLeave(admin, { branchId: branch.id, providerId: doctors[1].id, fromDate: addDays(today, FUTURE_DAYS + 5), fromTime: "", toDate: addDays(today, FUTURE_DAYS + 9), toTime: "" });
  }
  for (const [dept, prefix] of [["GENMED", "GM"], ["CARD", "CA"], ["PAED", "PD"], ["GENSURG", "GS"], ["EMERG", "ER"]]) {
    await availability.saveQueueSetting(admin, { departmentId: branch.departments.get(dept)!, prefix, startNumber: 1 });
  }
  const departmentId = branch.departments.get("GENMED")!;
  if (!(await db.team.count({ where: { departmentId } }))) {
    const team = await org.createTeam(admin, { departmentId, code: "OPD-TEAM", name: "Outpatient team" });
    for (const person of [doctors[0], doctors[1], nurses[0]]) {
      const { employeeId } = await db.user.findUniqueOrThrow({ where: { id: person.id }, select: { employeeId: true } });
      await org.addTeamMember(admin, team.id, employeeId);
    }
  }
}

// ───── Patients ─────

const WOMEN = ["Asha", "Meena", "Farah", "Lakshmi", "Sunita", "Priya", "Deepa", "Gita", "Noor", "Mary", "Rukmini", "Shalini", "Tara", "Usha", "Vani", "Yamini", "Zoya", "Bhavna", "Chitra", "Esther"];
const MEN = ["Ravi", "Kiran", "Arjun", "Sanjay", "Imtiaz", "Joseph", "Mahesh", "Naveen", "Prakash", "Qasim", "Rajesh", "Sameer", "Tarun", "Umesh", "Vikram", "Waseem", "Ajay", "Bharat", "Charles", "Dinesh"];
/** Surnames that no real person would be mistaken for. */
const SURNAMES = ["Sample", "Example", "Testcase", "Placeholder", "Fictional", "Mockford", "Specimen", "Dummy", "Pretend", "Notreal", "Imaginary", "Madeup"];
const CONDITIONS = ["Type 2 diabetes (fictional)", "High blood pressure (fictional)", "Asthma (fictional)", "Underactive thyroid (fictional)", "Previous knee surgery (fictional)"];
const ALLERGIES = [["Penicillin", "Rash", "MODERATE"], ["Peanuts", "Swelling", "SEVERE"], ["Dust", "Sneezing", "MILD"], ["Sulfa drugs", "Hives", "MODERATE"]];
const blank = {
  temporary: false, givenName: "", familyName: "", sex: "", dateOfBirth: "", age: "", mobile: "", noMobileReason: "", email: "",
  addressLine: "", city: "", state: "", postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "",
  identifierType: "", identifierValue: "", duplicateReason: "",
};
/** Not real numbers: every one starts with five zeros. */
const phone = (n: number) => `00000${String(n).padStart(5, "0")}`;

interface Patient { id: string; child: boolean }

async function register(team: Staff, index: number, howMany: number): Promise<Patient[]> {
  const db = getDb();
  const own = { registeredBranchId: team.branch.id, status: { not: "TEMPORARY" as const }, patientMergesAsSource: { none: {} } };
  const have = await db.patient.count({ where: { registeredBranchId: team.branch.id } });
  const r = random(1000 + index);
  const total = WOMEN.length * SURNAMES.length;
  for (let i = 0; i < howMany; i++) {
    // Every given name and surname pair is used once across the branches.
    const n = (index * 150 + i) * 7 % (total * 2);
    const female = n % 2 === 0;
    const pair = Math.floor(n / 2);
    const givenName = (female ? WOMEN : MEN)[pair % WOMEN.length];
    const familyName = SURNAMES[Math.floor(pair / WOMEN.length)];
    const child = r.chance(0.18);
    const age = child ? 1 + r.below(16) : 19 + r.below(66);
    const [insured, allergic, condition, consenting, noAllergy] = [0.3, 0.25, 0.3, 0.6, 0.6].map((p) => r.chance(p));
    const [a, c, answer] = [r.pick(ALLERGIES), r.pick(CONDITIONS), r.chance(0.85) ? "GIVEN" : "DECLINED"];
    if (i < have) continue;
    const desk = team.desks[i % 2];
    const result = await patients.registerPatient(desk, {
      ...blank, givenName, familyName, sex: female ? "FEMALE" : "MALE", age: String(age), mobile: phone(index * 1000 + i + 1),
      addressLine: `${i + 1} Fictional Street`, city: "Demo City", state: "Demo State", postalCode: "000000",
      ...(child ? { guardianName: `Parent ${familyName}`, guardianRelationship: "Parent", guardianPhone: phone(index * 1000 + i + 500) } : {}),
      duplicateReason: "Demonstration data: a separate fictional person.",
    });
    if (!("patient" in result)) throw new Error("A demonstration patient was refused as a duplicate.");
    const { id } = result.patient;
    if (allergic) await patients.addAllergy(desk, id, { substance: a[0], reaction: a[1], severity: a[2] });
    else if (noAllergy) await patients.recordNoKnownAllergies(desk, id);
    if (condition && !child) await patients.addCondition(desk, id, c);
    if (insured) {
      await patients.addCoverage(desk, id, {
        payerName: r.pick(["Demo General Insurance", "Fictional Health Cover"]), tpaName: "Demo TPA", policyNumber: `DEMO-${index}-${i}`,
        relationship: child ? "Child" : "Self", validTo: "2030-03-31",
      });
    }
    if (consenting) {
      const guardian = child ? await db.patientContact.findFirst({ where: { patientId: id, isGuardian: true }, select: { id: true } }) : null;
      const who = { givenBy: child ? "GUARDIAN" : "PATIENT", contactId: guardian?.id ?? "", note: "" };
      await consent.recordConsent(desk, id, { purpose: "PRIVACY_NOTICE", status: "GIVEN", ...who });
      await consent.recordConsent(desk, id, { purpose: "TREATMENT", status: answer, ...who });
    }
  }
  const rows = await db.patient.findMany({ where: { ...own, mergedIntoId: null }, select: { id: true, dateOfBirth: true }, orderBy: { uhid: "asc" } });
  return rows.map((p) => {
    const child = !!p.dateOfBirth && p.dateOfBirth.getTime() > Date.now() - 18 * 365.25 * DAY;
    return { id: p.id, child };
  });
}

/** Wording that says what it is, drafted by one administrator and approved by another. */
async function wording(setup: Actor, admin: Actor) {
  const db = getDb();
  for (const [purpose, title, isNotice] of [
    ["PRIVACY_NOTICE", "Privacy notice", true], ["TREATMENT", "Consent to treatment", false],
    ["INSURANCE_SHARING", "Sharing details with insurers", false], ["COMMUNICATION", "Messages and reminders", false],
  ] as const) {
    if (!(await db.consentPolicy.count({ where: { purpose, version: "demo-1" } }))) {
      await consent.draftPolicy(setup, { purpose, version: "demo-1", title: `${title} (demo)`, isNotice, statement: "FICTIONAL WORDING for demonstration only. Not legal text, and not approved by any hospital." });
    }
    const draft = await db.consentPolicy.findFirst({ where: { purpose, version: "demo-1", approvedAt: null }, select: { id: true } });
    if (draft) await consent.changePolicy(admin, draft.id, "approve");
  }
}

// ───── Visits ─────

const REASONS = ["General check-up", "Fever", "Follow-up", "Blood pressure review", "Back pain", "Skin rash", "Report review", "Cough and cold"].map((r) => `${r} (demo)`);

type Outcome = "COMPLETED" | "CANCELLED" | "NO_SHOW" | "BOOKED" | "CONFIRMED" | "IN_PROGRESS" | "WAITING" | "CALLED" | "ON_HOLD";

/** Builds rows for one branch in memory, so that they are written in a few statements. */
class Journeys {
  appointments: Prisma.AppointmentCreateManyInput[] = [];
  appointmentEvents: Prisma.AppointmentEventCreateManyInput[] = [];
  visits: Prisma.VisitCreateManyInput[] = [];
  encounters: Prisma.EncounterCreateManyInput[] = [];
  encounterEvents: Prisma.EncounterEventCreateManyInput[] = [];
  queue: Prisma.QueueEntryCreateManyInput[] = [];
  private tokens = new Map<string, number>();

  constructor(private branchId: string, private deskId: string, private prefixes: Map<string, string>) {}

  add(input: { patientId: string; departmentId: string; doctorId: string; at: Date; outcome: Outcome; reason: string; walkIn?: boolean; emergency?: boolean; priority?: Priority }) {
    const { patientId, departmentId, doctorId, at, outcome } = input;
    const { branchId, deskId } = this;
    const now = new Date();
    const later = (minutes: number) => new Date(Math.min(at.getTime() + minutes * MINUTE, now.getTime()));
    const start = at;
    const booked = new Date(Math.min(at.getTime() - 3 * DAY, now.getTime() - 60 * MINUTE));
    let appointmentId: string | null = null;
    const arrives = !["CANCELLED", "NO_SHOW", "BOOKED", "CONFIRMED"].includes(outcome);
    if (!input.walkIn) {
      appointmentId = randomUUID();
      const steps: AppointmentStatus[] = outcome === "COMPLETED" ? ["CHECKED_IN", "IN_PROGRESS", "COMPLETED"]
        : outcome === "IN_PROGRESS" ? ["CHECKED_IN", "IN_PROGRESS"] : arrives ? ["CHECKED_IN"]
          : outcome === "BOOKED" ? [] : [outcome as AppointmentStatus];
      const status = steps.at(-1) ?? "BOOKED";
      const cancelReason = outcome === "CANCELLED" ? "Patient asked to cancel (demo)" : null;
      this.appointments.push({
        id: appointmentId, number: "", patientId, branchId, departmentId, providerId: doctorId, scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + SLOT * MINUTE), status, reason: input.reason, cancelReason, version: steps.length + 1,
        createdAt: booked, createdById: deskId, updatedById: deskId,
      });
      const event = { appointmentId, toStart: start };
      this.appointmentEvents.push({ ...event, toStatus: "BOOKED", actorId: deskId, occurredAt: booked });
      steps.forEach((to, i) => this.appointmentEvents.push({
        ...event, fromStatus: steps[i - 1] ?? "BOOKED", toStatus: to, actorId: to === "IN_PROGRESS" || to === "COMPLETED" ? doctorId : deskId, note: cancelReason,
        occurredAt: to === "CHECKED_IN" ? later(-10) : to === "IN_PROGRESS" ? later(0) : to === "COMPLETED" ? later(15) : to === "NO_SHOW" ? later(30) : new Date(booked.getTime() + 30 * MINUTE),
      }));
    }
    if (!arrives) return;

    const arrived = later(-10);
    const done = outcome === "COMPLETED";
    const seen = done || outcome === "IN_PROGRESS";
    const visitId = randomUUID();
    const encounterId = randomUUID();
    const place = { patientId, branchId, departmentId, providerId: doctorId, createdAt: arrived, createdById: deskId };
    const endedAt = done ? later(15) : null;
    const visitStatus: VisitStatus = done ? "CLOSED" : "OPEN";
    const encounterStatus: EncounterStatus = done ? "COMPLETED" : seen ? "IN_PROGRESS" : "PLANNED";
    this.visits.push({ ...place, id: visitId, visitNumber: "", type: input.emergency ? "EMERGENCY" : "OUTPATIENT", status: visitStatus, appointmentId, walkIn: !appointmentId, startedAt: arrived, endedAt, version: done ? 2 : 1 });
    this.encounters.push({ ...place, id: encounterId, encounterNumber: "", visitId, status: encounterStatus, startedAt: seen ? later(0) : arrived, endedAt, version: done ? 3 : seen ? 2 : 1 });
    this.encounterEvents.push({ encounterId, actorId: deskId, toStatus: "PLANNED", occurredAt: arrived });
    if (seen) this.encounterEvents.push({ encounterId, actorId: doctorId, fromStatus: "PLANNED", toStatus: "IN_PROGRESS", occurredAt: later(0) });
    if (done) this.encounterEvents.push({ encounterId, actorId: doctorId, fromStatus: "IN_PROGRESS", toStatus: "COMPLETED", occurredAt: later(15) });

    const { date } = localParts(at, ZONE);
    const key = departmentId + date;
    const tokenNumber = (this.tokens.get(key) ?? 0) + 1;
    this.tokens.set(key, tokenNumber);
    const status: QueueStatus = done ? "DONE" : outcome === "IN_PROGRESS" ? "IN_SERVICE" : outcome as QueueStatus;
    this.queue.push({
      ...place, visitId, encounterId, appointmentId, queueDate: new Date(`${date}T00:00:00Z`), tokenNumber, tokenPrefix: this.prefixes.get(departmentId)!,
      status, priority: input.priority ?? "ROUTINE", prioritySetById: input.priority ? doctorId : null, calledAt: seen || outcome === "CALLED" ? later(-1) : null, completedAt: endedAt,
    });
  }

  async save() {
    const numbers = async (tx: Prisma.TransactionClient, sequence: string, count: number) =>
      (await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval(${sequence}::regclass) AS n FROM generate_series(1, ${count}::int)`).map((r) => r.n);
    const number = (prefix: string, at: Date, n: bigint) => `${prefix}${String(at.getUTCFullYear()).slice(2)}-${String(n).padStart(7, "0")}`;
    await getDb().$transaction(async (tx) => {
      const a = await numbers(tx, "appointment_number_seq", this.appointments.length);
      const v = await numbers(tx, "visit_number_seq", this.visits.length);
      const e = await numbers(tx, "encounter_number_seq", this.encounters.length);
      await tx.appointment.createMany({ data: this.appointments.map((row, i) => ({ ...row, number: number("A", row.createdAt as Date, a[i]) })) });
      await tx.appointmentEvent.createMany({ data: this.appointmentEvents });
      await tx.visit.createMany({ data: this.visits.map((row, i) => ({ ...row, visitNumber: number("V", row.createdAt as Date, v[i]) })) });
      await tx.encounter.createMany({ data: this.encounters.map((row, i) => ({ ...row, encounterNumber: number("E", row.createdAt as Date, e[i]) })) });
      await tx.encounterEvent.createMany({ data: this.encounterEvents });
      await tx.queueEntry.createMany({ data: this.queue });
    }, { timeout: 120_000, maxWait: 30_000 });
  }
}

async function visits({ branch, desks, doctors }: Staff, index: number, people: Patient[]) {
  const db = getDb();
  if (await db.visit.count({ where: { branchId: branch.id } })) return;
  const r = random(2000 + index);
  const settings = await db.queueSetting.findMany({ where: { department: { branchId: branch.id } }, select: { departmentId: true, tokenPrefix: true } });
  const rows = new Journeys(branch.id, desks[0].userId, new Map(settings.map((s) => [s.departmentId, s.tokenPrefix])));
  const now = new Date();
  const today = localParts(now, ZONE).date;
  const midnight = zonedTime(today, 0, ZONE).getTime();
  // Session starts, in minutes after midnight, leaving out the break.
  const slots = [...Array(12).keys()].map((i) => 540 + i * SLOT).filter((m) => m !== 660).concat([...Array(9).keys()].map((i) => 900 + i * SLOT));

  for (let offset = -PAST_DAYS; offset <= FUTURE_DAYS; offset++) {
    const date = addDays(today, offset);
    if (weekdayOf(date) === 0 && offset !== 0) continue;
    // Each patient comes at most once a day.
    const free = [...people];
    const take = (children: boolean) => {
      const fits = free.map((p, i) => ({ p, i })).filter(({ p }) => p.child === children);
      return fits.length ? free.splice(r.pick(fits).i, 1)[0] : undefined;
    };
    for (const [d, doctor] of doctors.entries()) {
      const dept = clinics[d];
      const base = { departmentId: doctor.department!, doctorId: doctor.id };
      if (dept === "EMERG") {
        for (let i = 0; offset < 0 && i < (r.chance(0.5) ? 1 : 2); i++) {
          const p = take(false);
          if (p) rows.add({ ...base, patientId: p.id, at: zonedTime(date, 480 + i * 300 + r.below(200), ZONE), outcome: "COMPLETED", reason: "", walkIn: true, emergency: true, priority: "URGENT" });
        }
      } else {
        const wanted = offset === 0 ? 0.55 : offset < 0 ? 0.13 : offset < 8 ? 0.22 : 0.08;
        let active = false;
        for (const minute of slots.filter(() => r.chance(wanted))) {
          const at = zonedTime(date, minute, ZONE);
          const age = (now.getTime() - at.getTime()) / MINUTE; // Minutes since the booked time.
          let outcome: Outcome;
          if (age > 60 || offset < 0) outcome = r.chance(0.82) ? "COMPLETED" : r.chance(0.5) ? "CANCELLED" : "NO_SHOW";
          else if (age >= 0) { outcome = active ? "WAITING" : "IN_PROGRESS"; active = true; }
          else if (offset === 0 && age > -60) outcome = r.pick(["WAITING", "CALLED", "ON_HOLD"] as const);
          else outcome = r.chance(0.6) ? "BOOKED" : r.chance(0.85) ? "CONFIRMED" : "CANCELLED";
          const p = take(dept === "PAED");
          if (p) rows.add({ ...base, patientId: p.id, at, outcome, reason: r.pick(REASONS) });
        }
      }
      if (offset !== 0) continue;
      // Someone is always waiting, whatever the time of day this runs.
      for (const [i, outcome] of (["IN_PROGRESS", "CALLED", "WAITING", "WAITING"] as const).entries()) {
        if (outcome === "IN_PROGRESS" && dept !== "EMERG") continue;
        const p = take(dept === "PAED");
        const at = new Date(Math.max(now.getTime() - (45 - i * 10) * MINUTE, midnight + 11 * MINUTE));
        if (p) rows.add({ ...base, patientId: p.id, at, outcome, reason: "", walkIn: true, emergency: dept === "EMERG", priority: i === 1 ? "URGENT" : dept === "EMERG" && i === 0 ? "EMERGENCY" : undefined });
      }
    }
  }
  await rows.save();

  // Registered some time before the first thing that happened to them.
  const first = new Map<string, number>();
  for (const row of [...rows.appointments, ...rows.visits]) {
    const at = Math.min((row.createdAt as Date).getTime(), now.getTime());
    first.set(row.patientId, Math.min(first.get(row.patientId) ?? Infinity, at));
  }
  await db.$transaction([...first].map(([id, at]) => db.patient.update({ where: { id }, data: { createdAt: new Date(at - (1 + r.below(20)) * DAY) } })), { timeout: 120_000 });
}

// ───── Records that show the special screens ─────

async function special({ admin, desks, doctors, nurses }: Staff, index: number) {
  const db = getDb();
  const desk = desks[0];
  const branchId = desk.grants[0].branchId!;
  const uhidOf = async (id: string) => (await db.patient.findUniqueOrThrow({ where: { id }, select: { uhid: true } })).uhid;

  // Two people not yet identified.
  for (let have = await db.patient.count({ where: { registeredBranchId: branchId, status: "TEMPORARY" } }); have < 2; have++) {
    await patients.registerPatient(desk, { ...blank, temporary: true, givenName: "Unknown (demo)", sex: have ? "MALE" : "UNKNOWN" });
  }

  // Duplicate records: one merged, two waiting for the administrator.
  if (!(await db.patientMerge.count({ where: { source: { registeredBranchId: branchId } } }))) {
    for (const [i, name] of ["Asha", "Ravi", "Tara"].entries()) {
      const pair: string[] = [];
      for (const spelling of ["Duplicate", "Duplicat"]) {
        const made = await patients.registerPatient(desk, {
          ...blank, givenName: name, familyName: `${spelling}${"abc"[index]}`, sex: i === 1 ? "MALE" : "FEMALE", age: "41", mobile: phone(90000 + index * 10 + i),
          duplicateReason: "Demonstration data: a deliberate duplicate.",
        });
        if ("patient" in made) pair.push(made.patient.id);
      }
      await merge.requestMerge(desk, pair[1], await uhidOf(pair[0]), "Same fictional person registered twice (demo).");
      if (i === 0) {
        const request = await db.patientMerge.findFirstOrThrow({ where: { sourceId: pair[1] }, select: { id: true } });
        await merge.approveMerge(admin, request.id);
      }
    }
  }

  // Emergency access by staff with no care relationship: one reviewed, the rest waiting.
  if (!(await db.emergencyAccess.count({ where: { branchId } }))) {
    const people = await db.patient.findMany({ where: { registeredBranchId: branchId, status: "ACTIVE" }, orderBy: { uhid: "asc" }, take: 3, select: { uhid: true } });
    for (const [i, who] of [doctors[5], nurses[1], doctors[2]].entries()) {
      await emergency.invokeEmergencyAccess(await loadActor(who.id), people[i].uhid, "Patient arrived unconscious and history was needed (demo).");
    }
    const reviewed = await db.emergencyAccess.findFirstOrThrow({ where: { branchId }, orderBy: { startedAt: "asc" }, select: { id: true } });
    await emergency.reviewEmergencyAccess(admin, reviewed.id, "JUSTIFIED", "Reviewed for the demonstration.");
  }

  // Clinicians confirm some of what reception wrote down.
  if (!(await db.patientAllergy.count({ where: { verifiedAt: { not: null }, patient: { registeredBranchId: branchId } } }))) {
    const doctor = await loadActor(doctors[0].id);
    const entries = await db.patientAllergy.findMany({
      where: { status: "ACTIVE", patient: { mergedIntoId: null, registeredBranchId: branchId, visits: { some: { providerId: doctor.userId, startedAt: { gte: new Date(Date.now() - 25 * DAY) } } } } },
      select: { id: true, patientId: true }, take: 6,
    });
    for (const entry of entries) await patients.reviewClinicalEntry(doctor, entry.patientId, "allergy", entry.id, "verify");
  }
}

const PER_BRANCH = [90, 45, 45];

export async function loadDemo({ say = console.log as (line: string) => void, showPasswords = false } = {}) {
  await assertDemoOnly();
  const db = getDb();
  const today = localParts(new Date(), ZONE).date;

  // Acts as the first administrator, so that nothing is recorded as done by a real person. Its
  // password is thrown away, and it is switched off at the end.
  const existing = await db.user.findUnique({ where: { employeeId: SETUP }, select: { id: true } });
  if (existing) {
    await db.user.update({ where: { id: existing.id }, data: { status: "ACTIVE" } });
    // Its role was removed when the last run finished.
    const role = await db.role.findUniqueOrThrow({ where: { code: "SUPER_ADMIN" }, select: { id: true } });
    if (!(await db.userRole.count({ where: { userId: existing.id, roleId: role.id, revokedAt: null } }))) {
      await db.userRole.create({ data: { userId: existing.id, roleId: role.id } });
    }
  }
  const setupId = existing?.id ?? await createUser(db, {
    employeeId: SETUP, name: "Demo data loader (script)", password: randomBytes(32).toString("base64url"), role: { code: "SUPER_ADMIN", name: "Super Admin" },
  });
  try {
    const setup = await loadActor(setupId);
    say("1/5 Hospitals, branches and departments");
    const branches = await places();
    say("2/5 Staff");
    say(showPasswords
      ? "One-time passwords follow. Copy them now: they are not stored. Each person chooses a new one at first sign-in."
      : "Passwords are not shown. Reset the ones you need under Administration, Users.");
    const teams = await staff(setup, branches, showPasswords ? say : undefined);
    await wording(setup, teams[0].admin);
    for (const team of teams) await rota(team, today);
    // Branches side by side: far from the database, most of the time is spent waiting for it.
    await Promise.all(teams.map(async (team, i) => {
      say(`3/5 Patients of ${team.branch.code}`);
      const people = await register(team, i, PER_BRANCH[i]);
      say(`4/5 Appointments and visits of ${team.branch.code}`);
      await visits(team, i, people);
      say(`5/5 Merges, emergency access and checks of ${team.branch.code}`);
      await special(team, i);
    }));
    say("Departments: in-patients, tests, medicines, a surgery, staff, blood, quality, accounts and feedback");
    for (const [number, team] of teams.entries()) {
      const at = async (suffix: string) => loadActor(team.others.get(suffix)!.id);
      await careUnderWay({
        number, branch: team.branch, desk: await loadActor(team.desks[0].userId), physician: await loadActor(team.doctors[0].id), surgeon: await loadActor(team.doctors[4].id), nurse: await loadActor(team.nurses[0].id),
        anaesthetist: await at("ANAES"), technician: await at("LAB"), pathologist: await at("PATH"),
      });
      await operationsUnderWay({
        number, branch: team.branch, admin: await loadActor(team.admin.userId), desk: await loadActor(team.desks[0].userId), nurse: await loadActor(team.nurses[0].id), surgeon: await loadActor(team.doctors[4].id),
        technician: await at("LAB"), manager: await at("MGR"), head: await at("HEAD"), officer: await at("QUAL"), hr: await at("HR"), accountant: await at("ACC"),
      });
    }
  } finally {
    await db.userRole.updateMany({ where: { userId: setupId, revokedAt: null }, data: { revokedAt: new Date() } });
    await db.user.update({ where: { id: setupId }, data: { status: "DEACTIVATED" } });
  }
  say(`Done: ${await db.patient.count()} patients, ${await db.appointment.count()} appointments, ${await db.visit.count()} visits, ${await db.user.count()} accounts. All fictional.`);
}

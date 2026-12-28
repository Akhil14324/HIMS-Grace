/** Step 2g against a real database. Every patient is fictional and kept under a throwaway hospital. */
import "dotenv/config";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { ROLES } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor, type Actor } from "@/modules/access/service";
import * as availability from "@/modules/appointments/availability";
import { addDays, localParts } from "@/modules/appointments/policy";
import * as appointments from "@/modules/appointments/service";
import * as care from "@/modules/care/service";
import * as org from "@/modules/organization/service";
import * as patients from "@/modules/patients/service";
import { closeEarlier, listEarlier } from "@/modules/queue/earlier";
import * as queue from "@/modules/queue/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();
const ZONE = "Asia/Kolkata";
const today = localParts(new Date(), ZONE).date;
const tomorrow = addDays(today, 1);
const later = addDays(today, 2);
const short = () => randomUUID().slice(0, 6).toUpperCase();
const letters = () => Array.from({ length: 9 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");
const password = randomBytes(18).toString("base64url");

async function actor(code: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}) {
  const role = ROLES.find((r) => r.code === code)!;
  const id = await createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: `Test ${role.name}`, password,
    role: { code, name: role.name, ...place },
  });
  return loadActor(id);
}

async function hospital(root: Actor) {
  const h = await org.createHospital(root, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const b = await org.createBranch(root, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" });
  const gen = await org.createDepartment(root, { branchId: b.id, code: "GEN", name: "General", type: "CLINICAL" });
  const card = await org.createDepartment(root, { branchId: b.id, code: "CARD", name: "Cardiology", type: "CLINICAL" });
  const at = (departmentId: string) => ({ branchId: b.id, departmentId });
  return {
    hospitalId: h.id, branchId: b.id, gen: gen.id, card: card.id,
    desk: await actor("RECEPTIONIST", { branchId: b.id }),
    admin: await actor("HOSPITAL_ADMIN", { hospitalId: h.id }),
    doctor: await actor("DOCTOR", at(gen.id)),
    nurse: await actor("NURSE", at(gen.id)),
    cardiologist: await actor("DOCTOR", at(card.id)),
  };
}

let mine: Awaited<ReturnType<typeof hospital>>, theirs: typeof mine;
let root: Actor;

beforeAll(async () => {
  root = await actor("SUPER_ADMIN");
  mine = await hospital(root);
  theirs = await hospital(root);
  for (const [departmentId, providerId] of [[mine.gen, mine.doctor.userId], [mine.card, mine.cardiologist.userId]]) {
    await availability.addSchedule(mine.admin, {
      departmentId, providerId, weekdays: [0, 1, 2, 3, 4, 5, 6], start: "09:00", end: "13:00",
      breakStart: "11:00", breakEnd: "11:30", slotMinutes: 30,
    });
  }
}, 90_000);

async function patient() {
  const result = await patients.registerPatient(mine.desk, {
    temporary: false, givenName: letters(), familyName: letters(), sex: "FEMALE", dateOfBirth: "", age: "34",
    mobile: `9${randomInt(100_000_000, 999_999_999)}`, noMobileReason: "", email: "", addressLine: "", city: "", state: "",
    postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "", identifierType: "", identifierValue: "",
    duplicateReason: "",
  });
  if (!("patient" in result)) throw new Error("Unexpected duplicate warning");
  return result.patient.id;
}

const booking = (patientId: string, over: Partial<appointments.Booking> = {}): appointments.Booking => ({
  patientId, departmentId: mine.gen, providerId: mine.doctor.userId, date: tomorrow, time: "09:00",
  reason: "Test booking", followUpOfId: "", requestKey: randomUUID(), ...over,
});

/** An appointment for right now, which the booking screen would no longer offer. */
async function arrivingNow(patientId: string, departmentId = mine.gen, minutesLater = 0) {
  const start = new Date(Date.now() + minutesLater * 60_000);
  return (await db().appointment.create({ data: {
    number: `T-${randomUUID()}`, patientId, branchId: mine.branchId, departmentId,
    scheduledStart: start, scheduledEnd: new Date(start.getTime() + 60_000),
  } })).id;
}

const walkIn = (patientId: string, departmentId = mine.gen, who = mine.desk) =>
  queue.walkIn(who, { patientId, departmentId, providerId: "", type: "OUTPATIENT" });

const entry = (id: string) => db().queueEntry.findUniqueOrThrow({ where: { id } });

describe("doctor availability", () => {
  it("is configured by administrators, without overlapping sessions", async () => {
    const session = {
      departmentId: mine.gen, providerId: mine.doctor.userId, weekdays: [1], start: "12:00", end: "14:00",
      breakStart: "", breakEnd: "", slotMinutes: 15,
    };
    await expect(availability.addSchedule(mine.desk, session)).rejects.toThrow(AccessDenied);
    await expect(availability.addSchedule(theirs.admin, session)).rejects.toThrow(AccessDenied);
    await expect(availability.addSchedule(mine.admin, session)).rejects.toThrow(/overlaps/);
    await expect(availability.addSchedule(mine.admin, { ...session, providerId: mine.cardiologist.userId })).rejects.toThrow(/doctor of that department/);
  });

  it("offers the session's times without the break, and none during leave", async () => {
    const slots = () => availability.availableSlots(mine.desk, { departmentId: mine.card, providerId: mine.cardiologist.userId, date: later });
    expect((await slots()).map((s) => s.time)).toEqual(["09:00", "09:30", "10:00", "10:30", "11:30", "12:00", "12:30"]);
    await availability.addLeave(mine.admin, { branchId: mine.branchId, providerId: mine.cardiologist.userId, fromDate: later, fromTime: "09:00", toDate: later, toTime: "12:00" });
    expect((await slots()).map((s) => s.time)).toEqual(["12:00", "12:30"]);
  });
});

describe("appointments", () => {
  it("books once however often the form is sent, with history and audit", async () => {
    const id = await patient();
    const request = booking(id, { time: "09:00" });
    const [first, second] = await Promise.all([appointments.bookAppointment(mine.desk, request), appointments.bookAppointment(mine.desk, request)]);
    expect(second.id).toBe(first.id);
    expect(first.number).toMatch(/^A\d{2}-\d{7}$/);
    expect(await db().appointment.count({ where: { patientId: id } })).toBe(1);
    expect(await db().appointmentEvent.count({ where: { appointmentId: first.id } })).toBe(1);
    expect(await db().auditLog.count({ where: { action: "appointment.booked", entityId: first.id } })).toBe(1);
  });

  it("refuses a second booking of a doctor's or a patient's time, even at once", async () => {
    const [a, b] = [await patient(), await patient()];
    const results = await Promise.allSettled([a, b].map((p) => appointments.bookAppointment(mine.desk, booking(p, { time: "09:30" }))));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const winner = results[0].status === "fulfilled" ? a : b;
    await expect(appointments.bookAppointment(mine.desk, booking(winner, {
      time: "09:30", departmentId: mine.card, providerId: mine.cardiologist.userId,
    }))).rejects.toThrow(/already has appointment/);
    await expect(appointments.bookAppointment(mine.desk, booking(winner, { time: "11:00" }))).rejects.toThrow(/not free/);
    await expect(appointments.bookAppointment(mine.desk, booking(winner, { date: addDays(today, -1) }))).rejects.toThrow(Invalid);
  });

  it("reschedules, confirms, cancels and frees the time, keeping the history", async () => {
    const id = await patient();
    const { id: appointmentId } = await appointments.bookAppointment(mine.desk, booking(id, { time: "10:00" }));
    await appointments.confirmAppointment(mine.desk, appointmentId);
    await appointments.rescheduleAppointment(mine.desk, appointmentId, { providerId: mine.doctor.userId, date: tomorrow, time: "10:30", version: 2 });
    await expect(appointments.rescheduleAppointment(mine.desk, appointmentId, { providerId: mine.doctor.userId, date: tomorrow, time: "12:00", version: 1 }))
      .rejects.toThrow(/Someone else/);
    await appointments.cancelAppointment(mine.desk, appointmentId, "Patient asked");
    await expect(appointments.confirmAppointment(mine.desk, appointmentId)).rejects.toThrow(Invalid);
    const seen = await appointments.getAppointment(mine.desk, appointmentId);
    expect(seen!.events.map((e) => e.toStatus)).toEqual(["BOOKED", "CONFIRMED", "BOOKED", "CANCELLED"]);
    const free = await availability.availableSlots(mine.desk, { departmentId: mine.gen, providerId: mine.doctor.userId, date: tomorrow });
    expect(free.map((s) => s.time)).toContain("10:30");
    await expect(db().appointmentEvent.updateMany({ where: { appointmentId }, data: { note: "x" } })).rejects.toThrow();

    // A follow-up points back, and only to the same patient's appointment.
    await expect(appointments.bookAppointment(mine.desk, booking(await patient(), { time: "12:00", followUpOfId: appointmentId })))
      .rejects.toThrow(/same patient/);
    const followUp = await appointments.bookAppointment(mine.desk, booking(id, { time: "12:00", followUpOfId: appointmentId }));
    expect((await appointments.getAppointment(mine.desk, followUp.id))!.followUpOfId).toBe(appointmentId);
  });

  it("stays within the hospital and the role", async () => {
    const id = await patient();
    const { id: appointmentId } = await appointments.bookAppointment(mine.desk, booking(id, { date: later, time: "09:00" }));
    await expect(appointments.bookAppointment(mine.nurse, booking(id, { time: "12:30" }))).rejects.toThrow(AccessDenied);
    await expect(appointments.bookAppointment(theirs.desk, booking(id, { time: "12:30" }))).rejects.toThrow(AccessDenied);
    expect(await appointments.getAppointment(theirs.desk, appointmentId)).toBeNull();
    expect(await appointments.listAppointments(theirs.desk, { branchId: mine.branchId })).toEqual([]);
    await expect(appointments.cancelAppointment(theirs.desk, appointmentId, "x")).rejects.toThrow(Invalid);
    await expect(queue.checkIn(theirs.desk, appointmentId)).rejects.toThrow(Invalid);
    await expect(walkIn(id, mine.gen, theirs.desk)).rejects.toThrow(AccessDenied);
    await expect(appointments.listAppointments(await actor("STORE_KEEPER", { branchId: mine.branchId }))).rejects.toThrow(AccessDenied);
    // Another department does not see it; the department does, without the name unless booked with them (G5).
    expect(await appointments.getAppointment(mine.cardiologist, appointmentId)).toBeNull();
    expect((await appointments.getAppointment(mine.nurse, appointmentId))!.patient).toBeNull();
  });
});

describe("check-in and tokens", () => {
  it("makes one visit, encounter and token however often it is pressed", async () => {
    const id = await patient();
    const appointmentId = await arrivingNow(id);
    const tickets = await Promise.all(Array.from({ length: 5 }, () => queue.checkIn(mine.desk, appointmentId)));
    expect(new Set(tickets.map((t) => t.token)).size).toBe(1);
    expect(tickets.filter((t) => !t.already)).toHaveLength(1);
    expect(tickets[0].visitNumber).toMatch(/^V\d{2}-\d{7}$/);
    expect(await db().visit.count({ where: { patientId: id } })).toBe(1);
    expect(await db().encounter.count({ where: { patientId: id } })).toBe(1);
    expect(await db().queueEntry.count({ where: { patientId: id } })).toBe(1);
    expect((await db().appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe("CHECKED_IN");
    expect(await db().auditLog.count({ where: { patientId: id, action: "queue.token_issued" } })).toBe(1);
    // The planned encounter is what lets the department's clinicians open the patient.
    expect(await patients.getPatient(mine.nurse, id)).not.toBeNull();
    expect(await patients.getPatient(mine.cardiologist, id)).toBeNull();
  });

  it("gives a second booking the same day its own token, after the first is finished", async () => {
    const id = await patient();
    const [morning, afternoon] = [await arrivingNow(id), await arrivingNow(id, mine.gen, 2)];
    const first = await queue.checkIn(mine.desk, morning);
    const statusOf = async (appointmentId: string) => (await db().appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status;

    // While the first place is open, the second booking must not borrow it.
    await expect(queue.checkIn(mine.desk, afternoon)).rejects.toThrow(`token ${first.token}`);
    expect(await statusOf(afternoon)).toBe("BOOKED");

    const { encounterId } = await entry(first.entryId);
    await queue.startConsultation(mine.doctor, encounterId!);
    await queue.completeConsultation(mine.doctor, encounterId!, false);
    const second = await queue.checkIn(mine.desk, afternoon);
    expect(second).toMatchObject({ already: false, visitNumber: first.visitNumber });
    expect(second.token).not.toBe(first.token);
    expect([await statusOf(morning), await statusOf(afternoon)]).toEqual(["COMPLETED", "CHECKED_IN"]);
  });

  it("refuses to check in on another day", async () => {
    const id = await patient();
    const { id: appointmentId } = await appointments.bookAppointment(mine.desk, booking(id, { date: later, time: "09:30" }));
    await expect(queue.checkIn(mine.desk, appointmentId)).rejects.toThrow(/day of the appointment/);
  });

  it("numbers walk-ins uniquely by the department's rule, and repeats a token rather than adding one", async () => {
    await availability.saveQueueSetting(mine.admin, { departmentId: mine.card, prefix: "hc", startNumber: 100 });
    const people = [await patient(), await patient(), await patient()];
    const tickets = await Promise.all(people.map((p) => walkIn(p, mine.card)));
    expect(tickets.map((t) => t.token).sort()).toEqual(["HC-100", "HC-101", "HC-102"]);
    expect(await walkIn(people[0], mine.card)).toMatchObject({ token: tickets[0].token, already: true });
    // The same attendance at a second department keeps the visit and adds an encounter.
    const second = await walkIn(people[0], mine.gen);
    expect(second.visitNumber).toBe(tickets[0].visitNumber);
    expect(await db().encounter.count({ where: { patientId: people[0] } })).toBe(2);
    expect(await care.listVisits(mine.desk, people[0])).toHaveLength(1);
  });

  it("sends a walk-in with a booking today to that booking", async () => {
    const id = await patient();
    await arrivingNow(id);
    await expect(walkIn(id)).rejects.toThrow(/Check that in/);
  });
});

describe("queue", () => {
  it("is moved by clinical staff, urgent patients first", async () => {
    const [first, second] = [await walkIn(await patient()), await walkIn(await patient())];
    await expect(queue.queueAction(theirs.desk, first.entryId, "call", 1)).rejects.toThrow(Invalid);
    await expect(queue.setPriority(mine.desk, second.entryId, "EMERGENCY", 1)).rejects.toThrow(AccessDenied);
    await expect(queue.queueAction(mine.cardiologist, first.entryId, "call", 1)).rejects.toThrow(Invalid);
    await expect(queue.queueAction(theirs.nurse, first.entryId, "call", 1)).rejects.toThrow(Invalid);

    await queue.setPriority(mine.nurse, second.entryId, "EMERGENCY", 1);
    expect(await queue.callNext(mine.nurse, mine.gen)).toBe(second.token);
    await queue.queueAction(mine.nurse, second.entryId, "recall", (await entry(second.entryId)).version);
    await queue.queueAction(mine.nurse, second.entryId, "hold", (await entry(second.entryId)).version);
    await expect(queue.queueAction(mine.nurse, second.entryId, "recall", (await entry(second.entryId)).version)).rejects.toThrow(/not possible/);
    await queue.queueAction(mine.nurse, second.entryId, "resume", (await entry(second.entryId)).version);
    expect(await entry(second.entryId)).toMatchObject({ status: "WAITING", priority: "EMERGENCY" });

    const board = await queue.waitingBoard(mine.desk, mine.gen);
    expect(Object.keys(board).sort()).toEqual(["called", "department", "inService", "waiting"]);
    expect(board.waiting[0]).toBe(second.token);
  });

  it("closes what arrival opened when the patient leaves", async () => {
    const id = await patient();
    const appointmentId = await arrivingNow(id);
    const ticket = await queue.checkIn(mine.desk, appointmentId);
    await queue.queueAction(mine.nurse, ticket.entryId, "cancel", 1, "Left before being seen");
    expect((await entry(ticket.entryId)).status).toBe("CANCELLED");
    expect(await db().encounter.findFirstOrThrow({ where: { patientId: id } })).toMatchObject({ status: "CANCELLED" });
    expect(await db().visit.findFirstOrThrow({ where: { patientId: id } })).toMatchObject({ status: "CANCELLED" });
    expect((await db().appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe("CANCELLED");
  });
});

describe("approved decisions", () => {
  it("G2: reception moves and cancels a waiting place, with a reason, and nothing clinical", async () => {
    const id = await patient();
    const appointmentId = await arrivingNow(id);
    const { entryId } = await queue.checkIn(mine.desk, appointmentId);
    const step = async (action: string, reason = "") => queue.queueAction(mine.desk, entryId, action, (await entry(entryId)).version, reason);
    const { encounterId } = await entry(entryId);
    for (const action of ["call", "recall", "hold", "resume"]) await step(action);

    await expect(queue.setPriority(mine.desk, entryId, "URGENT", (await entry(entryId)).version)).rejects.toThrow(AccessDenied);
    await expect(queue.startConsultation(mine.desk, encounterId!)).rejects.toThrow(AccessDenied);
    await expect(step("cancel")).rejects.toThrow(/Reason/);
    await step("cancel", "Wrong department");

    expect(await entry(entryId)).toMatchObject({ status: "CANCELLED", cancelReason: "Wrong department" });
    expect((await db().encounter.findUniqueOrThrow({ where: { id: encounterId! } })).status).toBe("CANCELLED");
    expect((await db().appointment.findUniqueOrThrow({ where: { id: appointmentId } })).cancelReason).toBe("Wrong department");
    // Cancelling takes back the access that arrival gave.
    expect(await patients.getPatient(mine.nurse, id)).toBeNull();
  });

  it("G5: the booked doctor sees who is coming, and the record stays closed", async () => {
    const id = await patient();
    const { id: appointmentId } = await appointments.bookAppointment(mine.desk, booking(id, { date: later, time: "10:00" }));
    const colleague = await actor("DOCTOR", { branchId: mine.branchId, departmentId: mine.gen });
    const seenBy = async (who: Actor) => (await appointments.getAppointment(who, appointmentId))!;

    expect(await seenBy(mine.doctor)).toMatchObject({ patient: { id }, recordClosed: true });
    expect((await seenBy(colleague)).patient).toBeNull();
    expect((await seenBy(mine.nurse)).patient).toBeNull();
    expect(await patients.getPatient(mine.doctor, id)).toBeNull();
    expect(await seenBy(mine.desk)).toMatchObject({ recordClosed: false });

    await appointments.cancelAppointment(mine.desk, appointmentId, "Test");
    expect((await seenBy(mine.doctor)).patient).toBeNull();
  });

  it("G6: a colleague takes an encounter over, with a reason, before running it", async () => {
    const colleague = await actor("DOCTOR", { branchId: mine.branchId, departmentId: mine.gen });
    const id = await patient();
    const ticket = await queue.walkIn(mine.desk, { patientId: id, departmentId: mine.gen, providerId: mine.doctor.userId, type: "OUTPATIENT" });
    const { encounterId } = await entry(ticket.entryId);

    await expect(queue.startConsultation(colleague, encounterId!)).rejects.toThrow(/Take it over/);
    await expect(queue.takeOverEncounter(mine.nurse, encounterId!, "Cover")).rejects.toThrow(AccessDenied);
    await expect(queue.takeOverEncounter(mine.cardiologist, encounterId!, "Cover")).rejects.toThrow(Invalid);
    await expect(queue.takeOverEncounter(colleague, encounterId!, " ")).rejects.toThrow(/Reason/);
    await queue.startConsultation(mine.doctor, encounterId!);
    await expect(queue.completeConsultation(colleague, encounterId!, true)).rejects.toThrow(/Take it over/);

    await queue.takeOverEncounter(colleague, encounterId!, "Called to theatre");
    expect((await entry(ticket.entryId)).providerId).toBe(colleague.userId);
    await expect(queue.completeConsultation(mine.doctor, encounterId!, true)).rejects.toThrow(/Take it over/);
    await queue.completeConsultation(colleague, encounterId!, true);

    const seen = (await care.getEncounter(colleague, encounterId!))!;
    expect(seen.providerId).toBe(colleague.userId);
    expect(seen.events.find((e) => e.note)?.note).toMatch(/^Taken over from .+: Called to theatre$/);
    await expect(queue.takeOverEncounter(mine.doctor, encounterId!, "Back")).rejects.toThrow();
    expect(await db().auditLog.count({ where: { action: "encounter.taken_over", entityId: encounterId! } })).toBe(1);
  });
});

describe("encounters", () => {
  it("are run by the department's doctor, and are closed for good once completed", async () => {
    const id = await patient();
    const appointmentId = await arrivingNow(id);
    const ticket = await queue.checkIn(mine.desk, appointmentId);
    const { encounterId, visitId } = await entry(ticket.entryId);

    await expect(queue.startConsultation(mine.desk, encounterId!)).rejects.toThrow(AccessDenied);
    await expect(queue.startConsultation(mine.nurse, encounterId!)).rejects.toThrow(AccessDenied);
    await expect(queue.startConsultation(mine.cardiologist, encounterId!)).rejects.toThrow(Invalid);
    await queue.startConsultation(mine.doctor, encounterId!);
    expect((await entry(ticket.entryId)).status).toBe("IN_SERVICE");

    // A second interaction in the same visit.
    const added = await care.addEncounter(mine.doctor, visitId, mine.gen);
    await expect(care.addEncounter(mine.doctor, visitId, mine.card)).rejects.toThrow(/own departments/);

    await queue.completeConsultation(mine.doctor, encounterId!, true);
    expect((await entry(ticket.entryId)).status).toBe("DONE");
    expect((await db().appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe("COMPLETED");
    // The added encounter is still waiting, so the visit stays open.
    expect((await care.getVisit(mine.doctor, visitId))!).toMatchObject({ status: "OPEN", endedAt: null });
    await expect(care.completeVisit(mine.doctor, visitId)).rejects.toThrow(/still waiting/);
    await queue.cancelEncounter(mine.doctor, added.id, "Not needed");
    expect((await care.getVisit(mine.doctor, visitId))!.status).toBe("CLOSED");

    await expect(queue.completeConsultation(mine.doctor, encounterId!, false)).rejects.toThrow(/closed/);
    await expect(db().encounter.update({ where: { id: encounterId! }, data: { providerId: mine.cardiologist.userId } })).rejects.toThrow(/closed encounter/);
    const seen = await care.getEncounter(mine.doctor, encounterId!);
    expect(seen!.events.map((e) => e.toStatus)).toEqual(["PLANNED", "IN_PROGRESS", "COMPLETED"]);
    expect(seen!.endedAt).not.toBeNull();
    await expect(care.getEncounter(mine.desk, encounterId!)).rejects.toThrow(AccessDenied);
    await expect(care.getEncounter(theirs.doctor, encounterId!)).resolves.toBeNull();
    for (const action of ["encounter.in_progress", "encounter.completed"]) {
      expect(await db().auditLog.count({ where: { action, entityId: encounterId! } })).toBe(1);
    }
  });
});

describe("work left from an earlier day", () => {
  const dayBefore = new Date(Date.now() - 2 * 86_400_000);
  const branch = () => ({ id: mine.branchId, timezone: ZONE });

  // Tokens are numbered per day, so each moved place needs a number of its own.
  let number = 900;
  /** A walk-in moved back two days, as if nobody had dealt with it. */
  async function leftBehind() {
    const patientId = await patient();
    const t = await queue.walkIn(mine.desk, { patientId, departmentId: mine.gen, providerId: mine.doctor.userId, type: "OUTPATIENT" });
    const entry = await db().queueEntry.update({
      where: { id: t.entryId }, data: { queueDate: new Date(`${addDays(today, -2)}T00:00:00Z`), createdAt: dayBefore, tokenNumber: ++number },
    });
    await db().encounter.update({ where: { id: entry.encounterId! }, data: { createdAt: dayBefore } });
    await db().visit.update({ where: { id: entry.visitId }, data: { startedAt: dayBefore } });
    return { patientId, entryId: entry.id, encounterId: entry.encounterId!, visitId: entry.visitId };
  }
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it("lists a waiting place to reception and closes it only with a reason", async () => {
    const left = await leftBehind();
    const seen = await listEarlier(mine.desk, branch());
    expect(ids(seen.places)).toContain(left.entryId);
    expect(seen.encounters).toEqual([]);
    expect(seen.visits).toEqual([]);
    expect(ids((await listEarlier(theirs.desk, branch())).places)).toEqual([]);

    await expect(closeEarlier(mine.desk, "place", left.entryId, "cancel", " ")).rejects.toThrow(Invalid);
    await expect(closeEarlier(theirs.desk, "place", left.entryId, "cancel", "Not theirs")).rejects.toThrow();
    await expect(closeEarlier(mine.desk, "encounter", left.encounterId, "cancel", "Not reception")).rejects.toThrow();
    await closeEarlier(mine.desk, "place", left.entryId, "cancel", "Left without being seen");

    expect((await db().queueEntry.findUniqueOrThrow({ where: { id: left.entryId } })).cancelReason).toBe("Left without being seen");
    expect((await db().encounter.findUniqueOrThrow({ where: { id: left.encounterId } })).status).toBe("CANCELLED");
    expect((await db().visit.findUniqueOrThrow({ where: { id: left.visitId } })).status).toBe("CANCELLED");
  });

  it("leaves a consultation to its doctor, who completes it with a reason", async () => {
    const left = await leftBehind();
    await queue.startConsultation(mine.doctor, left.encounterId);

    const nurse = await listEarlier(mine.nurse, branch());
    expect(ids(nurse.encounters)).toContain(left.encounterId);
    expect(ids(nurse.places)).not.toContain(left.entryId);
    await expect(closeEarlier(mine.nurse, "encounter", left.encounterId, "complete", "Not a doctor")).rejects.toThrow();
    await expect(closeEarlier(mine.desk, "place", left.entryId, "cancel", "Already started")).rejects.toThrow(Invalid);

    await closeEarlier(mine.doctor, "encounter", left.encounterId, "complete", "Seen, not closed at the time");
    const history = (await care.getEncounter(mine.doctor, left.encounterId))!.events;
    expect(history.at(-1)).toMatchObject({ toStatus: "COMPLETED", note: "Seen, not closed at the time" });
    expect((await db().queueEntry.findUniqueOrThrow({ where: { id: left.entryId } })).status).toBe("DONE");
    expect((await db().visit.findUniqueOrThrow({ where: { id: left.visitId } })).status).toBe("CLOSED");
  });

  it("ends a visit left open after its consultation, keeping the reason", async () => {
    const left = await leftBehind();
    await queue.startConsultation(mine.doctor, left.encounterId);
    await queue.completeConsultation(mine.doctor, left.encounterId, false);

    expect(ids((await listEarlier(mine.doctor, branch())).visits)).toContain(left.visitId);
    await expect(closeEarlier(mine.desk, "visit", left.visitId, "end", "Reception cannot")).rejects.toThrow();
    await closeEarlier(mine.doctor, "visit", left.visitId, "end", "Patient went home");
    expect((await care.getVisit(mine.doctor, left.visitId))!).toMatchObject({ status: "CLOSED", closeReason: "Patient went home" });
  });

  it("marks a missed booking, and refuses anything from today", async () => {
    const patientId = await patient();
    const { id } = await appointments.bookAppointment(mine.desk, {
      patientId, departmentId: mine.gen, providerId: mine.doctor.userId, date: later, time: "12:30",
      reason: "Fictional review", followUpOfId: "", requestKey: randomUUID(),
    });
    await expect(closeEarlier(mine.desk, "appointment", id, "no-show", "Too early")).rejects.toThrow(/earlier day/);
    await db().appointment.update({
      where: { id }, data: { scheduledStart: dayBefore, scheduledEnd: new Date(dayBefore.getTime() + 30 * 60_000) },
    });
    expect(ids((await listEarlier(mine.desk, branch())).appointments)).toContain(id);
    await closeEarlier(mine.desk, "appointment", id, "no-show", "Did not come");
    const closed = (await appointments.getAppointment(mine.desk, id))!;
    expect(closed.status).toBe("NO_SHOW");
    expect(closed.events.at(-1)!.note).toBe("Did not come");
  });
});

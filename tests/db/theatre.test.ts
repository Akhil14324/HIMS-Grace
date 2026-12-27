/** Operation theatre: booking, papers, the steps of the day, charges, packages and who may do what. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { Actor } from "@/modules/access/service";
import { addDays, localParts } from "@/modules/appointments/policy";
import { admit } from "@/modules/inpatient/service";
import * as clinical from "@/modules/theatre/clinical";
import * as theatre from "@/modules/theatre/service";
import { getPatient } from "@/modules/patients/service";

import { db, makeHospital, makePatient, makeService, makeStock, makeVisit, race, short, stockOf, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
let surgeryId: string, surgeryService: string, rent: string, fee: string;
beforeAll(async () => {
  h = await makeHospital();
  other = await makeHospital();
  surgeryService = await makeService(h, { name: "Test appendix removal", price: 25_000, category: "SURGERY", module: "operation-theatre" });
  surgeryId = (await db().surgery.create({ data: { serviceId: surgeryService, minutes: 60 } })).id;
  rent = await makeService(h, { name: "Test theatre rent", price: 5_000, category: "THEATRE", module: "operation-theatre" });
  fee = await makeService(h, { name: "Test anaesthesia fee", price: 4_000, category: "THEATRE", module: "operation-theatre" });
  await db().service.update({ where: { id: fee }, data: { code: `T-ANAES-${fee.slice(-8)}` } });
  await db().service.updateMany({ where: { id: { in: [surgeryService, rent, fee] } }, data: { billHeading: "SURGERY" } });
}, 120_000);

let day = 1;
/** Each booking has its own day unless a test asks for one. */
const slot = (over: Partial<theatre.When> = {}) => ({ theatreId: h.theatre.id, date: addDays(localParts(new Date(), "Asia/Kolkata").date, day++), time: "09:00", minutes: 60, ...over });
const visit = (patientId?: string) => makeVisit(h, { departmentId: h.surg, doctor: h.surgeon, patientId });
const request = (visitId: string, over: Partial<theatre.NewBooking> = {}): theatre.NewBooking => ({
  ...slot(), visitId, departmentId: h.surg, surgeryIds: [surgeryId], sides: { [surgeryId]: "NOT_APPLICABLE" }, diagnosis: "Appendicitis (fictional)", anaesthesia: "GENERAL", requestKey: randomUUID(),
  team: [{ userId: h.surgeon.userId, role: "SURGEON" }, { userId: h.anaesthetist.userId, role: "ANAESTHETIST" }], ...over,
});
async function booked(over: Partial<theatre.NewBooking> = {}, patientId?: string) {
  const v = await visit(patientId);
  return { ...v, ...await theatre.createBooking(h.surgeon, request(v.visitId, over)) };
}
async function admitted(departmentId = h.gen, patientId?: string) {
  const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `X-${short()}` } });
  const made = await admit(h.desk, {
    patientId: patientId ?? await makePatient(h), bedId: bed.id, kind: "PLANNED", departmentId, mainDoctorId: (departmentId === h.surg ? h.surgeon : h.doctor).userId, diagnosis: "Test",
    attendantName: "Test Attendant", attendantRelation: "Spouse", attendantPhone: "9000000000", requestKey: randomUUID(),
  });
  const { id, encounterId, ...a } = await db().admission.findUniqueOrThrow({ where: { id: made.id } });
  return { ...a, admissionId: id, encounterId: encounterId! };
}
const version = async (id: string) => (await db().surgeryBooking.findUniqueOrThrow({ where: { id } })).version;
const status = async (id: string) => (await db().surgeryBooking.findUniqueOrThrow({ where: { id } })).status;
const consent = (who: Actor, id: string, kind: string, over = {}) => clinical.giveConsent(who, id, { kind, procedure: "Test", language: "English", risksExplained: true, givenBy: "PATIENT", ...over });
const assess = (id: string, outcome = "FIT", over = {}) => clinical.saveAssessment(h.anaesthetist, id, { version: 0, signed: 0, sign: true, fields: { history: "None", examination: "Normal", airway: "Mallampati I", riskGrade: "ASA I", plan: "General", outcome, conditions: "Watch closely" }, ...over });
const check = async (id: string, stage: "SIGN_IN" | "TIME_OUT" | "SIGN_OUT", who = h.theatreNurse) => {
  const questions = (await clinical.papersOf(who, id))!.questions[stage];
  await clinical.recordChecklist(who, id, { stage, answers: questions.map((question) => ({ question, answer: "YES" })) });
};
async function ready(id: string) {
  await assess(id);
  await consent(h.surgeon, id, "SURGERY");
  await consent(h.anaesthetist, id, "ANAESTHESIA");
  await check(id, "SIGN_IN");
}
const start = async (id: string, emergencyReason = "") => theatre.startSurgery(h.theatreNurse, id, { version: await version(id), emergencyReason });
const finish = async (id: string) => theatre.finishSurgery(h.theatreNurse, id, { version: await version(id) });
const note = (id: string, over: Partial<Parameters<typeof clinical.saveTheatreNote>[2]> = {}, fields: Record<string, string> = {}) => clinical.saveTheatreNote(h.surgeon, id, {
  version: 0, signed: 0, sign: true, implants: [], fields: { firstCut: "09:10", procedure: "Appendix removed", findings: "Inflamed", diagnosisAfter: "Appendicitis", plan: "Fluids", bloodLossMl: "50", ...fields }, ...over,
});
const sheet = (id: string, over = {}) => clinical.saveAnaesthesia(h.anaesthetist, id, { type: "GENERAL", preInduction: {}, medicines: [{ name: "Test medicine", dose: "10 mg", at: "09:05" }], events: "", afterStatus: "Awake", fitToLeave: true, sign: true, version: 0, ...over });
const charges = (visitId: string) => db().charge.findMany({ where: { account: { visitId }, reversesId: null }, orderBy: { occurredAt: "asc" } });

describe("booking", () => {
  it("gives the team and the theatre's nurses access, and books once however often it is pressed", async () => {
    const stay = await admitted();
    expect(await getPatient(h.anaesthetist, stay.patientId)).toBeNull();
    // The surgeon needs care of the patient first: here a referral's encounter.
    await expect(theatre.createBooking(h.surgeon, request(stay.visitId))).rejects.toThrow(/in your care/);
    await db().encounter.create({ data: { encounterNumber: `T-${randomUUID()}`, visitId: stay.visitId, patientId: stay.patientId, branchId: h.branchId, departmentId: h.surg, providerId: h.surgeon.userId } });
    const input = request(stay.visitId);
    const made = await Promise.all([1, 2, 3].map(() => theatre.createBooking(h.surgeon, input)));
    expect(new Set(made.map((m) => m.id)).size).toBe(1);
    expect(await getPatient(h.anaesthetist, stay.patientId)).not.toBeNull();
    expect(await getPatient(h.theatreNurse, stay.patientId)).not.toBeNull();
    expect((await theatre.patientsToAssess(h.anaesthetist, h.branchId)).map((b) => b.id)).toContain(made[0].id);
    expect((await theatre.bookingsOf(h.doctor, { admissionId: stay.admissionId })).map((b) => b.id)).toEqual([made[0].id]);
    // Care lasts until a surgery weeks away, and ends when it is cancelled.
    const planned = await db().encounter.findMany({ where: { visitId: stay.visitId, events: { some: { note: "Operation theatre booking" } } } });
    expect(planned).toHaveLength(1);
    expect(planned[0].startedAt.getTime()).toBeGreaterThan(Date.now());
    await theatre.cancelBooking(h.surgeon, made[0].id, { reason: "Test", version: await version(made[0].id) });
    expect((await db().encounter.findUniqueOrThrow({ where: { id: planned[0].id } })).status).toBe("CANCELLED");
  });

  it("refuses an overlap, also from two people at once, and shows others only that the time is taken", async () => {
    const [a, b] = [await visit(), await visit()];
    const when = slot();
    const result = await race(...[a, b].map((v) => theatre.createBooking(h.surgeon, request(v.visitId, when))));
    expect(result.won).toHaveLength(1);
    expect(result.lost[0]).toMatch(/already booked/);
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 90 * 86_400_000);
    const seen = await theatre.theatreBoard(h.nurse, { branchId: h.branchId, from, to });
    expect(seen.bookings.map((x) => x.id)).not.toContain(result.won[0].id);
    expect(seen.occupied.length).toBeGreaterThan(0);
    expect(Object.keys(seen.occupied[0]).sort()).toEqual(["scheduledEnd", "scheduledStart", "theatreId"]);
    expect(await theatre.getBooking(h.nurse, result.won[0].id)).toBeNull();
  });

  it("is refused to other roles, departments without the module, and another hospital", async () => {
    const v = await visit();
    for (const who of [h.cashier, h.radiologist]) await expect(theatre.createBooking(who, request(v.visitId))).rejects.toThrow();
    for (const who of [h.cashier, h.pharmacist]) await expect(theatre.theatreBoard(who, { branchId: h.branchId, from: new Date(), to: new Date() })).rejects.toThrow(/permission/);
    expect((await theatre.theatreBoard(other.surgeon, { branchId: h.branchId, from: new Date(0), to: new Date(4e12) })).bookings).toEqual([]);
    const { id } = await booked();
    expect(await theatre.getBooking(other.surgeon, id)).toBeNull();
    expect(await theatre.getBooking(h.radiologist, id)).toBeNull();
    await expect(theatre.moveBooking(other.surgeon, id, { ...slot(), reason: "x", version: 1 })).rejects.toThrow(/No such booking/);
    await expect(theatre.createBooking(h.surgeon, request(v.visitId, { theatreId: other.theatre.id }))).rejects.toThrow(/theatre of this branch/);
    await expect(theatre.createBooking(h.surgeon, request(v.visitId, { team: [{ userId: h.theatreNurse.userId, role: "SURGEON" }] }))).rejects.toThrow(/must be a doctor/);
    await expect(theatre.createBooking(h.surgeon, request(v.visitId, { team: [{ userId: h.surgeon.userId, role: "SURGEON" }] }))).rejects.toThrow(/anaesthetist/);
  });

  it("moves with a reason, once, and frees the old time", async () => {
    const { id } = await booked();
    const v = await version(id);
    await expect(theatre.moveBooking(h.surgeon, id, { ...slot(), reason: " ", version: v })).rejects.toThrow(/Reason/);
    const to = slot();
    const result = await race(theatre.moveBooking(h.surgeon, id, { ...to, reason: "Surgeon late", version: v }), theatre.moveBooking(h.theatreNurse, id, { ...to, reason: "Surgeon late", version: v }));
    expect([result.won.length, result.lost.length]).toEqual([1, 1]);
    expect((await db().surgeryBooking.findUniqueOrThrow({ where: { id } })).timesMoved).toBe(1);
  });

  it("changes the team, which moves the access", async () => {
    const { id, patientId } = await booked();
    const member = await db().surgeryTeamMember.findFirstOrThrow({ where: { bookingId: id, role: "ANAESTHETIST" } });
    await theatre.setTeamMember(h.surgeon, id, { memberId: member.id, userId: h.doctor2.userId, role: "", version: await version(id) });
    expect(await getPatient(h.doctor2, patientId)).not.toBeNull();
    expect(await getPatient(h.anaesthetist, patientId)).toBeNull();
    await expect(theatre.setTeamMember(h.surgeon, id, { userId: h.theatreNurse.userId, role: "ASSISTANT", version: await version(id) })).rejects.toThrow(/doctor/);
  });
});

describe("before the surgery", () => {
  it("does not start without the assessment, both consents and the first checklist", async () => {
    const { id } = await booked();
    await expect(start(id)).rejects.toThrow(/assessment.*surgery.*anaesthesia.*checklist/i);
    await expect(clinical.saveAssessment(h.surgeon, id, { version: 0, signed: 0, sign: false, fields: {} })).rejects.toThrow(/Only the anaesthetist/);
    await expect(consent(h.surgeon, id, "ANAESTHESIA")).rejects.toThrow(/Only the anaesthetist/);
    await expect(consent(h.anaesthetist, id, "SURGERY")).rejects.toThrow(/Only the surgeon/);
    await expect(consent(h.surgeon, id, "SURGERY", { risksExplained: false })).rejects.toThrow(/Explain/);
    await consent(h.surgeon, id, "SURGERY");
    await consent(h.surgeon, id, "SURGERY");
    expect(await db().procedureConsent.count({ where: { bookingId: id } })).toBe(1);
    await consent(h.anaesthetist, id, "ANAESTHESIA");
    await check(id, "SIGN_IN");
    await assess(id, "NOT_FIT");
    await expect(start(id)).rejects.toThrow(/not fit/);
    // An emergency goes ahead with a reason; without one it does not.
    await start(id, "Ruptured appendix");
    expect(await status(id)).toBe("IN_THEATRE");
    expect((await db().surgeryBooking.findUniqueOrThrow({ where: { id } })).changeReason).toMatch(/Ruptured/);
  });

  it("an emergency still needs consent, and a surgery added later needs a new one", async () => {
    const { id } = await booked();
    await check(id, "SIGN_IN");
    await expect(start(id, "Emergency")).rejects.toThrow(/Consent for the surgery/);
    await ready_(id);
    const second = await db().surgery.create({ data: { serviceId: await makeService(h, { name: "Test second surgery", category: "SURGERY", module: "operation-theatre" }) } });
    await expect(theatre.addSurgery(h.theatreNurse, id, { surgeryId: second.id, side: "LEFT", version: await version(id) })).rejects.toThrow(/surgeon/);
    await theatre.addSurgery(h.surgeon, id, { surgeryId: second.id, side: "LEFT", version: await version(id) });
    await expect(start(id)).rejects.toThrow(/Consent for the surgery/);
    await consent(h.surgeon, id, "SURGERY");
    await start(id);
    await check(id, "TIME_OUT");
    // A surgery without a price does not stop the work, and is named until Billing adds it.
    expect(await finish(id)).toEqual(["Test second surgery"]);
    expect((await theatre.getBooking(h.surgeon, id))!.unpriced).toEqual(["Test second surgery"]);
  });
  const ready_ = async (id: string) => { await assess(id); await consent(h.surgeon, id, "SURGERY"); await consent(h.anaesthetist, id, "ANAESTHESIA"); };

  it("asks a guardian for a child", async () => {
    const child = await makePatient(h, { age: "9", guardianName: "Test Parent", guardianRelationship: "Mother", guardianPhone: "9876543210" });
    const { id } = await booked({}, child);
    await expect(consent(h.surgeon, id, "SURGERY")).rejects.toThrow(/under 18/);
    const contact = await db().patientContact.findFirstOrThrow({ where: { patientId: child, isGuardian: true } });
    await expect(consent(h.surgeon, id, "SURGERY", { givenBy: "GUARDIAN", contactId: randomUUID() })).rejects.toThrow(/guardian/);
    await consent(h.surgeon, id, "SURGERY", { givenBy: "GUARDIAN", contactId: contact.id });
  });

  it("a signed assessment is corrected with a reason, once for two presses", async () => {
    const { id } = await booked();
    await assess(id);
    await expect(assess(id)).rejects.toThrow(/newer version/);
    await expect(assess(id, "FIT", { signed: 1 })).rejects.toThrow(/Reason/);
    await assess(id, "FIT_WITH_CONDITIONS", { signed: 1, reason: "New blood result" });
    await expect(assess(id, "FIT_WITH_CONDITIONS", { signed: 1, reason: "New blood result" })).rejects.toThrow(/newer version/);
    expect((await clinical.papersOf(h.surgeon, id))!.readiness.fitness).toBe("FIT_WITH_CONDITIONS");
  });
});

describe("the day of surgery", () => {
  it("goes from start to leaving recovery in order, and charges once", async () => {
    const v = await booked();
    const { id } = v;
    await ready(id);
    await start(id);
    await expect(finish(id)).rejects.toThrow(/before the first cut/);
    await expect(note(id, { sign: false })).rejects.toThrow(/before the first cut/);
    await expect(theatre.cancelBooking(h.cashier, id, { reason: "x", version: 1 })).rejects.toThrow();
    await check(id, "TIME_OUT");
    await expect(theatre.cancelBooking(h.surgeon, id, { reason: "x", version: await version(id) })).rejects.toThrow(/only be finished/);
    await clinical.recordTheatreVitals(h.theatreNurse, id, { pulse: "70", etco2: "36", cardiacRhythm: "Sinus" });
    await expect(clinical.recordTheatreVitals(h.nurse, id, { pulse: "70" })).rejects.toThrow();

    const at = await version(id);
    const pressed = await race(...[1, 2].map(() => theatre.finishSurgery(h.theatreNurse, id, { version: at })));
    expect(pressed.won).toEqual([[]]);
    const lines = await charges(v.visitId);
    expect(lines.filter((c) => c.sourceType === "surgery_booking").map((c) => [c.serviceId, Number(c.total), c.doctorId]).sort()).toEqual(
      [[surgeryService, 25_000, h.surgeon.userId], [rent, 5_000, null], [fee, 4_000, h.anaesthetist.userId]].sort());

    await expect(theatre.toRecovery(h.theatreNurse, id, { version: await version(id) })).rejects.toThrow(/before leaving theatre/);
    await check(id, "SIGN_OUT");
    await theatre.toRecovery(h.theatreNurse, id, { version: await version(id) });
    await expect(theatre.leaveRecovery(h.theatreNurse, id, { version: await version(id) })).rejects.toThrow(/theatre note; Signed anaesthesia/);
    await expect(sheet(id, { fitToLeave: false })).rejects.toThrow(/fit to leave/);
    await sheet(id, { sign: false, fitToLeave: false });
    await expect(sheet(id)).rejects.toThrow(/another window/);
    await sheet(id, { version: 1 });
    await expect(sheet(id, { version: 2 })).rejects.toThrow(/signed/);
    await note(id, { implants: [{ name: "Test clip", batch: "C1" }] });
    await theatre.leaveRecovery(h.theatreNurse, id, { version: await version(id) });
    expect(await status(id)).toBe("COMPLETED");
    // The patient stays under the department's care for its usual time, and the visit can end.
    expect(await db().encounter.count({ where: { visitId: v.visitId, status: "COMPLETED", departmentId: h.surg } })).toBe(1);
    await note(id, { signed: 1, reason: "Wrong side written" }, { findings: "Corrected" });
    expect((await clinical.papersOf(h.surgeon, id))!.note.signed?.number).toBe(2);
    await expect(db().safetyChecklist.updateMany({ where: { bookingId: id }, data: { answers: [] } })).rejects.toThrow();
  });

  it("local anaesthesia needs no anaesthetist, and the surgeon keeps the record", async () => {
    const v = await booked({ anaesthesia: "LOCAL", team: [{ userId: h.surgeon.userId, role: "SURGEON" }] });
    await consent(h.surgeon, v.id, "SURGERY");
    await check(v.id, "SIGN_IN");
    await start(v.id);
    await check(v.id, "TIME_OUT");
    await finish(v.id);
    expect((await charges(v.visitId)).map((c) => c.serviceId)).not.toContain(fee);
    await check(v.id, "SIGN_OUT");
    await theatre.toRecovery(h.surgeon, v.id, { version: await version(v.id) });
    await clinical.saveAnaesthesia(h.surgeon, v.id, { type: "LOCAL", preInduction: {}, medicines: [], events: "", afterStatus: "Well", fitToLeave: true, sign: true, version: 0 });
    await note(v.id);
    await theatre.leaveRecovery(h.surgeon, v.id, { version: await version(v.id) });
  });

  it("uses items from the theatre's own store once, and sends a specimen", async () => {
    const v = await booked();
    await ready(v.id);
    const stock = await makeStock(h, { storeId: h.stores.theatre.id, quantity: 5, mrp: 40, item: { isMedicine: false } });
    const use = (over = {}) => theatre.recordItemsUsed(h.theatreNurse, v.id, { storeId: h.stores.theatre.id, items: [{ itemId: stock.itemId, quantity: "2" }], requestKey: randomUUID(), ...over });
    await expect(use()).rejects.toThrow(/not started/);
    await start(v.id);
    const requestKey = randomUUID();
    await use({ requestKey });
    await use({ requestKey });
    expect(await stockOf(h.stores.theatre.id, stock.batchId)).toBe(3);
    await expect(use({ storeId: h.stores.pharmacy.id })).rejects.toThrow(/store of this theatre/);
    await expect(use({ items: [{ itemId: stock.itemId, quantity: "9" }] })).rejects.toThrow(/not enough/);
    expect((await charges(v.visitId)).filter((c) => c.itemId === stock.itemId).map((c) => Number(c.total))).toEqual([80]);
    expect((await theatre.getBooking(h.surgeon, v.id))!.items).toHaveLength(1);

    const test = await makeService(h, { name: "Test tissue examination", price: 900, departmentId: h.lab, module: "laboratory" });
    const key = randomUUID();
    const sent = await Promise.all([1, 2].map(() => clinical.sendSpecimen(h.theatreNurse, v.id, { serviceId: test, priority: "ROUTINE", specimen: "Appendix", key })));
    expect(sent[0].id).toBe(sent[1].id);
    expect(sent[0].status).toBe("ROUTED");
    const b = (await theatre.bookingInReach(h.surgeon, v.id))!;
    expect(await clinical.specimensOf(h.surgeon, b)).toHaveLength(1);
    expect(await getPatient(h.tech, v.patientId)).not.toBeNull();
  });
});

describe("packages and admissions", () => {
  const makePackage = async (countFrom: "SURGERY" | "ADMISSION" = "SURGERY") => {
    const row = await db().package.create({ data: { hospitalId: h.hospitalId, code: `P-${randomUUID().slice(0, 8)}`, name: "Test package", kind: "SURGERY", days: 3, countFrom, packageItems: { create: [{ heading: "SURGERY" }] } } });
    await db().price.create({ data: { priceListId: h.priceListId, packageId: row.id, amount: 45_000, effectiveFrom: new Date(Date.now() - 86_400_000) } });
    return row.id;
  };

  it("charges the package once and covers the surgery", async () => {
    const v = await booked({ packageId: await makePackage() });
    await ready(v.id);
    await start(v.id);
    await check(v.id, "TIME_OUT");
    await finish(v.id);
    const lines = await charges(v.visitId);
    expect(lines.filter((c) => c.kind === "PACKAGE").map((c) => Number(c.total))).toEqual([45_000]);
    const surgery = lines.filter((c) => c.sourceType === "surgery_booking");
    expect(surgery).toHaveLength(3);
    expect(surgery.every((c) => Number(c.total) === 0 && Number(c.coveredAmount) > 0)).toBe(true);
  });

  it("takes the package back when the surgery is cancelled", async () => {
    const v = await booked({ packageId: await makePackage() });
    expect(await theatre.cancelBooking(h.surgeon, v.id, { reason: "Test", version: await version(v.id) })).toBe("Cancelled.");
    const total = await db().charge.aggregate({ where: { account: { visitId: v.visitId }, kind: "PACKAGE" }, _sum: { total: true } });
    expect(Number(total._sum.total)).toBe(0);
  });

  it("follows the patient into an admission, and marks a return to theatre", async () => {
    const v = await booked({ packageId: await makePackage() });
    const stay = await admitted(h.surg, v.patientId);
    await ready(v.id);
    await expect(start(v.id)).rejects.toThrow(/admitted now/);
    await theatre.joinAdmission(h.surgeon, v.id, await version(v.id));
    const old = await db().charge.aggregate({ where: { account: { visitId: v.visitId }, kind: "PACKAGE" }, _sum: { total: true } });
    expect(Number(old._sum.total)).toBe(0);
    expect((await charges(stay.visitId)).filter((c) => c.kind === "PACKAGE")).toHaveLength(1);
    await start(v.id);
    await check(v.id, "TIME_OUT");
    await finish(v.id);
    const again = await theatre.createBooking(h.surgeon, request(stay.visitId));
    expect((await db().surgeryBooking.findUniqueOrThrow({ where: { id: again.id } })).isReturnToTheatre).toBe(true);
    // Leaving recovery leaves the ward's encounter alone: it ends with the discharge.
    await check(v.id, "SIGN_OUT");
    await theatre.toRecovery(h.surgeon, v.id, { version: await version(v.id) });
    await note(v.id);
    await sheet(v.id);
    await theatre.leaveRecovery(h.surgeon, v.id, { version: await version(v.id) });
    expect((await db().encounter.findUniqueOrThrow({ where: { id: stay.encounterId } })).status).toBe("IN_PROGRESS");
  });
});

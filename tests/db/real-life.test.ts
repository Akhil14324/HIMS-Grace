/** The gaps found by walking a patient with a kidney stone through the hospital. All of them concern every specialty. Fictional data only. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { Actor } from "@/modules/access/service";
import { addDays, localParts } from "@/modules/appointments/policy";
import { followUpsToBook } from "@/modules/appointments/service";
import * as claims from "@/modules/billing/claims";
import * as billing from "@/modules/billing/service";
import * as surgeries from "@/modules/catalogue/surgeries";
import * as leaving from "@/modules/discharge/service";
import { readImage } from "@/modules/images/service";
import * as ipd from "@/modules/inpatient/service";
import * as lab from "@/modules/laboratory/service";
import * as documents from "@/modules/patients/documents";
import { followUpOf } from "@/modules/pricing/service";
import * as rad from "@/modules/radiology/service";
import { resultsReady } from "@/modules/results/service";
import { saveSetting } from "@/modules/settings/service";
import * as clinical from "@/modules/theatre/clinical";
import * as theatre from "@/modules/theatre/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeVisit, race, short, superAdmin, type TestHospital } from "./support";

const DAY = 86_400_000;
const today = () => localParts(new Date(), "Asia/Kolkata").date;
const n = (v: { toString(): string } | null | undefined) => Number(v ?? 0);

let h: TestHospital, other: TestHospital;
let stone: string, scan: string, surgeryId: string;
let hour = 0;
beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  stone = await makeService(h, { name: "Test specimen analysis", price: 900, module: "laboratory", category: "LAB_TEST", departmentId: h.lab });
  await db().labTestSetup.create({ data: { serviceId: stone, sampleType: "Specimen" } });
  await db().testParameter.create({ data: { serviceId: stone, name: "Kind", kind: "TEXT", rank: 1 } });
  scan = await makeService(h, { name: "Test CT", price: 3000, module: "radiology", category: "IMAGING", departmentId: h.rad });
  surgeryId = (await db().surgery.create({ data: { serviceId: await makeService(h, { name: "Test stent surgery", price: 10_000, category: "SURGERY", module: "operation-theatre" }) } })).id;
}, 180_000);

const admit = async (patientId?: string, mainDoctor: Actor = h.surgeon) => {
  const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `R-${short()}` } });
  const { id } = await ipd.admit(h.desk, {
    patientId: patientId ?? await makePatient(h), bedId: bed.id, kind: "PLANNED", departmentId: h.surg, mainDoctorId: mainDoctor.userId, diagnosis: "Stone (fictional)", attendantName: "T", attendantRelation: "Spouse", attendantPhone: "9000000000", requestKey: randomUUID(),
  });
  return db().admission.findUniqueOrThrow({ where: { id } });
};
const now = (id: string) => db().admission.findUniqueOrThrow({ where: { id } });
const book = (visitId: string, side: string | null) => theatre.createBooking(h.surgeon, {
  theatreId: h.theatre.id, date: addDays(today(), 2 + Math.floor(hour / 20)), time: `${String(hour++ % 20).padStart(2, "0")}:00`, minutes: 60, visitId, departmentId: h.surg, surgeryIds: [surgeryId], sides: side === null ? {} : { [surgeryId]: side },
  diagnosis: "Stone (fictional)", anaesthesia: "LOCAL", team: [{ userId: h.surgeon.userId, role: "SURGEON" }], requestKey: randomUUID(),
});
const version = async (id: string) => (await db().surgeryBooking.findUniqueOrThrow({ where: { id } })).version;
const consent = (id: string) => clinical.giveConsent(h.surgeon, id, { kind: "SURGERY", procedure: "Stent", language: "English", risksExplained: true, givenBy: "PATIENT" });
const check = async (id: string, stage: "SIGN_IN" | "TIME_OUT" | "SIGN_OUT") => clinical.recordChecklist(h.theatreNurse, id, { stage, answers: (await clinical.papersOf(h.theatreNurse, id))!.questions[stage].map((question) => ({ question, answer: "YES" })) });
/** From consent to leaving recovery. */
async function operate(id: string, implants: { name: string; batch: string; serial?: string }[], specimen = false) {
  await consent(id); await check(id, "SIGN_IN");
  await theatre.startSurgery(h.theatreNurse, id, { version: await version(id) }); await check(id, "TIME_OUT");
  const sent = specimen ? await clinical.sendSpecimen(h.surgeon, id, { serviceId: stone, priority: "ROUTINE", specimen: "Stone", key: randomUUID() }) : null;
  await theatre.finishSurgery(h.theatreNurse, id, { version: await version(id) }); await check(id, "SIGN_OUT");
  await theatre.toRecovery(h.theatreNurse, id, { version: await version(id) });
  await clinical.saveTheatreNote(h.surgeon, id, { version: 0, signed: 0, sign: true, implants, fields: { firstCut: "09:10", procedure: "Stone removed", findings: "Stone", diagnosisAfter: "Stone", plan: "Rest", bloodLossMl: "5" } });
  await clinical.saveAnaesthesia(h.surgeon, id, { type: "LOCAL", preInduction: {}, medicines: [], events: "", afterStatus: "Awake", fitToLeave: true, sign: true, version: 0 });
  await theatre.leaveRecovery(h.theatreNurse, id, { version: await version(id) });
  return sent;
}
const summary = async (id: string, over: Record<string, unknown> = {}, reason?: string) => {
  const f = await leaving.summaryForm(h.surgeon, id);
  await leaving.saveSummary(h.surgeon, id, { version: f.version, sign: true, reason, content: { ...f.content, outcome: "IMPROVED", noMedicines: true, takeHome: [], ...over,
    fields: { ...f.content.fields, reason: "Pain", findings: "None", diagnosis: "Stone", course: "x", treatment: "x", condition: "Well", advice: "Rest", review: "After a week", urgentHelp: "Come" } } });
  return (await leaving.summaryForPrint(h.surgeon, id))!.content;
};
const settle = async (id: string) => {
  await leaving.issueFinalBill(h.billing, id, randomUUID());
  const { balance } = await leaving.finalBill(h.billing, id);
  if (balance.patientOwes.gt(0)) await leaving.takeBalance(h.cashier, id, { tender: { mode: "UPI", amount: balance.patientOwes, reference: "T" }, requestKey: randomUUID() });
};

describe("the side of a surgery", () => {
  it("is asked at booking, named on the booking, and corrected only with a new consent", async () => {
    const a = await admit();
    await expect(book(a.visitId, null)).rejects.toThrow(/side of each surgery/);
    await expect(book(a.visitId, "UP")).rejects.toThrow(/side of each surgery/);
    const { id } = await book(a.visitId, "LEFT");
    expect((await theatre.bookingsOf(h.surgeon, { admissionId: a.id }))[0].surgeries).toBe("Test stent surgery, left side");
    const [row] = await db().surgeryBookingProcedure.findMany({ where: { bookingId: id } });
    const change = async (who: Actor, side: string) => theatre.setSide(who, id, { procedureId: row.id, side, version: await version(id) });
    await consent(id);
    const ready = async () => (await clinical.papersOf(h.surgeon, id))!.readiness;
    expect((await ready()).surgeryConsent).toBe(true);
    await expect(change(h.theatreNurse, "RIGHT")).rejects.toThrow(/surgeon/);
    await expect(change(h.surgeon, "LEFT")).rejects.toThrow(/already/);
    await change(h.surgeon, "RIGHT");
    expect((await ready()).surgeryConsent).toBe(false);
    await consent(id);
    expect((await ready()).surgeryConsent).toBe(true);
    await check(id, "SIGN_IN");
    await expect(change(h.surgeon, "LEFT")).rejects.toThrow(/has confirmed this side/);
  });

  it("must be written on a booking from before, ahead of consent, checklist and start", async () => {
    const a = await admit(), { id } = await book(a.visitId, "BOTH");
    await db().surgeryBookingProcedure.updateMany({ where: { bookingId: id }, data: { side: null } });
    await expect(consent(id)).rejects.toThrow(/side of each surgery first/);
    await expect(check(id, "SIGN_IN")).rejects.toThrow(/writes the side/);
    await expect(theatre.startSurgery(h.theatreNurse, id, { version: await version(id) })).rejects.toThrow(/The side of each surgery/);
  });
});

describe("a warning before a scan", () => {
  const answer = async (id: string, yes: RegExp | null) => Object.fromEntries((await rad.openScan(h.radTech, id)).questions.map((q) => [q, yes?.test(q) ? "yes" : "no"]));
  it("needs a reason and a doctor after a yes, and speaks up before the next scan is ordered", async () => {
    const v = await makeVisit(h, { type: "EMERGENCY", doctor: h.doctor });
    const order = (over = {}) => work.raiseRequests(h.doctor, { encounterId: v.encounterId, key: randomUUID(), repeatAnyway: true, items: [{ serviceId: scan, priority: "ROUTINE", note: "Pain" }], ...over });
    const [{ id }] = await order();
    const answers = await answer(id, /implant/);
    const start = (over = {}) => rad.startScan(h.radTech, id, { answers, version: 0, ...over });
    await expect(start()).rejects.toThrow(/Write why/);
    await expect(start({ remark: "Safe type" })).rejects.toThrow(/choose who approved/);
    for (const approvedById of [h.nurse.userId, other.doctor.userId, "x"]) await expect(start({ remark: "Safe type", approvedById })).rejects.toThrow(/choose who approved/);
    await start({ remark: "Safe type", approvedById: h.doctor.userId });
    await rad.finishScan(h.radTech, id, { films: 1, version: 1 });
    expect((await db().imagingStudy.findUniqueOrThrow({ where: { serviceRequestId: id } })).safetyAnswers).toMatchObject({ remark: "Safe type", approvedBy: { id: h.doctor.userId } });

    await expect(order()).rejects.toThrow(/implant or pacemaker\? Yes\. Safe type/);
    await expect(work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId: scan, priority: "ROUTINE", note: "Pain", key: randomUUID() })).rejects.toBeInstanceOf(work.ScanCaution);
    // A blood test needs no such warning.
    await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId: stone, priority: "ROUTINE", key: randomUUID() });
    const [again] = await order({ cautionSeen: true });
    expect((await rad.openScan(h.radTech, again.id)).cautions.map((c) => c.text)).toEqual([expect.stringMatching(/implant/)]);
    // The newest answer counts, so a later no ends the warning.
    await rad.startScan(h.radTech, again.id, { answers: await answer(again.id, null), version: 0 });
    await rad.finishScan(h.radTech, again.id, { films: 1, version: 1 });
    await order();
  });

  it("a hospital may leave out the doctor, never the reason", async () => {
    const v = await makeVisit(h, { type: "EMERGENCY", doctor: h.doctor });
    const [{ id }] = await work.raiseRequests(h.doctor, { encounterId: v.encounterId, key: randomUUID(), items: [{ serviceId: scan, priority: "ROUTINE", note: "Pain" }] });
    await saveSetting(h.admin, "radiology.yesNeedsDoctor", { hospitalId: h.hospitalId }, "false");
    const answers = await answer(id, /pregnant/);
    await expect(rad.startScan(h.radTech, id, { answers, version: 0 })).rejects.toThrow(/Write why/);
    await rad.startScan(h.radTech, id, { answers, remark: "Shielded", version: 0 });
    await saveSetting(h.admin, "radiology.yesNeedsDoctor", { hospitalId: h.hospitalId }, "true");
  });
});

describe("going home after a surgery", () => {
  it("with an implant, a report still to come, a day to come back and a free check-up", async () => {
    const a = await admit(), { id } = await book(a.visitId, "LEFT");
    const sent = (await operate(id, [{ name: "Test stent", batch: "B-1", serial: "S-9" }], true))!;
    await leaving.decideDischarge(h.surgeon, a.id, (await now(a.id)).version);
    await leaving.confirmStep(h.nurse, a.id, "MEDICINES").catch(() => leaving.confirmStep(h.surgeon, a.id, "MEDICINES"));
    // Not even a sample: the patient cannot leave yet.
    await summary(a.id);
    await expect(leaving.issueFinalBill(h.billing, a.id, randomUUID())).rejects.toThrow(/Still open.*specimen analysis/);
    const [sample] = await lab.collect(h.tech, [sent.id]);
    // The hospital may insist on every report.
    await saveSetting(h.admin, "beds.leaveWithPendingReports", { hospitalId: h.hospitalId }, "false");
    await expect(leaving.issueFinalBill(h.billing, a.id, randomUUID())).rejects.toThrow(/Still open/);
    await saveSetting(h.admin, "beds.leaveWithPendingReports", { hospitalId: h.hospitalId }, "true");

    await expect(summary(a.id, { reviewOn: addDays(today(), -1) }, "Correction")).rejects.toThrow(/day to come back/);
    const reviewOn = addDays(today(), 6);
    // What the records say cannot be typed over.
    const paper = await summary(a.id, { reviewOn, implants: ["Invented"], awaited: [] }, "Correction");
    expect(paper).toMatchObject({ reviewOn, awaited: ["Test specimen analysis"] });
    expect(paper.implants).toEqual([expect.stringMatching(/^Test stent, batch B-1, serial number S-9 \(Stone removed, /)]);
    await settle(a.id);
    await leaving.discharge(h.surgeon, a.id, (await now(a.id)).version);
    expect((await now(a.id)).status).toBe("DISCHARGED");

    // The laboratory finishes afterwards, and the surgeon is told.
    await lab.receiveSample(h.tech, sample.id, 1);
    const [line] = await db().testParameter.findMany({ where: { serviceId: stone } });
    await lab.signResults(h.pathologist, sent.id, (await lab.saveResults(h.tech, sent.id, { version: 0, values: { [line.id]: "Calcium" } })).version);
    expect((await resultsReady(h.surgeon)).some((r) => r.requestId === sent.id)).toBe(true);

    // Reception finds the day; a correction after leaving does not move it.
    expect((await followUpsToBook(h.desk, h.branchId, "Asia/Kolkata")).find((r) => r.patientId === a.patientId)).toMatchObject({ day: reviewOn, doctorId: h.surgeon.userId });
    expect(await summary(a.id, { reviewOn: addDays(today(), 20) }, "Correction")).toMatchObject({ reviewOn, awaited: [] });

    // The implant is spoken of before the next scan.
    const v = await makeVisit(h, { patientId: a.patientId, type: "EMERGENCY", doctor: h.doctor });
    await expect(work.raiseRequests(h.doctor, { encounterId: v.encounterId, key: randomUUID(), items: [{ serviceId: scan, priority: "ROUTINE", note: "Pain" }] })).rejects.toThrow(/Implant: Test stent/);

    // Free with the surgeon within seven days of leaving, once; not with another department.
    const ask = (days: number, doctorId = h.surgeon.userId, departmentId = h.surg) => followUpOf({ patientId: a.patientId, branchId: h.branchId, departmentId, doctorId, at: new Date(Date.now() + days * DAY) });
    expect(await ask(6)).toEqual({ kind: "FOLLOW_UP", free: true });
    expect(await ask(8)).toEqual({ kind: "FIRST", free: false });
    expect(await ask(1, h.doctor2.userId, h.gen)).toEqual({ kind: "FIRST", free: false });
    await db().encounter.create({ data: { ...await free(a.patientId), startedAt: new Date(Date.now() + DAY), endedAt: new Date(Date.now() + DAY) } });
    expect(await ask(6)).toEqual({ kind: "FOLLOW_UP", free: false });
    await saveSetting(h.admin, "billing.dischargeFollowUpVisits", { branchId: h.branchId, hospitalId: h.hospitalId }, "2");
    expect(await ask(6)).toEqual({ kind: "FOLLOW_UP", free: true });
  }, 60_000);
  /** A finished out-patient consultation with the surgeon. */
  const free = async (patientId: string) => {
    const visit = await makeVisit(h, { patientId, departmentId: h.surg, doctor: h.surgeon });
    return { encounterNumber: `T-${short()}`, visitId: visit.visitId, patientId, branchId: h.branchId, departmentId: h.surg, providerId: h.surgeon.userId, status: "COMPLETED" as const, consultationKind: "FOLLOW_UP" as const };
  };
});

describe("asking the insurer for more", () => {
  it("adds what is approved, one question at a time, and holds the claim until it is answered", async () => {
    const insurance = await actor("INSURANCE_EXECUTIVE", { branchId: h.branchId });
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test insurer (fictional)", type: "INSURANCE" } });
    const a = await admit();
    await billing.changePayer(h.billing, a.accountId, { payerId: payer.id });
    const claim = await claims.requestPreauth(insurance, a.accountId, { amount: "30000", note: "", requestKey: randomUUID() });
    const more = (amount = "15000", requestKey = randomUUID(), who = insurance) => claims.askForMore(who, claim.id, { amount, reason: "Longer stay", requestKey });
    const state = () => db().insuranceClaim.findUniqueOrThrow({ where: { id: claim.id } });
    await expect(more()).rejects.toThrow(/once the payer has approved/);
    await claims.moveClaim(insurance, claim.id, { step: "approve", version: 1, amount: "30000", approvalNumber: "A1" });
    for (const who of [h.nurse, h.desk, await actor("INSURANCE_EXECUTIVE", { branchId: other.branchId })]) await expect(more("1", randomUUID(), who)).rejects.toThrow(/permission/);
    await expect(more("0")).rejects.toThrow(/amount/i);
    const key = randomUUID(), [one, two] = await Promise.all([more("15000", key), more("15000", key)]);
    expect(two.id).toBe(one.id);
    await expect(more()).rejects.toThrow(/not answered/);
    await expect(claims.moveClaim(insurance, claim.id, { step: "submit", version: (await state()).version })).rejects.toThrow(/Record the answer first/);
    const answer = (over = {}) => claims.answerMore(insurance, one.id, { approved: true, amount: "10000", approvalNumber: "A2", version: 1, ...over });
    await expect(answer({ approvalNumber: "" })).rejects.toThrow(/approval number/i);
    const { won, lost } = await race(answer(), answer());
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(n((await state()).approvedAmount)).toBe(40_000);
    const second = await more("5000");
    await claims.answerMore(insurance, second.id, { approved: false, note: "Policy limit", version: 1 });
    expect(n((await state()).approvedAmount)).toBe(40_000);
    await claims.moveClaim(insurance, claim.id, { step: "submit", version: (await state()).version });
    expect((await claims.listInsured(insurance, h.branchId)).find((x) => x.id === a.accountId)!.claims[0].claimEnhancements.map((m) => m.status)).toEqual(["APPROVED", "REJECTED"]);
  });
});

describe("papers a patient brings", () => {
  const file = (head: number[] | string, name = "x") => new File([typeof head === "string" ? head : new Uint8Array([...head, 1, 2, 3])], name);
  const pdf = () => file("%PDF-1.7 test");
  it("are added by the front desk, opened by those who treat the patient, and withdrawn but never deleted", async () => {
    const { patientId } = await makeVisit(h, { doctor: h.doctor });
    const add = (who: Actor, over = {}) => documents.addDocument(who, patientId, { title: "CT abdomen, elsewhere", date: "2026-01-02", file: pdf(), ...over });
    await add(h.desk);
    await add(h.doctor, { title: "Old prescription", date: "", file: file([0xff, 0xd8, 0xff]) });
    for (const bad of [file("<html><script>"), file("MZ program", "report.pdf"), new File([], "x"), "text"]) await expect(add(h.desk, { file: bad })).rejects.toThrow(/file/i);
    await expect(add(h.desk, { file: file([...new TextEncoder().encode("%PDF-"), ...new Array(2_500_001).fill(0)]) })).rejects.toThrow(/too large/);
    await expect(add(h.desk, { title: " " })).rejects.toThrow();
    await expect(add(h.desk, { date: "2999-01-01" })).rejects.toThrow(/future/);
    for (const who of [h.cashier, h.tech, other.doctor]) await expect(add(who)).rejects.toThrow();

    const seen = (who: Actor) => documents.listDocuments(who, patientId);
    expect((await seen(h.doctor)).rows.map((r) => r.title)).toEqual(["Old prescription", "CT abdomen, elsewhere"]);
    expect(await seen(h.desk)).toMatchObject({ onlyOwn: true, rows: [{ title: "CT abdomen, elsewhere", contentType: "application/pdf" }] });
    const [mine, theirs] = (await seen(h.doctor)).rows;
    expect([await documents.mayOpenDocument(h.doctor, theirs.id), await documents.mayOpenDocument(h.desk, theirs.id), await documents.mayOpenDocument(h.desk, mine.id)]).toEqual([true, true, false]);
    // The front desk works across all branches (D1), but sees only what it added itself.
    expect((await seen(other.desk)).rows).toEqual([]);
    for (const who of [h.cashier, h.tech, other.doctor, h.anaesthetist]) {
      await expect(seen(who)).rejects.toThrow();
      expect(await documents.mayOpenDocument(who, theirs.id).catch(() => false)).toBe(false);
    }
    for (const who of [h.desk, other.desk]) await expect(documents.removeDocument(who, mine.id, "x")).rejects.toThrow();
    expect(await documents.mayOpenDocument(other.desk, theirs.id)).toBe(false);
    await expect(documents.removeDocument(h.desk, theirs.id, "")).rejects.toThrow();
    await documents.removeDocument(h.desk, theirs.id, "Wrong patient");
    expect([(await seen(h.desk)).rows.length, await documents.mayOpenDocument(h.doctor, theirs.id)]).toEqual([0, false]);
    await expect(db().storedImage.delete({ where: { id: theirs.id } })).rejects.toThrow();
    // The log has no word of the title.
    expect(JSON.stringify(await db().auditLog.findMany({ where: { patientId } }))).not.toMatch(/elsewhere|prescription"/);
  });
  it("a logo or a scan picture still cannot be a PDF", async () => {
    await expect(readImage(pdf(), "LOGO")).rejects.toThrow(/JPEG and PNG/);
    await expect(db().$executeRaw`INSERT INTO stored_image ("id", "kind", "hospitalId", "contentType", "bytes") VALUES (gen_random_uuid(), 'LOGO', ${h.hospitalId}::uuid, 'application/pdf', '\\x01')`).rejects.toThrow(/stored_image_type/);
  });
});

describe("the list of surgeries", () => {
  it("is kept by an administrator, and what is added can be booked", async () => {
    const admin = await superAdmin();
    const code = `SUR-${short()}`, input = { code, name: `Test cataract ${code}`, minutes: "45", anaesthesia: "LOCAL" };
    for (const who of [h.admin, h.surgeon, h.desk]) await expect(surgeries.addSurgery(who, input)).rejects.toThrow(/permission/);
    for (const bad of [{ minutes: "0" }, { minutes: "x" }, { anaesthesia: "SLEEP" }, { name: "" }, { code: "a b" }]) await expect(surgeries.addSurgery(admin, { ...input, ...bad })).rejects.toThrow();
    const { id } = await surgeries.addSurgery(admin, input);
    await expect(surgeries.addSurgery(admin, input)).rejects.toThrow(/exists already/);
    const listed = async () => (await surgeries.listSurgeries(h.admin, code)).rows[0];
    expect(await listed()).toMatchObject({ name: input.name, priced: false, surgery: { minutes: 45, anaesthesia: "LOCAL", version: 1 } });

    const a = await admit(), offered = async () => (await theatre.bookingChoices(h.surgeon, a.visitId)).surgeries.find((s) => s.name.includes(code));
    expect(await offered()).toMatchObject({ minutes: 45, anaesthesia: "LOCAL" });
    const change = (over = {}) => surgeries.updateSurgery(admin, id, { name: `Test eye ${code}`, minutes: "50", anaesthesia: "LOCAL", isActive: false, version: 1, ...over });
    await expect(surgeries.updateSurgery(h.admin, id, { name: "x", minutes: "50", anaesthesia: "LOCAL", isActive: true, version: 1 })).rejects.toThrow(/permission/);
    await change();
    expect(await offered()).toBeUndefined();
    await expect(change()).rejects.toThrow(/Someone else/);
    // One that came from a file is a service only, until it is made bookable here.
    const loaded = await db().service.create({ data: { code: `L-${short()}`, name: `Test loaded ${code}`, category: "SURGERY", billHeading: "SURGERY", moduleId: (await db().module.findUniqueOrThrow({ where: { code: "operation-theatre" } })).id } });
    expect((await surgeries.listSurgeries(h.admin, loaded.code)).rows[0].surgery).toBeNull();
    await surgeries.updateSurgery(admin, loaded.id, { name: loaded.name, minutes: "30", anaesthesia: "NONE", isActive: true, version: 0 });
    expect((await theatre.bookingChoices(h.surgeon, a.visitId)).surgeries.some((s) => s.name === loaded.name)).toBe(true);
  });
});

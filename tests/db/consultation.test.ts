/** The doctor's screen: vitals, the note, tests, prescribing, completing, copying, correcting and referring. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { AccessDenied, type Actor } from "@/modules/access/service";
import { followUpsToBook } from "@/modules/appointments/service";
import { dayList } from "@/modules/consultation/day";
import { asNote, type Note } from "@/modules/consultation/policy";
import { openAccount } from "@/modules/billing/accounts";
import * as consultation from "@/modules/consultation/service";
import * as patients from "@/modules/patients/service";
import { emptyLine, type MedicineLine } from "@/modules/prescribing/policy";
import * as prescribing from "@/modules/prescribing/service";
import * as queue from "@/modules/queue/service";
import * as referrals from "@/modules/referrals/service";
import * as vitals from "@/modules/vitals/service";
import * as work from "@/modules/work/service";

import { db, letters, makeHospital, makePatient, makeService, makeStock, makeVisit, race, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
beforeAll(async () => { h = await makeHospital(); other = await makeHospital(); }, 240_000);
const zone = "Asia/Kolkata";

const note = (over: Partial<Note> = {}): Note => ({ ...asNote(null), complaint: "Fictional cough", advice: "Rest", diagnoses: [{ kind: "PROVISIONAL", description: "Cough", code: "" }], ...over });
const input = (over: Partial<consultation.ConsultationInput> = {}): consultation.ConsultationInput => ({ note: note(), noteVersion: 0, medicines: [], medicinesVersion: 0, ...over });
const line = (itemId: string, over: Partial<MedicineLine> = {}) => emptyLine({ itemId, medicineName: "x", doseUnit: "tablet", route: "Oral", ...over });
const medicine = async (over: Record<string, unknown> = {}) => {
  const genericName = `gen${letters()}`;
  return { genericName, itemId: (await makeStock(h, { quantity: 0, item: { genericName, ...over } })).itemId };
};
async function started(doctor: Actor = h.doctor, patientId?: string) {
  const visit = await makeVisit(h, { doctor, patientId });
  await queue.startConsultation(doctor, visit.encounterId);
  return visit;
}

describe("vitals", () => {
  it("a nurse records them once, sees them, and marks a wrong one", async () => {
    const v = await makeVisit(h, { doctor: h.doctor });
    const place = { encounterId: v.encounterId };
    const typed = { systolic: "120", diastolic: "80", weightKg: "60.5" };
    const { won } = await race(vitals.recordVitals(h.nurse, place, typed), vitals.recordVitals(h.nurse, place, typed));
    expect(won[0].id).toBe(won[1].id);
    expect(await vitals.vitalsOf(h.doctor, { visitId: v.visitId })).toMatchObject([{ systolic: 120, weightKg: 60.5 }]);
    await expect(vitals.recordVitals(h.nurse, place, { spo2: "140" })).rejects.toThrow(/SpO2/);
    await expect(vitals.recordVitals(h.desk, place, typed)).rejects.toThrow(AccessDenied);
    await expect(vitals.recordVitals(other.nurse, place, typed)).rejects.toThrow(/No such encounter/);
    expect(await vitals.vitalsOf(other.nurse, { visitId: v.visitId })).toEqual([]);
    await vitals.withdrawVitals(h.nurse, won[0].id, "Wrong patient's cuff");
    await expect(vitals.withdrawVitals(h.nurse, won[0].id, "Again")).rejects.toThrow(/already/);
    expect(await vitals.vitalsOf(h.doctor, { visitId: v.visitId })).toEqual([]);
    expect(await vitals.vitalsOf(h.doctor, { visitId: v.visitId, withErrors: true })).toHaveLength(1);
  });
});

describe("the note", () => {
  it("only the encounter's doctor writes it, and a second window is refused", async () => {
    const v = await started();
    const first = await consultation.saveConsultation(h.doctor, v.encounterId, input());
    await expect(consultation.saveConsultation(h.nurse, v.encounterId, input())).rejects.toThrow(AccessDenied);
    await expect(consultation.saveConsultation(h.doctor2, v.encounterId, input())).rejects.toThrow(/Take it over/);
    await expect(consultation.saveConsultation(other.doctor, v.encounterId, input())).rejects.toThrow(/No such encounter/);
    await expect(consultation.saveConsultation(h.doctor, v.encounterId, input())).rejects.toThrow(/another window/);
    const { won, lost } = await race(...[1, 2].map((n) => consultation.saveConsultation(h.doctor, v.encounterId, input({ note: note({ plan: `Plan ${n}` }), noteVersion: first.noteVersion }))));
    expect([won.length, lost.length]).toEqual([1, 1]);
    // A draft is the doctor's own until it is signed.
    expect((await consultation.openConsultation(h.doctor, v.encounterId))!.draft!.note.plan).toMatch(/^Plan/);
    expect((await consultation.openConsultation(h.nurse, v.encounterId))).toMatchObject({ draft: null, signed: [] });
  });

  it("keeps diagnosis rows in step while it is a draft", async () => {
    const v = await started();
    const s = await consultation.saveConsultation(h.doctor, v.encounterId, input());
    const [row] = await db().diagnosis.findMany({ where: { encounterId: v.encounterId } });
    await consultation.saveConsultation(h.doctor, v.encounterId, input({ noteVersion: s.noteVersion, note: note({ diagnoses: [{ kind: "FINAL", description: "Bronchitis", code: "" }, { kind: "PROVISIONAL", description: "Asthma", code: "" }] }) }));
    const rows = await db().diagnosis.findMany({ where: { encounterId: v.encounterId }, orderBy: { rank: "asc" } });
    expect(rows.map((r) => [r.kind, r.description, r.status])).toEqual([["FINAL", "Bronchitis", "ACTIVE"], ["PROVISIONAL", "Asthma", "ACTIVE"]]);
    expect(rows[0].id).toBe(row.id);
    await expect(consultation.saveConsultation(h.doctor, v.encounterId, input({ noteVersion: 2, note: note({ diagnoses: [{ kind: "FINAL", description: "x", code: "NOT-A-CODE" }] }) }))).rejects.toThrow(/code/);
  });

  it("goes on with the draft after a take-over", async () => {
    const v = await started();
    const { itemId } = await medicine();
    const s = await consultation.saveConsultation(h.doctor, v.encounterId, input({ medicines: [line(itemId)] }));
    await queue.takeOverEncounter(h.doctor2, v.encounterId, "Called away");
    const next = input({ noteVersion: s.noteVersion, medicinesVersion: s.medicinesVersion, medicines: [line(itemId)] });
    await expect(consultation.saveConsultation(h.doctor, v.encounterId, next)).rejects.toThrow(/Take it over/);
    await consultation.finishConsultation(h.doctor2, v.encounterId, next, true);
    expect((await consultation.openConsultation(h.doctor2, v.encounterId))!).toMatchObject({ signed: [{ authorId: h.doctor2.userId }], prescriptions: [{ status: "ISSUED", doctorId: h.doctor2.userId }] });
  });
});

describe("completing", () => {
  it("needs a complaint and diagnosis, and does everything or nothing", async () => {
    const v = await started();
    const { itemId } = await medicine();
    const blocked = await medicine({ isRestricted: true });
    await expect(consultation.finishConsultation(h.doctor, v.encounterId, input({ note: asNote(null) }), true)).rejects.toThrow(/chief complaint and at least one diagnosis/);
    // The refused medicine leaves neither note, nor prescription, nor closed encounter.
    await expect(consultation.finishConsultation(h.doctor, v.encounterId, input({ medicines: [line(itemId), line(blocked.itemId)] }), true)).rejects.toThrow(/named doctors only/);
    expect(await db().clinicalRecord.count({ where: { encounterId: v.encounterId } })).toBe(0);
    expect(await db().prescription.count({ where: { encounterId: v.encounterId } })).toBe(0);

    const followUpOn = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const done = input({ note: note({ followUpOn }), medicines: [line(itemId)] });
    const { won, lost } = await race(consultation.finishConsultation(h.doctor, v.encounterId, done, true), consultation.finishConsultation(h.doctor, v.encounterId, done, true));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(won[0]!.number).toMatch(/^RX-/);
    const encounter = await db().encounter.findUniqueOrThrow({ where: { id: v.encounterId }, include: { visit: true, queueEntries: true, prescriptions: true } });
    expect([encounter.status, encounter.visit.status, encounter.queueEntries[0].status, encounter.prescriptions[0].status]).toEqual(["COMPLETED", "CLOSED", "DONE", "ISSUED"]);
    expect(encounter.followUpOn!.toISOString().slice(0, 10)).toBe(followUpOn);
    expect(await db().outboxEvent.count({ where: { name: "pharmacy", branchId: h.branchId } })).toBeGreaterThan(0);
    await expect(consultation.saveConsultation(h.doctor, v.encounterId, input({ noteVersion: 1 }))).rejects.toThrow(/closed/);
    expect((await dayList(h.doctor, { branchId: h.branchId, timeZone: zone, mine: true, done: true })).map((r) => r.id)).toContain(v.encounterId);
    expect((await dayList(h.doctor, { branchId: h.branchId, timeZone: zone, mine: true, done: false })).map((r) => r.id)).not.toContain(v.encounterId);

    // Reception finds the follow-up, and the doctor's role does not book.
    expect((await followUpsToBook(h.desk, h.branchId, zone)).find((f) => f.encounterId === v.encounterId)).toMatchObject({ day: followUpOn, doctorId: h.doctor.userId });
    await expect(followUpsToBook(h.doctor, h.branchId, zone)).rejects.toThrow(AccessDenied);
    await expect(followUpsToBook(other.desk, h.branchId, zone)).rejects.toThrow(AccessDenied);
    // Reception prints a copy; another branch does not.
    expect(await consultation.prescriptionPaper(h.desk, v.encounterId)).toMatchObject({ copyOnly: true, prescriptions: [{ status: "ISSUED" }] });
    await expect(consultation.prescriptionPaper(other.desk, v.encounterId)).rejects.toThrow(AccessDenied);
    await db().visit.update({ where: { id: v.visitId }, data: { isConfidential: true } });
    expect(await consultation.prescriptionPaper(h.desk, v.encounterId)).toBeNull();
  });

  it("corrects a signed note as a new version, by its author only", async () => {
    const v = await started();
    await consultation.finishConsultation(h.doctor, v.encounterId, input(), true);
    const change = { note: note({ plan: "Changed", diagnoses: [{ kind: "FINAL", description: "Asthma", code: "" }] }), reason: "Wrong word", number: 1 };
    await expect(consultation.correctNote(h.doctor2, v.encounterId, change)).rejects.toThrow(AccessDenied);
    await expect(consultation.correctNote(h.doctor, v.encounterId, { ...change, reason: " " })).rejects.toThrow(/Reason/);
    const { won, lost } = await race(consultation.correctNote(h.doctor, v.encounterId, change), consultation.correctNote(h.doctor, v.encounterId, change));
    expect([won.length, lost.length]).toEqual([1, 1]);
    const read = (await consultation.readNote(h.nurse, v.encounterId))!;
    expect(read.signed.map((s) => [s.number, s.note.plan])).toEqual([[2, "Changed"], [1, ""]]);
    expect(read.diagnoses.map((d) => d.description)).toEqual(["Asthma"]);
    expect(await db().diagnosis.count({ where: { encounterId: v.encounterId, status: "ENTERED_IN_ERROR" } })).toBe(1);
    expect(await consultation.readNote(other.doctor, v.encounterId)).toBeNull();
    await expect(consultation.readNote(h.radiologist, v.encounterId)).rejects.toThrow(AccessDenied);
  });

  it("lets an author open an old note when the patient is no longer under care", async () => {
    const v = await started();
    await consultation.finishConsultation(h.doctor, v.encounterId, input(), true);
    const { userId, sessionId, requestId, grants } = h.doctor;
    // Without the department grant's branch the care relationship is gone; only authorship is left.
    const away: Actor = { userId, sessionId, requestId, emergencyPatientIds: [], grants: grants.map((g) => ({ ...g, branchId: other.branchId, departmentId: other.gen })) };
    expect((await consultation.readNote(away, v.encounterId))!.signed).toHaveLength(1);
    expect((await consultation.myRecentNotes(h.doctor)).map((n) => n.encounterId)).toContain(v.encounterId);
    expect((await consultation.myRecentNotes(h.doctor2)).map((n) => n.encounterId)).not.toContain(v.encounterId);
  });

  it("signs a draft left behind when an encounter was closed without it", async () => {
    const v = await started();
    const s = await consultation.saveConsultation(h.doctor, v.encounterId, input());
    await queue.completeConsultation(h.doctor, v.encounterId, true, "Closed from an earlier day");
    expect((await consultation.notesToSign(h.doctor)).map((n) => n.encounterId)).toContain(v.encounterId);
    await consultation.signNote(h.doctor, v.encounterId, { note: note(), version: s.noteVersion });
    expect((await consultation.notesToSign(h.doctor)).map((n) => n.encounterId)).not.toContain(v.encounterId);
  });

  it("copies diagnosis, medicines and advice, which have to be accepted", async () => {
    const { itemId } = await medicine();
    const first = await started();
    await consultation.finishConsultation(h.doctor, first.encounterId, input({ medicines: [line(itemId)] }), true);
    const second = await started(h.doctor, first.patientId);
    const copy = await consultation.previousNote(h.doctor, second.encounterId);
    expect(copy).toMatchObject({ advice: "Rest", diagnoses: [{ description: "Cough" }], medicines: [{ itemId, copiedFrom: copy.day }] });
    await expect(consultation.saveConsultation(h.doctor, second.encounterId, input({ medicines: copy.medicines }))).rejects.toThrow(/accept or remove/);
    const accepted = copy.medicines.map((m) => ({ ...m, copiedFrom: undefined }));
    // Still being taken, so going on needs a reason.
    await expect(consultation.finishConsultation(h.doctor, second.encounterId, input({ medicines: accepted }), true)).rejects.toThrow(/Same medicine/);
    await consultation.finishConsultation(h.doctor, second.encounterId, input({ medicines: accepted.map((m) => ({ ...m, overrideReason: "Continuing" })) }), true);
    expect((await consultation.openConsultation(h.doctor, second.encounterId))!.earlier.map((e) => e.id)).toEqual([first.encounterId]);
  });
});

describe("prescribing", () => {
  it("warns about allergies, interactions, repeats and high risk, and blocks what must not be given", async () => {
    const [a, b, c] = (await Promise.all([medicine(), medicine(), medicine({ isHighRisk: true })])).sort((x, y) => (x.genericName < y.genericName ? -1 : 1));
    await db().medicineInteraction.createMany({ data: [
      { genericA: a.genericName, genericB: b.genericName, level: "CONTRAINDICATED", note: "Test entry" }, { genericA: a.genericName, genericB: c.genericName, level: "MAJOR", note: "Test entry" },
    ] });
    const v = await started();
    await patients.addAllergy(h.doctor, v.patientId, { substance: a.genericName.toUpperCase(), reaction: "Rash", severity: "" });
    const check = (...lines: MedicineLine[]) => prescribing.checkMedicines(h.doctor, { encounterId: v.encounterId }, lines);
    const kinds = async (...lines: MedicineLine[]) => (await check(...lines)).filter((w) => w.kind !== "HIGH_RISK").map((w) => `${w.kind}:${w.weight}`);
    expect(await kinds(line(a.itemId))).toEqual(["ALLERGY:REASON"]);
    expect(await kinds(line(b.itemId), line(b.itemId))).toEqual(["DUPLICATE:REASON"]);
    expect(await kinds(line(b.itemId), line(a.itemId))).toEqual(["ALLERGY:REASON", "INTERACTION:BLOCK"]);
    expect(await kinds(line(c.itemId), line(a.itemId))).toEqual(["ALLERGY:REASON", "INTERACTION:REASON"]);
    const [high] = (await db().item.findMany({ where: { id: { in: [a.itemId, b.itemId, c.itemId] }, isHighRisk: true } }));
    expect((await check(line(high.id))).map((w) => w.kind)).toContain("HIGH_RISK");
    await expect(prescribing.issuePrescription(h.doctor, { encounterId: v.encounterId }, { lines: [line(a.itemId, { overrideReason: "ok" }), line(b.itemId, { overrideReason: "ok", acknowledged: true })], version: 0 })).rejects.toThrow(/cannot be prescribed/);
    await expect(prescribing.checkMedicines(h.nurse, { encounterId: v.encounterId }, [])).rejects.toThrow(AccessDenied);
    await expect(prescribing.searchMedicines(h.desk, "para")).rejects.toThrow(AccessDenied);
    // With the setting off only the rules stay.
    await db().setting.create({ data: { key: "clinical.medicineWarnings", value: false, hospitalId: h.hospitalId } });
    expect(await kinds(line(a.itemId))).toEqual([]);
    await db().setting.create({ data: { key: "clinical.medicineWarnings", value: true, hospitalId: h.hospitalId } });
  });

  it("issues once, is then frozen, can be replaced once, and a medicine can be stopped", async () => {
    const [one, two] = [await medicine(), await medicine()];
    const v = await started();
    const place = { encounterId: v.encounterId };
    const lines = [line(one.itemId), emptyLine({ medicineName: "Fictional syrup", dose: "5", doseUnit: "ml", route: "Oral" })];
    const { won, lost } = await race(prescribing.issuePrescription(h.doctor, place, { lines, version: 0 }), prescribing.issuePrescription(h.doctor, place, { lines: lines.map((l) => ({ ...l })), version: 0 }));
    expect([won.length, lost.length]).toEqual([1, 1]);
    const [issued] = await prescribing.prescriptionsOf(h.pharmacist, { encounterId: v.encounterId });
    expect(issued.lines).toMatchObject([{ itemId: one.itemId, quantity: "10", genericName: one.genericName }, { itemId: null, quantity: null }]);
    await expect(db().prescriptionLine.update({ where: { id: issued.lines[0].id }, data: { days: 9 } })).rejects.toThrow(/cannot be changed/);

    const change = { lines: [line(two.itemId)], reason: "Wrong medicine" };
    await expect(prescribing.replacePrescription(h.doctor2, issued.id, change)).rejects.toThrow(/Take it over/);
    const replaced = await race(prescribing.replacePrescription(h.doctor, issued.id, change), prescribing.replacePrescription(h.doctor, issued.id, change));
    expect([replaced.won.length, replaced.lost.length]).toEqual([1, 1]);
    const all = await prescribing.prescriptionsOf(h.doctor, { encounterId: v.encounterId });
    expect(all.map((p) => p.status)).toEqual(["ISSUED", "REPLACED"]);
    expect((await prescribing.currentMedicines(h.nurse, v.patientId)).map((l) => l.itemId)).toEqual([two.itemId]);

    await expect(prescribing.stopLine(h.nurse, all[0].lines[0].id, "No")).rejects.toThrow(AccessDenied);
    await prescribing.stopLine(h.doctor, all[0].lines[0].id, "Not needed");
    await expect(prescribing.stopLine(h.doctor, all[0].lines[0].id, "Again")).rejects.toThrow(/already/);
    expect(await prescribing.currentMedicines(h.doctor, v.patientId)).toEqual([]);
    expect(await prescribing.prescriptionsOf(other.doctor, { encounterId: v.encounterId })).toEqual([]);
    await expect(prescribing.prescriptionsOf(h.desk, { encounterId: v.encounterId })).rejects.toThrow(AccessDenied);
  });

  it("works for an admission, and shows drafts to clinicians only", async () => {
    const v = await started();
    const account = await db().$transaction((tx) => openAccount(tx, h.desk.userId, { id: v.visitId, patientId: v.patientId, branchId: h.branchId }));
    const stay = await db().admission.create({ data: {
      number: `T-${randomUUID()}`, patientId: v.patientId, visitId: v.visitId, branchId: h.branchId, accountId: account.id, departmentId: h.gen, encounterId: v.encounterId, kind: "PLANNED", mainDoctorId: h.doctor.userId,
    } });
    const place = { admissionId: stay.id };
    const { itemId } = await medicine();
    const draft = await prescribing.savePrescriptionDraft(h.doctor2, place, { lines: [line(itemId, { pattern: "NEEDED", days: "" })], version: 0 });
    expect(await prescribing.prescriptionsOf(h.nurse, place)).toHaveLength(1);
    expect(await prescribing.prescriptionsOf(h.pharmacist, place)).toHaveLength(0);
    await prescribing.issuePrescription(h.doctor2, place, { lines: [line(itemId, { pattern: "NEEDED", days: "" })], version: draft!.version });
    expect(await prescribing.prescriptionsOf(h.pharmacist, place)).toHaveLength(1);
    expect(await prescribing.currentMedicines(h.doctor, v.patientId)).toHaveLength(1);
    await expect(prescribing.savePrescriptionDraft(h.surgeon, place, { lines: [], version: 0 })).rejects.toThrow(AccessDenied);
    await vitals.recordVitals(h.nurse, place, { pulse: "80" });
    await expect(vitals.recordVitals(h.desk, place, { pulse: "80" })).rejects.toThrow(AccessDenied);
    expect(await vitals.vitalsOf(h.nurse, place)).toHaveLength(1);
  });
});

describe("tests", () => {
  it("sends several at once, once, and warns about a repeat", async () => {
    const [cbc, sugar] = [await makeService(h, { departmentId: h.lab, category: "LAB_TEST", price: 100, name: `Blood ${letters()}` }), await makeService(h, { departmentId: h.lab, category: "LAB_TEST" })];
    const scan = await makeService(h, { departmentId: h.rad, category: "IMAGING", module: "radiology" });
    const v = await started();
    const order = { encounterId: v.encounterId, key: randomUUID(), items: [cbc, sugar].map((serviceId) => ({ serviceId, priority: "ROUTINE" })) };
    const { won } = await race(work.raiseRequests(h.doctor, order), work.raiseRequests(h.doctor, order));
    expect(won).toHaveLength(2);
    expect(won[0].map((r) => r.id).sort()).toEqual(won[1].map((r) => r.id).sort());
    expect(await db().serviceRequest.count({ where: { encounterId: v.encounterId } })).toBe(2);
    const again = { ...order, key: randomUUID() };
    await expect(work.raiseRequests(h.doctor, again)).rejects.toThrow(work.AskedBefore);
    await work.raiseRequests(h.doctor, { ...again, repeatAnyway: true });
    const scans = (note?: string) => work.raiseRequests(h.doctor, { encounterId: v.encounterId, key: randomUUID(), items: [{ serviceId: scan, priority: "URGENT", note }] });
    await expect(scans()).rejects.toThrow(/reason for the scan/);
    await scans("Cough");
    const [hit] = await work.findTests(h.doctor, { encounterId: v.encounterId, query: (await db().service.findUniqueOrThrow({ where: { id: cbc } })).name });
    expect(hit).toMatchObject({ id: cbc, group: "LAB", price: "₹100.00" });
    await expect(work.raiseRequests(h.cashier, order)).rejects.toThrow(AccessDenied);
    await expect(work.raiseRequests(other.doctor, order)).rejects.toThrow(/No such encounter/);
  });

  it("a nurse names the doctor, who confirms, and cancelling takes the charge back", async () => {
    const serviceId = await makeService(h, { departmentId: h.lab, category: "LAB_TEST", price: 100 });
    const v = await started();
    const order = { encounterId: v.encounterId, key: randomUUID(), items: [{ serviceId, priority: "ROUTINE" }] };
    await expect(work.raiseRequests(h.nurse, order)).rejects.toThrow(/Choose the doctor/);
    await expect(work.raiseRequests(h.nurse, { ...order, orderedById: h.surgeon.userId })).rejects.toThrow(/doctor of this department/);
    const [request] = await work.raiseRequests(h.nurse, { ...order, orderedById: h.doctor.userId });
    expect((await work.ordersToConfirm(h.doctor)).map((o) => o.id)).toContain(request.id);
    expect((await work.ordersToConfirm(h.doctor2)).map((o) => o.id)).not.toContain(request.id);
    await expect(work.confirmOrders(h.doctor2, [request.id])).rejects.toThrow(/waiting for you/);
    await expect(work.confirmOrders(h.nurse, [request.id])).rejects.toThrow(AccessDenied);
    expect(await work.confirmOrders(h.doctor, [request.id])).toBe(1);

    expect(await work.visitOrders(h.doctor, v.visitId)).toMatchObject([{ id: request.id, mayCancel: true }]);
    await expect(work.cancelRequest(h.tech, request.id, "No")).rejects.toThrow();
    const { won, lost } = await race(work.cancelRequest(h.doctor, request.id, "Not needed"), work.cancelRequest(h.doctor, request.id, "Not needed"));
    expect([won.length, lost.length]).toEqual([1, 1]);
    const charges = await db().charge.findMany({ where: { account: { visitId: v.visitId }, serviceId } });
    expect(charges.reduce((sum, c) => sum + Number(c.total), 0)).toBe(0);
    expect(charges).toHaveLength(2);
  });
});

describe("referrals", () => {
  const send = (encounterId: string, over: Partial<referrals.NewReferral> = {}) => referrals.sendReferral(h.doctor, {
    encounterId, toDepartmentId: h.surg, toDoctorId: "", reason: "Fictional lump", notes: "", urgency: "URGENT", recordIds: [], requestKey: randomUUID(), ...over,
  });

  it("accepting opens the patient to the other doctor, in the same visit", async () => {
    const v = await started();
    const requestKey = randomUUID();
    const { won } = await race(send(v.encounterId, { requestKey }), send(v.encounterId, { requestKey }));
    expect(won[0].id).toBe(won[1].id);
    expect(await consultation.openConsultation(h.surgeon, v.encounterId)).toBeNull();
    // The visit waits for the answer.
    await consultation.finishConsultation(h.doctor, v.encounterId, input(), true);
    expect((await db().visit.findUniqueOrThrow({ where: { id: v.visitId } })).status).toBe("OPEN");
    const incoming = (await referrals.incomingReferrals(h.surgeon)).find((r) => r.id === won[0].id)!;
    expect(incoming).toMatchObject({ reason: "Fictional lump", forMe: false });
    expect((await referrals.incomingReferrals(h.anaesthetist)).map((r) => r.id)).not.toContain(won[0].id);
    await expect(referrals.answerReferral(h.anaesthetist, won[0].id, { accept: true, note: "" })).rejects.toThrow(/No such referral/);
    await expect(referrals.answerReferral(h.theatreNurse, won[0].id, { accept: true, note: "" })).rejects.toThrow(AccessDenied);
    const answered = await race(...[1, 2].map(() => referrals.answerReferral(h.surgeon, won[0].id, { accept: true, note: "" })));
    expect([answered.won.length, answered.lost.length]).toEqual([1, 1]);
    const { encounterId } = answered.won[0];
    expect(await db().encounter.findUniqueOrThrow({ where: { id: encounterId! } })).toMatchObject({ visitId: v.visitId, departmentId: h.surg, providerId: h.surgeon.userId, status: "PLANNED" });
    expect((await consultation.openConsultation(h.surgeon, v.encounterId))!.signed).toHaveLength(1);
  });

  it("shares only what was chosen, needs a reason to decline, and explains an ended visit", async () => {
    const v = await started();
    await consultation.saveConsultation(h.doctor, v.encounterId, input());
    const form = await referrals.referralForm(h.doctor, v.encounterId);
    expect(form.records).toHaveLength(1);
    const { id } = await send(v.encounterId, { recordIds: [form.records[0].id] });
    await expect(send(v.encounterId, { recordIds: [randomUUID()] })).rejects.toThrow(/records again/);
    await expect(send(v.encounterId, { toDepartmentId: other.surg })).rejects.toThrow(/of this branch/);
    await expect(send(v.encounterId, { toDepartmentId: h.gen })).rejects.toThrow(/name the doctor/);
    const shared = async () => (await referrals.incomingReferrals(h.surgeon)).find((r) => r.id === id)!.records;
    expect(await shared()).toMatchObject([{ signed: false, note: null }]);
    await queue.takeOverEncounter(h.doctor2, v.encounterId, "Cover");
    await consultation.finishConsultation(h.doctor2, v.encounterId, input({ noteVersion: 1 }), true);
    expect(await shared()).toMatchObject([{ signed: true, note: { complaint: "Fictional cough" } }]);
    await db().visit.update({ where: { id: v.visitId }, data: { status: "CLOSED", endedAt: new Date() } });
    await expect(referrals.answerReferral(h.surgeon, id, { accept: true, note: "" })).rejects.toThrow(/Reception/);
    // Reception checks the patient in to surgery; accepting then takes that place.
    const back = await makeVisit(h, { patientId: v.patientId, departmentId: h.surg });
    expect((await referrals.answerReferral(h.surgeon, id, { accept: true, note: "" })).encounterId).toBe(back.encounterId);

    const second = await started();
    const { id: declined } = await send(second.encounterId);
    await expect(referrals.answerReferral(h.surgeon, declined, { accept: false, note: "" })).rejects.toThrow(/Reason/);
    await referrals.answerReferral(h.surgeon, declined, { accept: false, note: "Not surgical" });
    expect(await referrals.sentReferrals(h.doctor, second.encounterId)).toMatchObject([{ status: "DECLINED", answerNote: "Not surgical" }]);
  });
});

describe("history", () => {
  it("keeps kinds of history and links an allergy to a known medicine", async () => {
    const { genericName } = await medicine();
    const patientId = await makePatient(h);
    await makeVisit(h, { patientId });
    await patients.addAllergy(h.nurse, patientId, { substance: genericName.toUpperCase(), reaction: "", severity: "" });
    await patients.addCondition(h.nurse, patientId, "Fictional operation", "SURGICAL");
    await expect(patients.addCondition(h.nurse, patientId, "x", "OTHER")).rejects.toThrow(/kind/);
    expect(await patients.clinicalSummary(h.doctor, patientId)).toMatchObject({ status: "RECORDED", allergies: [{ genericName }], conditions: [{ kind: "SURGICAL" }] });
    expect(await patients.clinicalSummary(other.doctor, patientId)).toBeNull();
  });
});

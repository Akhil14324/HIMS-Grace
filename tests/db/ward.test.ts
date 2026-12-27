/** Nursing and discharge against a real database. Every person is fictional. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { balanceOf, postCharge } from "@/modules/billing/accounts";
import { createReportTemplate } from "@/modules/settings/templates";
import * as billing from "@/modules/billing/service";
import * as leaving from "@/modules/discharge/service";
import type { SummaryContent } from "@/modules/discharge/summary";
import * as ipd from "@/modules/inpatient/service";
import * as nursing from "@/modules/nursing/service";
import { emptyLine } from "@/modules/prescribing/policy";
import * as prescribing from "@/modules/prescribing/service";
import { moveStock } from "@/modules/stock/service";
import { recordVitals } from "@/modules/vitals/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeStock, race, short, stockOf, type TestHospital } from "./support";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const n = (value: { toString(): string } | null | undefined) => Number(value ?? 0);
let h: TestHospital, other: TestHospital;

async function admitted(hoursAgo = 0) {
  const patientId = await makePatient(h);
  const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `X-${short()}` } });
  const { id } = await ipd.admit(h.desk, {
    patientId, bedId: bed.id, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, diagnosis: "Test fever", attendantName: "Test Attendant", attendantRelation: "Spouse", attendantPhone: "9000000000", requestKey: randomUUID(),
  });
  if (hoursAgo) {
    const at = new Date(Date.now() - hoursAgo * HOUR);
    await db().bedStay.updateMany({ where: { admissionId: id }, data: { fromAt: at } });
    await db().admission.update({ where: { id }, data: { admittedAt: at } });
  }
  const a = await db().admission.findUniqueOrThrow({ where: { id }, include: { patient: { select: { uhid: true } } } });
  return { ...a, bedId: bed.id, uhid: a.patient.uhid };
}
type Stay = Awaited<ReturnType<typeof admitted>>;
const versionOf = async (id: string) => (await db().admission.findUniqueOrThrow({ where: { id } })).version;

/** An in-patient prescription, issued in the past so that doses are due. */
async function prescribe(a: Stay, over: Record<string, unknown> = {}, hoursAgo = 2, replacesId?: string) {
  const p = await db().prescription.create({ data: {
    number: `T-${randomUUID()}`, patientId: a.patientId, visitId: a.visitId, admissionId: a.id, branchId: h.branchId, doctorId: h.doctor.userId, replacesId,
    prescriptionLines: { create: { rank: 0, medicineName: "Test medicine", doseQuantity: 1, doseUnit: "tablet", everyHours: 1, route: "Oral", ...over } },
  }, include: { prescriptionLines: true } });
  await db().prescription.update({ where: { id: p.id }, data: { status: "ISSUED", issuedAt: new Date(Date.now() - hoursAgo * HOUR) } });
  return { id: p.id, lineId: p.prescriptionLines[0].id };
}
const give = (a: Stay, lineId: string, dueAt: Date | string, over: Partial<nursing.NewDose> = {}, who = h.nurse) =>
  nursing.recordDose(who, { lineId, dueAt: typeof dueAt === "string" ? dueAt : dueAt.toISOString(), status: "GIVEN", patientId: a.uhid, reason: "", checkedById: "", ...over });

const summary = (over: Partial<SummaryContent> = {}): SummaryContent => ({
  fields: { reason: "Fever", findings: "None", diagnosis: "Viral fever", course: "Rest and fluids", treatment: "Paracetamol", condition: "Well", advice: "Rest", review: "After a week", urgentHelp: "Come at any hour" },
  outcome: "IMPROVED", causeOfDeath: "", diedAt: "", results: [], earlier: [], takeHome: [], noMedicines: true, ...over,
});
const sign = (a: Stay, content = summary(), reason?: string) => leaving.saveSummary(h.doctor, a.id, { content, version: 0, sign: true, reason });
const decide = async (a: Stay) => leaving.decideDischarge(h.doctor, a.id, await versionOf(a.id));
const pay = (a: Stay, amount: number) => leaving.takeBalance(h.cashier, a.id, { tender: { mode: "UPI", amount, reference: "TEST" }, requestKey: randomUUID() });
const payAll = async (a: Stay) => { const { patientOwes } = await balanceOf(a.accountId); if (patientOwes.gt(0)) await pay(a, n(patientOwes)); };
const leave = async (a: Stay, who = h.nurse) => leaving.discharge(who, a.id, await versionOf(a.id));
const bill = (a: Stay, who = h.billing, key = randomUUID()) => leaving.issueFinalBill(who, a.id, key);
/** Everything done but the last press. */
async function ready(a: Stay, content = summary()) {
  await decide(a);
  await sign(a, content);
  await bill(a);
  await payAll(a);
}
/** The pharmacy's side of a ward request, which has its own tests. */
async function issueFor(a: Stay, requestId: string, quantity: number, batchId: string) {
  const request = await db().medicineRequest.findUniqueOrThrow({ where: { id: requestId }, include: { medicineRequestLines: true } });
  const [line] = request.medicineRequestLines;
  return db().$transaction(async (tx) => {
    const id = randomUUID();
    await moveStock(tx, h.pharmacist.userId, [{ storeId: h.stores.pharmacy.id, batchId, kind: "SALE", quantity, source: { type: "pharmacy_sale_line", id } }]);
    const sale = await tx.pharmacySale.create({ data: {
      number: `T-${randomUUID()}`, storeId: request.storeId, branchId: h.branchId, accountId: a.accountId, patientId: a.patientId, medicineRequestId: requestId,
      pharmacySaleLines: { create: { id, itemId: line.itemId, batchId, quantity } },
    } });
    await postCharge(tx, h.pharmacist.userId, { accountId: a.accountId, kind: "ITEM", heading: "PHARMACY", description: "Test medicine", unitPrice: 10, quantity, taxIncluded: true, source: { type: "pharmacy_sale_line", id } });
    await tx.medicineRequestLine.update({ where: { id: line.id }, data: { issuedQuantity: quantity } });
    await tx.medicineRequest.update({ where: { id: requestId }, data: { status: "ISSUED", version: { increment: 1 } } });
    return { saleId: sale.id, saleLineId: id, lineId: line.id };
  });
}

beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  const bed = await makeService(h, { name: "Test bed", price: 1000, category: "BED_DAY" });
  await db().bedTypeCharge.create({ data: { bedTypeId: h.bedType.id, serviceId: bed } });
  await db().$executeRaw`UPDATE price SET "effectiveFrom" = '2020-01-01' WHERE "priceListId" = ${h.priceListId}::uuid`;
}, 120_000);

describe("medicine chart", () => {
  it("gives a dose once, however often it is pressed", async () => {
    const a = await admitted();
    const { lineId } = await prescribe(a);
    const chart = await nursing.medicineChart(h.nurse, a.id);
    expect(chart.now.slice(0, 3).map((d) => d.state)).toEqual(["OVERDUE", "OVERDUE", "DUE"].map((s, i) => (i === 1 ? chart.now[1].state : s)));
    const { won, lost } = await race(give(a, lineId, chart.now[0].dueAt), give(a, lineId, chart.now[0].dueAt), give(a, lineId, chart.now[0].dueAt, {}, h.nurse2));
    expect([won.length, lost.length]).toEqual([1, 2]);
    expect(lost[0]).toMatch(/already recorded as given by/);
    expect((await nursing.medicineChart(h.nurse, a.id)).now).toHaveLength(chart.now.length - 1);
  });

  it("refuses without the right Patient ID, and records nothing", async () => {
    const a = await admitted();
    const { lineId } = await prescribe(a);
    const [dose] = (await nursing.medicineChart(h.nurse, a.id)).now;
    await expect(give(a, lineId, dose.dueAt, { patientId: "" })).rejects.toThrow(/Scan or type/);
    await expect(give(a, lineId, dose.dueAt, { patientId: (await admitted()).uhid })).rejects.toThrow(/STOP/);
    expect(await db().medicineAdministration.count({ where: { admissionId: a.id } })).toBe(0);
    await expect(give(a, lineId, dose.dueAt, { status: "HELD", patientId: "" })).rejects.toThrow(/reason/i);
    await give(a, lineId, dose.dueAt, { patientId: ` ${a.uhid.toLowerCase()} ` });
  });

  it("a high-risk medicine needs a second nurse of this patient", async () => {
    const a = await admitted();
    const { itemId } = await makeStock(h, { item: { isHighRisk: true } });
    const { lineId } = await prescribe(a, { itemId });
    const [dose] = (await nursing.medicineChart(h.nurse, a.id)).now;
    await expect(give(a, lineId, dose.dueAt)).rejects.toThrow(/Choose the second nurse/);
    await expect(give(a, lineId, dose.dueAt, { checkedById: h.nurse.userId })).rejects.toThrow(/somebody else/);
    for (const who of [h.theatreNurse, h.desk, other.nurse]) await expect(give(a, lineId, dose.dueAt, { checkedById: who.userId })).rejects.toThrow(/looks after this patient/);
    expect((await give(a, lineId, dose.dueAt, { checkedById: h.nurse2.userId })).checkedById).toBe(h.nurse2.userId);
  });

  it("not too early, not after it was stopped or replaced, and only at a time on the chart", async () => {
    const a = await admitted();
    const later = await prescribe(a, { everyHours: 6 }, 4);
    const dose = (await nursing.medicineChart(h.nurse, a.id)).later[0];
    await expect(give(a, later.lineId, dose.dueAt)).rejects.toThrow(/Too early/);
    await expect(give(a, later.lineId, new Date(Date.now() - 1000))).rejects.toThrow(/not on the chart/);

    const stopped = await prescribe(a);
    await db().prescriptionLine.update({ where: { id: stopped.lineId }, data: { stoppedAt: new Date(Date.now() - 30 * MINUTE), stopReason: "Rash" } });
    const old = (await nursing.medicineChart(h.nurse, a.id)).now.filter((d) => d.lineId === stopped.lineId);
    expect(old.map((d) => d.mayGive)).toEqual([false, false]);
    await expect(give(a, stopped.lineId, old[0].dueAt)).rejects.toThrow(/stopped/);
    await give(a, stopped.lineId, old[0].dueAt, { status: "HELD", reason: "Stopped by the doctor" });

    const first = await prescribe(a, {}, 5);
    await db().prescription.update({ where: { id: first.id }, data: { status: "REPLACED" } });
    await prescribe(a, {}, 3, first.id);
    const chart = await nursing.medicineChart(h.nurse, a.id);
    expect(chart.now.filter((d) => d.lineId === first.lineId)).toHaveLength(2);
    expect(chart.current.some((c) => c.lineId === first.lineId)).toBe(false);
  });

  it("follows the doctor's own screen: issued, then stopped", async () => {
    const a = await admitted();
    await prescribing.issuePrescription(h.doctor, { admissionId: a.id }, { lines: [emptyLine({ medicineName: "Typed medicine", doseUnit: "tablet", route: "Oral", pattern: "HOURS", everyHours: "8" })], version: 0 });
    const [line] = (await nursing.medicineChart(h.nurse, a.id)).current;
    expect(line).toMatchObject({ medicine: "Typed medicine", timing: "1 tablet every 8 hours, for 5 days" });
    await prescribing.stopLine(h.doctor, line.lineId, "Better");
    expect((await nursing.medicineChart(h.nurse, a.id)).current).toHaveLength(0);
  });

  it("a medicine for when it is needed keeps its hours apart", async () => {
    const a = await admitted();
    const { lineId } = await prescribe(a, { whenNeeded: true, everyHours: 6 });
    const { won, lost } = await race(give(a, lineId, ""), give(a, lineId, ""));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]).toMatch(/less than 6 hours ago/);
  });

  it("is closed to other roles, wards and branches", async () => {
    const a = await admitted();
    const { lineId } = await prescribe(a);
    const [dose] = (await nursing.medicineChart(h.nurse, a.id)).now;
    for (const who of [h.desk, h.cashier, h.admin, h.theatreNurse, other.nurse]) {
      await expect(nursing.medicineChart(who, a.id)).rejects.toThrow();
      await expect(give(a, lineId, dose.dueAt, {}, who)).rejects.toThrow();
    }
    await expect(give(a, lineId, dose.dueAt, {}, h.pharmacist)).rejects.toThrow(/permission/);
  });
});

describe("the ward", () => {
  it("lists what each patient needs", async () => {
    const a = await admitted(30);
    await prescribe(a, {}, 3);
    await nursing.addOrder(h.doctor, a.id, { kind: "DIET", description: "Soft diet", orderedById: "" });
    const row = async (who = h.nurse) => (await nursing.wardList(who, { branchId: h.branchId })).rows.find((r) => r.id === a.id);
    const first = await row();
    expect(first).toMatchObject({ vitalsDue: true, newOrders: 2, toReceive: 0, discharge: null });
    expect(first!.doses.overdue).toBeGreaterThanOrEqual(2);
    await recordVitals(h.nurse, { admissionId: a.id }, { pulse: "80", systolic: "120", diastolic: "80" });
    await nursing.markOrdersSeen(h.nurse, a.id);
    await decide(a);
    expect(await row()).toMatchObject({ vitalsDue: false, newOrders: 0, discharge: "decided" });
    expect(await row(h.theatreNurse)).toBeUndefined();
    await expect(row(h.cashier)).rejects.toThrow(/permission/);
  });

  it("assessments are drafted, signed and corrected; the plan is signed by the doctor in charge", async () => {
    const a = await admitted(30);
    const values: Record<string, string> = { pain: "3", fallRisk: "Low", skin: "Intact", diet: "Normal", belongings: "None" };
    const save = (who: typeof h.nurse, type: string, fields: Record<string, string>, over: Partial<{ version: number; sign: boolean; reason: string }> = {}) =>
      nursing.saveDocument(who, a.id, type, { get: (k) => fields[k] ?? "", version: 0, sign: true, ...over });
    await expect(save(h.nurse, "NURSING_ASSESSMENT", values)).rejects.toThrow(/allergies/);
    await save(h.nurse, "NURSING_ASSESSMENT", values, { sign: false });
    // The next shift goes on with it.
    await save(h.nurse2, "NURSING_ASSESSMENT", { ...values, allergiesConfirmed: "yes" }, { version: 1 });
    await expect(save(h.nurse, "NURSING_ASSESSMENT", { ...values, allergiesConfirmed: "yes" })).rejects.toThrow(/Reason/);
    await save(h.nurse, "NURSING_ASSESSMENT", { ...values, pain: "5", allergiesConfirmed: "yes" }, { reason: "Asked again" });

    expect((await nursing.documentsOf(h.nurse, a.id)).assessment).toMatchObject({ late: true, done: false });
    const medical = { complaint: "Fever", examination: "Normal", diagnosis: "Viral fever", plan: "Fluids" };
    await expect(save(h.nurse, "MEDICAL_ASSESSMENT", medical)).rejects.toThrow(/permission/);
    await save(h.doctor2, "MEDICAL_ASSESSMENT", medical);
    const plan = { goals: "No fever", treatment: "Fluids" };
    await expect(save(h.nurse, "CARE_PLAN", plan)).rejects.toThrow(/doctor in charge/);
    await expect(save(h.doctor2, "CARE_PLAN", plan)).rejects.toThrow(/doctor in charge/);
    await save(h.nurse, "CARE_PLAN", plan, { sign: false });
    await save(h.doctor, "CARE_PLAN", plan, { version: 1 });
    expect((await nursing.documentsOf(h.doctor, a.id)).documents.map((d) => d.signed?.number)).toEqual([2, 1, 1]);
  });

  it("notes, orders, fluids and handovers are saved once and corrected in the open", async () => {
    const a = await admitted();
    await Promise.all([1, 2, 3].map(() => nursing.addNote(h.nurse, a.id, "NURSING_NOTE", "Slept well")));
    const [note, ...rest] = await nursing.notesOf(h.nurse, a.id);
    expect(rest).toHaveLength(0);
    await expect(nursing.addNote(h.nurse, a.id, "PROGRESS_NOTE", "x")).rejects.toThrow(/permission/);
    await expect(nursing.amendNote(h.nurse2, note.id, { text: "Slept badly", reason: "x" })).rejects.toThrow(/person who wrote/);
    await nursing.amendNote(h.nurse, note.id, { text: "Slept badly", reason: "Typed wrongly" });

    await expect(nursing.addOrder(h.nurse, a.id, { kind: "DIET", description: "Soft", orderedById: h.surgeon.userId })).rejects.toThrow(/Choose the doctor/);
    const order = await nursing.addOrder(h.nurse, a.id, { kind: "DIET", description: "Soft", orderedById: h.doctor.userId });
    expect((await race(nursing.stopOrder(h.nurse, order.id, "Better"), nursing.stopOrder(h.doctor, order.id, "Better"))).won).toHaveLength(1);

    await Promise.all([1, 2].map(() => nursing.addFluid(h.nurse, a.id, { kind: "in:Drip", amountMl: "500" })));
    const wrong = await nursing.addFluid(h.nurse, a.id, { kind: "out:Urine", amountMl: "300" });
    await nursing.takeBackFluid(h.nurse, wrong.id);
    await expect(nursing.takeBackFluid(h.nurse, wrong.id)).rejects.toThrow(/already taken back/);
    expect((await nursing.fluidsOf(h.nurse, a.id)).totals[0]).toMatchObject({ in: 500, out: 0, balance: 500 });

    const handover = await nursing.giveHandover(h.nurse, a.id, { situation: "Stable", background: "Fever", assessment: "Better", recommendation: "Go on" });
    await expect(nursing.takeHandover(h.nurse, handover.id)).rejects.toThrow(/Somebody else/);
    expect((await race(nursing.takeHandover(h.nurse2, handover.id), nursing.takeHandover(h.doctor, handover.id))).won).toHaveLength(1);
  });

  it("incidents are reviewed by an administrator or that department's manager, not by whoever reported", async () => {
    const a = await admitted();
    const manager = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.gen }), elsewhere = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.lab });
    const input = { branchId: h.branchId, admissionId: a.id, kind: "FALL", severity: "No harm", occurredAt: "2026-01-01T10:00", description: "Slipped", actionTaken: "" };
    const row = await nursing.reportIncident(h.nurse, input);
    expect(row.number).toMatch(/^INC-/);
    await expect(nursing.reportIncident(other.nurse, { ...input, admissionId: "" })).rejects.toThrow(/permission/);
    for (const who of [h.nurse, h.cashier, elsewhere, other.admin]) await expect(nursing.reviewIncident(who, row.id, { note: "x", version: 1 })).rejects.toThrow(/permission/);
    expect((await nursing.listIncidents(elsewhere, h.branchId)).some((r) => r.id === row.id)).toBe(false);
    expect((await race(nursing.reviewIncident(manager, row.id, { note: "Floor dried", version: 1 }), nursing.reviewIncident(h.admin, row.id, { note: "Floor dried", version: 1 }))).won).toHaveLength(1);
  });

  it("asks the pharmacy, receives, sends back and uses ward stock", async () => {
    const a = await admitted();
    const { itemId, batchId } = await makeStock(h, { quantity: 20 });
    const { lineId } = await prescribe(a, { itemId });
    const key = randomUUID();
    const ask = () => nursing.askPharmacy(h.nurse, a.id, { storeId: "", urgent: false, quantities: { [lineId]: "10" }, requestKey: key });
    const [one, two] = [await ask(), await ask()];
    expect(two.id).toBe(one.id);
    const issue = await issueFor(a, one.id, 10, batchId);
    expect((await nursing.wardList(h.nurse, { branchId: h.branchId })).rows.find((r) => r.id === a.id)?.toReceive).toBe(1);
    const receive = () => nursing.receiveMedicines(h.nurse, one.id, { version: 2, lines: [{ lineId: issue.lineId, quantity: "10" }] });
    expect((await race(receive(), receive())).won).toHaveLength(1);
    const before = n((await balanceOf(a.accountId)).charged);
    const back = (quantity: string) => nursing.returnFromWard(h.nurse, issue.saleId, { reason: "Not used", requestKey: randomUUID(), lines: [{ saleLineId: issue.saleLineId, quantity }] });
    await back("4");
    await expect(back("7")).rejects.toThrow();
    expect(before - n((await balanceOf(a.accountId)).charged)).toBe(40);
    expect(await stockOf(h.stores.hold.id, batchId)).toBe(4);

    const gauze = await makeStock(h, { quantity: 5, storeId: h.stores.ward.id, item: { name: "Test gauze", isMedicine: false } });
    const use = { storeId: h.stores.ward.id, itemId: gauze.itemId, quantity: "3", requestKey: randomUUID() };
    await Promise.all([nursing.takeFromStore(h.nurse, a.id, use), nursing.takeFromStore(h.nurse, a.id, use)]);
    expect(await stockOf(h.stores.ward.id, gauze.batchId)).toBe(2);
    await expect(nursing.takeFromStore(h.nurse, a.id, { ...use, requestKey: randomUUID() })).rejects.toThrow(/not enough/);
    await expect(nursing.takeFromStore(h.nurse, a.id, { ...use, storeId: h.stores.theatre.id, requestKey: randomUUID() })).rejects.toThrow(/own ward/);
  });
});

describe("discharge", () => {
  it("bills every charge, closes the stay, and lets only one of two people discharge", async () => {
    const a = await admitted(30);
    await nursing.addOrder(h.doctor, a.id, { kind: "DIET", description: "Soft", orderedById: "" });
    await leaving.issueInterimBill(h.billing, a.id, randomUUID());
    await ready(a);
    const bills = await db().bill.findMany({ where: { accountId: a.accountId }, include: { creditNotes: true } });
    const charges = await db().charge.aggregate({ where: { accountId: a.accountId }, _sum: { total: true } });
    expect(bills.reduce((t, b) => t + n(b.total) - b.creditNotes.reduce((c, x) => c + n(x.amount), 0), 0)).toBe(n(charges._sum.total));
    const view = await leaving.finalBill(h.billing, a.id);
    expect([view.headings.length, n(view.totals.total), n(view.totals.patient), n(view.balance.patientOwes)]).toEqual([view.headings.some((x) => x.heading === "OTHER") ? 10 : 9, 2000, 2000, 0]);

    const version = await versionOf(a.id);
    const { won, lost } = await race(leaving.discharge(h.nurse, a.id, version), leaving.discharge(h.nurse2, a.id, version));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]).toMatch(/already been discharged|has ended/);
    const done = await db().admission.findUniqueOrThrow({ where: { id: a.id }, include: { visit: { include: { encounters: true } }, account: true, bedStays: { include: { bed: true } }, careOrders: true } });
    expect([done.status, done.outcome, done.visit.status, done.account.status, done.bedStays[0].bed.state]).toEqual(["DISCHARGED", "IMPROVED", "CLOSED", "CLOSED", "CLEANING"]);
    expect(done.visit.encounters.every((e) => e.status === "COMPLETED") && !!done.bedStays[0].toAt && !!done.careOrders[0].stoppedAt).toBe(true);
    expect((await leaving.dischargesInProgress(h.admin, h.branchId)).done.some((r) => r.id === a.id)).toBe(true);
  }, 30_000);

  it("the final bill counts credits: a charge taken back after an interim bill", async () => {
    const a = await admitted();
    await leaving.issueInterimBill(h.billing, a.id, randomUUID());
    const [bedDay] = await db().charge.findMany({ where: { accountId: a.accountId } });
    const { reverseCharge } = await import("@/modules/billing/accounts");
    await db().$transaction((tx) => reverseCharge(tx, h.billing.userId, bedDay.id, { reason: "Test", source: { type: "test", id: randomUUID() } }));
    await db().$transaction((tx) => postCharge(tx, h.nurse.userId, { accountId: a.accountId, kind: "SERVICE", heading: "SERVICE", description: "Oxygen", unitPrice: 250, source: { type: "test", id: randomUUID() } }));
    await ready(a);
    const bills = await db().bill.findMany({ where: { accountId: a.accountId }, include: { creditNotes: true } });
    expect(bills.reduce((t, b) => t + n(b.total) - b.creditNotes.reduce((c, x) => c + n(x.amount), 0), 0)).toBe(250);
    expect(n((await leaving.finalBill(h.billing, a.id)).totals.total)).toBe(250);
    await leave(a);
  });

  it("the final bill is issued once and only by the billing desk, after the decision", async () => {
    const a = await admitted();
    await expect(bill(a)).rejects.toThrow(/not decided/);
    await expect(leaving.decideDischarge(h.nurse, a.id, a.version)).rejects.toThrow(/permission/);
    await decide(a);
    for (const who of [h.nurse, h.doctor, h.pharmacist, other.billing]) await expect(bill(a, who)).rejects.toThrow();
    const key = randomUUID();
    expect((await race(bill(a, h.billing, key), bill(a, h.billing, key), bill(a, h.cashier))).won).toHaveLength(3);
    expect(await db().bill.count({ where: { accountId: a.accountId } })).toBe(1);
  });

  it("is refused at each step that is still open", async () => {
    const a = await admitted();
    await expect(leave(a)).rejects.toThrow(/decide the discharge first/);
    const test = await work.raiseRequest(h.doctor, { encounterId: a.encounterId!, serviceId: await makeService(h, { name: "Test blood count", price: 100, departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    await decide(a);
    await expect(leave(a)).rejects.toThrow(/summary is not signed/);
    await sign(a);
    await expect(bill(a)).rejects.toThrow(/Test blood count/);
    await expect(leave(a)).rejects.toThrow(/Still open/);
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: test.id } });
    await work.changeTask(h.tech, task.id, { step: "reject", version: task.version, reason: "Not needed" });

    const { itemId, batchId } = await makeStock(h);
    const { lineId } = await prescribe(a, { itemId });
    const request = await nursing.askPharmacy(h.nurse, a.id, { storeId: "", urgent: true, quantities: { [lineId]: "2" }, requestKey: randomUUID() });
    await expect(bill(a)).rejects.toThrow(/request to the pharmacy/);
    await expect(leaving.confirmStep(h.nurse, a.id, "MEDICINES")).rejects.toThrow(/Receive or withdraw/);
    const issue = await issueFor(a, request.id, 2, batchId);
    await nursing.receiveMedicines(h.nurse, request.id, { version: 2, lines: [{ lineId: issue.lineId, quantity: "2" }] });
    await expect(bill(a)).rejects.toThrow(/nothing unused is left/);
    await leaving.confirmStep(h.nurse, a.id, "MEDICINES");

    await expect(leave(a)).rejects.toThrow(/final bill not issued/);
    await bill(a);
    await expect(leave(a)).rejects.toThrow(/waiting for payment/);
    await leaving.explainDelay(h.billing, a.id, "BILL", "Relative is fetching the card");
    const row = (await leaving.dischargesInProgress(h.nurse, h.branchId)).waiting.find((r) => r.id === a.id)!;
    expect(row.waitsFor.map((s) => [s.step, s.delayReason])).toEqual([["BILL", "Relative is fetching the card"], ["ROOM", null]]);
    // Something charged after the final bill has to be billed too.
    await db().$transaction((tx) => postCharge(tx, h.nurse.userId, { accountId: a.accountId, kind: "SERVICE", heading: "SERVICE", description: "Late", unitPrice: 5, source: { type: "test", id: randomUUID() } }));
    await expect(leave(a)).rejects.toThrow(/charged after the final bill/);
    await bill(a);
    const due = await leaving.askApproval(h.billing, a.id, { kind: "DUE", amount: n((await balanceOf(a.accountId)).patientOwes).toFixed(2), reason: "Pays on Monday", requestKey: randomUUID() });
    await expect(leave(a)).rejects.toThrow(/waiting for payment/);
    await billing.decideApproval(h.admin, due.id, { approve: true, version: 1 });
    await leave(a);
  }, 40_000);

  it("goes on with work still open only when that was approved", async () => {
    const a = await admitted();
    await work.raiseRequest(h.doctor, { encounterId: a.encounterId!, serviceId: await makeService(h, { price: 100, departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    await decide(a);
    const ask = await leaving.askApproval(h.billing, a.id, { kind: "DISCHARGE_OVERRIDE", amount: "", reason: "Report comes later", requestKey: randomUUID() });
    await expect(bill(a)).rejects.toThrow(/Still open/);
    await billing.decideApproval(h.billingHead, ask.id, { approve: true, version: 1 });
    await sign(a);
    await bill(a);
    await payAll(a);
    await leave(a);
  });

  it("pays back what is left of an advance through an approved refund", async () => {
    const a = await admitted();
    await ipd.payAdvance(h.cashier, a.id, { tender: { mode: "UPI", amount: 1500, reference: "TEST" }, key: randomUUID() });
    await ready(a);
    const { patientOwes } = await balanceOf(a.accountId);
    expect(n(patientOwes)).toBe(-500);
    const ask = await leaving.askApproval(h.billing, a.id, { kind: "REFUND", amount: "500", reason: "Advance left", requestKey: randomUUID() });
    await billing.decideApproval(h.billingHead, ask.id, { approve: true, version: 1 });
    await leaving.payBackBalance(h.cashier, a.id, { approvalId: ask.id, mode: "UPI", reference: "R", requestKey: randomUUID() });
    expect(n((await balanceOf(a.accountId)).patientOwes)).toBe(0);
    await leave(a);
  });

  it("the summary needs its fields, issues medicines to take home, and is corrected with a reason", async () => {
    const a = await admitted();
    const home = emptyLine({ medicineName: "Test syrup", doseUnit: "ml", route: "Oral" });
    await expect(sign(a, summary({ fields: { ...summary().fields, advice: "" } }))).rejects.toThrow(/Advice is needed/);
    await expect(sign(a, summary({ noMedicines: false }))).rejects.toThrow(/medicines to take home/);
    await expect(sign(a, summary({ earlier: [{ name: "Metformin", decision: "", note: "" }] }))).rejects.toThrow(/keep, stop or change/);
    await expect(leaving.saveSummary(h.nurse, a.id, { content: summary(), version: 0, sign: true })).rejects.toThrow(/permission/);
    await db().patientAllergy.create({ data: { patientId: a.patientId, substance: "Test syrup", recordedById: h.doctor.userId } });
    // The ward's own course of the same medicine ends with the stay, so it is no duplicate.
    await prescribe(a, { medicineName: "Test syrup" });
    await expect(sign(a, summary({ noMedicines: false, takeHome: [home] }))).rejects.toThrow(/Recorded allergy/);
    await sign(a, summary({ noMedicines: false, takeHome: [{ ...home, overrideReason: "Not a real allergy" }], outcome: "AGAINST_ADVICE" }));
    const issued = () => db().prescription.findMany({ where: { visitId: a.visitId, admissionId: null, status: "ISSUED" }, include: { prescriptionLines: true } });
    expect((await issued()).map((p) => p.prescriptionLines.length)).toEqual([1]);
    expect((await nursing.medicineChart(h.nurse, a.id)).current).toHaveLength(1);
    await expect(sign(a)).rejects.toThrow(/Reason/);
    await sign(a, summary({ noMedicines: false, takeHome: [{ ...home, overrideReason: "Not a real allergy" }], outcome: "AGAINST_ADVICE", causeOfDeath: "" }), "Spelling");
    expect(await db().prescription.count({ where: { visitId: a.visitId, admissionId: null } })).toBe(1);
    await sign(a, summary({ outcome: "AGAINST_ADVICE" }), "No medicine after all");
    expect(await issued()).toHaveLength(0);
    expect((await leaving.summaryForPrint(h.nurse, a.id))?.corrected).toBe(true);
    await decide(a);
    await bill(a);
    await payAll(a);
    await leave(a);
    expect((await db().admission.findUniqueOrThrow({ where: { id: a.id } })).outcome).toBe("AGAINST_ADVICE");
    await expect(sign(a, summary({ outcome: "CURED" }), "x")).rejects.toThrow(/cannot be changed/);
    await sign(a, summary({ outcome: "AGAINST_ADVICE" }), "Spelling again");
  }, 30_000);

  it("the summary offers the signed reports of this stay and the medicines being taken", async () => {
    const a = await admitted();
    await prescribe(a, { medicineName: "Ward tablet", days: 3 });
    const test = await work.raiseRequest(h.doctor, { encounterId: a.encounterId!, serviceId: await makeService(h, { name: "Test haemoglobin", departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    const line = { parameterId: randomUUID(), name: "Haemoglobin", unit: "g/dL", value: "8.1", second: null, range: "12 to 16", flag: "LOW", comment: null };
    const content = { test: "Test haemoglobin", outsideLab: null, sampleNumber: "S", sampleType: "Blood", collectedAt: new Date().toISOString(), receivedAt: null, age: "34 years", method: null, comment: null, criticalAt: null, lines: [line] };
    const report = await db().clinicalRecord.create({ data: {
      type: "LAB_REPORT", patientId: a.patientId, visitId: a.visitId, encounterId: a.encounterId, serviceRequestId: test.id, departmentId: h.lab, branchId: h.branchId,
      clinicalRecordVersions: { create: { number: 1, content, authorId: h.pathologist.userId, status: "SIGNED", signedById: h.pathologist.userId, signedAt: new Date() } },
    } });
    await createReportTemplate(h.admin, h.hospitalId, "DISCHARGE_SUMMARY", { name: "Test wording", serviceCode: "", content: { advice: "Test advice of this hospital" } });
    const form = await leaving.summaryForm(h.doctor, a.id);
    expect(form.content.fields.advice).toBe("Test advice of this hospital");
    expect(form.content.results).toMatchObject([{ id: report.id, text: "Haemoglobin 8.1 g/dL (low)" }]);
    expect(form.content.takeHome.map((l) => [l.medicineName, l.days])).toEqual([["Ward tablet", "3"]]);
    await sign(a, summary({ results: [{ ...form.content.results[0], text: "Changed on the way" }] }));
    expect((await leaving.summaryForPrint(h.nurse, a.id))!.content.results[0].text).toBe("Haemoglobin 8.1 g/dL (low)");
    await expect(leaving.summaryForPrint(h.cashier, a.id)).rejects.toThrow(/permission/);
  });

  it("a death needs its cause and time, and marks the patient's record", async () => {
    const a = await admitted(2);
    const fields = { ...summary().fields, advice: "", review: "", urgentHelp: "" };
    await expect(sign(a, summary({ outcome: "DIED", fields }))).rejects.toThrow(/cause of death/);
    const local = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" }).format(new Date(Date.now() - HOUR)).replace(" ", "T");
    await ready(a, summary({ outcome: "DIED", causeOfDeath: "Test cause", diedAt: local, fields, noMedicines: false }));
    await leave(a);
    const p = await db().patient.findUniqueOrThrow({ where: { id: a.patientId } });
    expect([p.status, Math.round((Date.now() - p.deceasedAt!.getTime()) / HOUR)]).toEqual(["DECEASED", 1]);
    await leaving.undoDischarge(h.admin, a.id, { bedId: a.bedId, reason: "Wrong patient" });
    expect((await db().patient.findUniqueOrThrow({ where: { id: a.patientId } })).status).toBe("ACTIVE");
  });

  it("is undone on the same day by an administrator, and can then be done again", async () => {
    const a = await admitted();
    await nursing.addOrder(h.doctor, a.id, { kind: "DIET", description: "Soft", orderedById: "" });
    await ready(a);
    await leave(a);
    const undo = (who = h.admin, bedId = a.bedId) => leaving.undoDischarge(who, a.id, { bedId, reason: "Pressed by mistake" });
    for (const who of [h.nurse, h.doctor, h.billingHead, other.admin]) await expect(undo(who)).rejects.toThrow();
    const taken = await admitted();
    await expect(undo(h.admin, taken.bedId)).rejects.toThrow(/taken that bed/);
    expect((await race(undo(), undo(h.admin2))).won).toHaveLength(1);
    const back = await db().admission.findUniqueOrThrow({ where: { id: a.id }, include: { visit: { include: { encounters: true } }, account: true, bedStays: { orderBy: { fromAt: "asc" } }, careOrders: true } });
    expect([back.status, back.visit.status, back.account.status, back.bedStays.length, back.careOrders[0].stoppedAt]).toEqual(["ADMITTED", "OPEN", "OPEN", 2, null]);
    expect(back.visit.encounters.map((e) => e.status).sort()).toEqual(["COMPLETED", "IN_PROGRESS"]);
    expect(back.visit.encounters.find((e) => e.id === back.encounterId)?.status).toBe("IN_PROGRESS");
    // The ward has the patient again, and everything is cleared a second time.
    await nursing.addNote(h.nurse, a.id, "NURSING_NOTE", "Back on the ward");
    await decide(a);
    await expect(leave(a)).rejects.toThrow(/summary is not signed/);
    await sign(a, summary(), "Stayed longer");
    await bill(a);
    await payAll(a);
    await leave(a);
    await expect(leave(a)).rejects.toThrow(/ended/);
  }, 30_000);

  it("a discharge of an earlier day stays", async () => {
    const a = await admitted(60);
    await ready(a);
    await leave(a);
    await db().admission.update({ where: { id: a.id }, data: { dischargedAt: new Date(Date.now() - 48 * HOUR) } });
    await expect(leaving.undoDischarge(h.admin, a.id, { bedId: a.bedId, reason: "x" })).rejects.toThrow(/same day/);
  });
});

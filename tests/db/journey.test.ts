/** One fictional patient through every department. At the end the bills, stock, beds and cash must agree with what was done. */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import type { Actor } from "@/modules/access/service";
import { addDays, localParts } from "@/modules/appointments/policy";
import { balanceOf } from "@/modules/billing/accounts";
import * as desk from "@/modules/billing/desk";
import * as billing from "@/modules/billing/service";
import { scroll } from "@/modules/billing/views";
import { asNote } from "@/modules/consultation/policy";
import * as consultation from "@/modules/consultation/service";
import * as leaving from "@/modules/discharge/service";
import * as ipd from "@/modules/inpatient/service";
import * as lab from "@/modules/laboratory/service";
import * as nursing from "@/modules/nursing/service";
import { getPatient } from "@/modules/patients/service";
import * as pharmacy from "@/modules/pharmacy/service";
import { emptyLine } from "@/modules/prescribing/policy";
import * as prescribing from "@/modules/prescribing/service";
import * as queue from "@/modules/queue/service";
import * as rad from "@/modules/radiology/service";
import { REPORTS } from "@/modules/reports/catalogue";
import { viewReport } from "@/modules/reports/service";
import { resultsOf } from "@/modules/results/service";
import * as clinical from "@/modules/theatre/clinical";
import * as theatre from "@/modules/theatre/service";
import * as vitals from "@/modules/vitals/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeStock, stockOf, type TestHospital } from "./support";

const n = (v: { toString(): string } | null | undefined) => Number(v ?? 0);
const cash = (amount: number) => [{ mode: "CASH", amount }], upi = (amount: number) => [{ mode: "UPI", amount, reference: "TEST" }];
const HOUR = 3_600_000;

let h: TestHospital;
let blood: string, xray: string, surgeryId: string;
// A hospital of its own for each run, because the totals at the end are of the whole branch.
beforeEach(async () => {
  h = await makeHospital();
  await db().doctorFee.create({ data: { doctorId: h.doctor.userId, branchId: h.branchId, priceListId: h.priceListId, kind: "FIRST", amount: 500, sharePercent: 50, effectiveFrom: new Date(Date.now() - 24 * HOUR) } });
  blood = await makeService(h, { name: "Test haemoglobin", price: 300, module: "laboratory", category: "LAB_TEST", departmentId: h.lab });
  await db().labTestSetup.create({ data: { serviceId: blood, sampleType: "Blood", container: "Purple top" } });
  await db().testParameter.create({ data: { serviceId: blood, name: "Haemoglobin", unit: "g/dL", rank: 1, referenceRanges: { create: { low: 12, high: 15 } } } });
  xray = await makeService(h, { name: "Test chest X-ray", price: 800, module: "radiology", category: "IMAGING", departmentId: h.rad });
  await db().bedTypeCharge.create({ data: { bedTypeId: h.bedType.id, serviceId: await makeService(h, { name: "Test bed", price: 1000, category: "BED_DAY" }) } });
  const surgery = await makeService(h, { name: "Test appendix removal", price: 25_000, category: "SURGERY", module: "operation-theatre" });
  surgeryId = (await db().surgery.create({ data: { serviceId: surgery, minutes: 60 } })).id;
  await makeService(h, { name: "Test theatre rent", price: 5_000, category: "THEATRE", module: "operation-theatre" });
  await db().$executeRaw`UPDATE price SET "effectiveFrom" = '2020-01-01' WHERE "priceListId" = ${h.priceListId}::uuid`;
}, 180_000);

/** Two people for what one may not do alone, and a third with a counter of their own in the pharmacy. */
async function superAdmins(): Promise<Record<Exclude<{ [K in keyof TestHospital]: TestHospital[K] extends Actor ? K : never }[keyof TestHospital], never>, Actor>> {
  const [one, two, three] = [await actor("SUPER_ADMIN"), await actor("SUPER_ADMIN"), await actor("SUPER_ADMIN")];
  return Object.fromEntries(Object.entries(h).flatMap(([key, value]) => (value && typeof value === "object" && "grants" in value ? [[key, key === "billingHead" ? two : key === "pharmacist" ? three : one]] : []))) as never;
}

describe("a patient's journey", () => {
  it.each(["by the staff of each department", "by Super Admins alone"])("%s: registers, pays, is examined, tested, treated, admitted, operated on and discharged, and every total agrees", async (by) => {
    const as = by.includes("Super") ? await superAdmins() : h;
    const medicine = await makeStock(h, { quantity: 100, mrp: 10 });
    const gauze = await makeStock(h, { quantity: 5, mrp: 50, storeId: h.stores.theatre.id, item: { name: "Test gauze", isMedicine: false } });
    const tablets = (over = {}) => emptyLine({ itemId: medicine.itemId, medicineName: "Test medicine", dose: "1", doseUnit: "tablet", morning: "1", night: "1", days: "5", route: "Oral", ...over });
    await billing.startCounter(as.desk, { branchId: h.branchId, counter: "1", openingCash: 1000 });
    await billing.startCounter(as.pharmacist, { branchId: h.branchId, counter: "Pharmacy", openingCash: 200 });

    // ── Reception: registered, 500 taken in cash, and in the queue ──
    const patientId = await makePatient(h);
    const op = await desk.saveVisit(as.desk, {
      patientId, departmentId: h.gen, providerId: h.doctor.userId, type: "OUTPATIENT", kind: "", caseType: "GENERAL", reason: "Pain", origin: "", referrerId: "", isConfidential: false,
      payerId: "", coverageId: "", tenders: cash(500), concession: "", due: "", approvalReason: "", payLater: false, requestKey: randomUUID(),
    });
    const { id: encounterId, visitId } = await db().encounter.findFirstOrThrow({ where: { patientId } });

    // ── Nurse and doctor: readings, a blood test and an X-ray ──
    await vitals.recordVitals(as.nurse, { encounterId }, { pulse: "88", temperatureC: "37.8" });
    if (as.doctor !== h.doctor) await queue.takeOverEncounter(as.doctor, encounterId, "The doctor is away");
    await queue.startConsultation(as.doctor, encounterId);
    const [bloodOrder, scan] = [blood, xray].map((serviceId) => ({ serviceId, priority: "ROUTINE", note: "Pain" }));
    const orders = await work.raiseRequests(as.doctor, { encounterId, key: randomUUID(), items: [bloodOrder, scan] });
    const rows = await db().serviceRequest.findMany({ where: { id: { in: orders.map((o) => o.id) } } });
    const bloodId = rows.find((r) => r.serviceId === blood)!.id, scanId = rows.find((r) => r.serviceId === xray)!.id;

    // ── The laboratory waits until billing has the money ──
    await expect(lab.collect(as.tech, [bloodId])).rejects.toThrow(/payment is due/);
    await db().$transaction((tx) => billing.billAndPay(tx, h.cashier, op.accountId, { tenders: upi(1100), requestKey: randomUUID() }));
    const [sample] = await lab.collect(as.tech, [bloodId]);
    await lab.receiveSample(as.tech, sample.id, 1);
    const [line] = await db().testParameter.findMany({ where: { serviceId: blood } });
    await lab.signResults(as.pathologist, bloodId, (await lab.saveResults(as.tech, bloodId, { version: 0, values: { [line.id]: "11.2" } })).version);
    const answers = Object.fromEntries((await rad.openScan(as.radTech, scanId)).questions.map((q) => [q, "no"]));
    await rad.startScan(as.radTech, scanId, { answers, version: 0 });
    await rad.finishScan(as.radTech, scanId, { films: 1, version: 1 });
    await rad.signScanReport(as.radiologist, scanId, (await rad.saveReport(as.radiologist, scanId, { history: "Pain", technique: "Frontal view", findings: "Clear lungs", impression: "Normal", urgent: false, version: 0 })).version);
    expect((await resultsOf(as.doctor, patientId)).length).toBe(2);

    // ── Doctor: medicines, and advice to be admitted ──
    await ipd.adviseAdmission(as.doctor, { encounterId, reason: "Test appendicitis", expectedDays: "3", bedTypeId: h.bedType.id, priority: "URGENT" });
    await consultation.finishConsultation(as.doctor, encounterId, {
      note: { ...asNote(null), complaint: "Pain", diagnoses: [{ kind: "PROVISIONAL", description: "Appendicitis (fictional)", code: "" }] }, noteVersion: 0, medicines: [tablets()], medicinesVersion: 0,
    }, false);

    // ── Pharmacy: ten tablets for cash, four come back and are paid back ──
    const rx = await db().prescription.findFirstOrThrow({ where: { visitId, status: "ISSUED" }, include: { prescriptionLines: true } });
    const sold = await pharmacy.sell(as.pharmacist, { storeId: h.stores.pharmacy.id, prescriptionId: rx.id, tenders: cash(100), requestKey: randomUUID(), lines: [{ batchId: medicine.batchId, quantity: 10, prescriptionLineId: rx.prescriptionLines[0].id }] });
    const saleLineId = (await pharmacy.getSale(as.pharmacist, sold.id))!.lines[0].id;
    await pharmacy.returnSale(as.pharmacist, sold.id, { reason: "Being admitted", requestKey: randomUUID(), lines: [{ saleLineId, quantity: 4, sealed: true }] });
    const [refund] = (await pharmacy.getSale(as.pharmacist, sold.id))!.approvals;
    await billing.decideApproval(as.billingHead, refund.id, { approve: true, version: refund.version });
    await pharmacy.payBack(as.pharmacist, sold.id, refund.id, { mode: "CASH", reference: "", requestKey: randomUUID() });
    expect(await stockOf(h.stores.pharmacy.id, medicine.batchId)).toBe(94);

    // ── Admission with an advance; thirty hours later the patient changes beds ──
    const [from, to] = h.beds;
    const { id } = await ipd.admit(as.desk, {
      patientId, bedId: from.id, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, secondDoctor: `${h.surg}:${h.surgeon.userId}`,
      attendantName: "Test Attendant", attendantRelation: "Spouse", attendantPhone: "9000000000", advance: { mode: "CASH", amount: 5000 }, requestKey: randomUUID(),
    });
    const earlier = new Date(Date.now() - 30 * HOUR);
    await db().bedStay.updateMany({ where: { admissionId: id }, data: { fromAt: earlier } });
    await db().admission.update({ where: { id }, data: { admittedAt: earlier } });
    const stay = async () => db().admission.findUniqueOrThrow({ where: { id } });
    await ipd.transferBed(as.nurse, id, { bedId: to.id, reason: "Nearer the nurses", version: (await stay()).version });
    const { accountId, visitId: ipVisit } = await stay();

    // ── Ward: eight tablets asked for, one given, three sent back ──
    await prescribing.issuePrescription(as.doctor, { admissionId: id }, { lines: [tablets({ overrideReason: "Continued" })], version: 0 });
    const ward = await db().prescriptionLine.findFirstOrThrow({ where: { prescription: { admissionId: id, status: "ISSUED" } } });
    const asked = await nursing.askPharmacy(as.nurse, id, { storeId: h.stores.pharmacy.id, urgent: false, quantities: { [ward.id]: "8" }, requestKey: randomUUID() });
    const { lines: [wanted] } = (await pharmacy.getMedicineRequest(as.pharmacist, asked.id))!;
    const issued = await pharmacy.issueMedicines(as.pharmacist, asked.id, { version: 1, requestKey: randomUUID(), lines: [{ lineId: wanted.id, batchId: medicine.batchId, quantity: 8 }] });
    await nursing.receiveMedicines(as.nurse, asked.id, { version: 2, lines: [{ lineId: wanted.id, quantity: "8" }] });
    const issuedLine = await db().pharmacySaleLine.findFirstOrThrow({ where: { saleId: issued.id } });
    await nursing.returnFromWard(as.nurse, issued.id, { reason: "Not used", requestKey: randomUUID(), lines: [{ saleLineId: issuedLine.id, quantity: "3" }] });
    const back = (await pharmacy.wardReturns(as.pharmacist, h.branchId)).find((r) => r.batch.id === medicine.batchId)!;
    await pharmacy.checkWardReturn(as.pharmacist, back.id, true);

    // ── Surgery ──
    const booking = await theatre.createBooking(as.surgeon, {
      theatreId: h.theatre.id, date: addDays(localParts(new Date(), "Asia/Kolkata").date, 1), time: "09:00", minutes: 60, visitId: ipVisit, departmentId: h.surg, surgeryIds: [surgeryId], sides: { [surgeryId]: "RIGHT" }, diagnosis: "Appendicitis (fictional)",
      anaesthesia: "GENERAL", team: [{ userId: h.surgeon.userId, role: "SURGEON" }, { userId: h.anaesthetist.userId, role: "ANAESTHETIST" }], requestKey: randomUUID(),
    });
    const version = async () => ({ version: (await db().surgeryBooking.findUniqueOrThrow({ where: { id: booking.id } })).version });
    const check = async (stage: "SIGN_IN" | "TIME_OUT" | "SIGN_OUT") => clinical.recordChecklist(as.theatreNurse, booking.id, { stage, answers: (await clinical.papersOf(as.theatreNurse, booking.id))!.questions[stage].map((question) => ({ question, answer: "YES" })) });
    const consent = (who: Actor, kind: string) => clinical.giveConsent(who, booking.id, { kind, procedure: "Appendix removal", language: "English", risksExplained: true, givenBy: "PATIENT" });
    await clinical.saveAssessment(as.anaesthetist, booking.id, { version: 0, signed: 0, sign: true, fields: { history: "None", examination: "Normal", airway: "Mallampati I", riskGrade: "ASA I", plan: "General", outcome: "FIT" } });
    await consent(as.surgeon, "SURGERY");
    await consent(as.anaesthetist, "ANAESTHESIA");
    await check("SIGN_IN");
    await theatre.startSurgery(as.theatreNurse, booking.id, await version());
    await check("TIME_OUT");
    await theatre.recordItemsUsed(as.theatreNurse, booking.id, { storeId: h.stores.theatre.id, items: [{ itemId: gauze.itemId, quantity: "2" }], requestKey: randomUUID() });
    expect(await theatre.finishSurgery(as.theatreNurse, booking.id, await version())).toEqual([]);
    await check("SIGN_OUT");
    await theatre.toRecovery(as.theatreNurse, booking.id, await version());
    await leaving.decideDischarge(as.doctor, id, (await stay()).version);
    // Nobody can be billed for the last time or leave while still in recovery.
    await expect(leaving.issueFinalBill(as.billing, id, randomUUID())).rejects.toThrow(/Still open/);
    await clinical.saveTheatreNote(as.surgeon, booking.id, { version: 0, signed: 0, sign: true, implants: [], fields: { firstCut: "09:10", procedure: "Appendix removed", findings: "Inflamed", diagnosisAfter: "Appendicitis", plan: "Fluids", bloodLossMl: "50" } });
    await clinical.saveAnaesthesia(as.anaesthetist, booking.id, { type: "GENERAL", preInduction: {}, medicines: [], events: "", afterStatus: "Awake", fitToLeave: true, sign: true, version: 0 });
    await theatre.leaveRecovery(as.theatreNurse, booking.id, await version());

    // ── Billing: a concession of 2,000 approved by the head ──
    const concession = await billing.requestApproval(as.billing, { kind: "CONCESSION", accountId, amount: 2000, reason: "Hardship" });
    await billing.decideApproval(as.billingHead, concession.id, { approve: true, version: 1 });

    // ── Discharge ──
    const prepared = await leaving.summaryForm(as.doctor, id);
    expect(prepared.content.fields.procedures).toMatch(/Appendix removed/);
    await leaving.saveSummary(as.doctor, id, { version: 0, sign: true, content: { ...prepared.content, outcome: "IMPROVED", noMedicines: true, takeHome: [], earlier: prepared.content.earlier.map((e) => ({ ...e, decision: "STOP", note: "" })),
      fields: { ...prepared.content.fields, reason: "Pain", findings: "None", diagnosis: "Appendicitis (fictional)", course: "Surgery", treatment: "Surgery", condition: "Well", advice: "Rest", review: "After a week", urgentHelp: "Come at any hour" } } });
    await leaving.confirmStep(as.nurse, id, "MEDICINES");
    const final = await leaving.issueFinalBill(as.billing, id, randomUUID());
    await expect(leaving.discharge(as.nurse, id, (await stay()).version)).rejects.toThrow(/not settled/);

    const total = 2 * 1000 + 5 * 10 + 25_000 + 5_000 + 2 * 50 - 2000;
    expect(n(final!.total)).toBe(total);
    await leaving.takeBalance(as.cashier, id, { tender: upi(total - 5000)[0], requestKey: randomUUID() });
    await leaving.discharge(as.nurse, id, (await stay()).version);

    // ── Everything agrees ──
    const done = await db().admission.findUniqueOrThrow({ where: { id }, include: { visit: { include: { encounters: true } }, account: true } });
    expect([done.status, done.visit.status, done.account.status, done.visit.encounters.some((e) => e.status === "PLANNED" || e.status === "IN_PROGRESS")]).toEqual(["DISCHARGED", "CLOSED", "CLOSED", false]);
    const accounts = await db().patientAccount.findMany({ where: { patientId }, include: { bills: { include: { creditNotes: true } } } });
    expect(accounts).toHaveLength(2);
    const billed = (a: (typeof accounts)[number]) => a.bills.reduce((t, b) => t + n(b.total) - b.creditNotes.reduce((c, x) => c + n(x.amount), 0), 0);
    for (const a of accounts) {
      const b = await balanceOf(a.id);
      expect([n(b.patientOwes), n(b.unbilled), n(b.charged)]).toEqual([0, 0, billed(a)]);
    }
    const outpatient = 500 + 300 + 800 + 10 * 10 - 4 * 10;
    expect(accounts.map(billed).sort((a, b) => a - b)).toEqual([outpatient, total]);

    // Beds: both to be cleaned, nobody in them, and no moment in two beds.
    const beds = await db().bed.findMany({ where: { id: { in: [from.id, to.id] } } });
    expect(beds.map((b) => b.state)).toEqual(["CLEANING", "CLEANING"]);
    const stays = await db().bedStay.findMany({ where: { admissionId: id }, orderBy: { fromAt: "asc" } });
    expect([stays.length, stays[0].toAt?.getTime(), stays[1].toAt?.getTime()]).toEqual([2, stays[1].fromAt.getTime(), done.dischargedAt!.getTime()]);

    // Stock: every balance is the sum of its movements.
    expect([await stockOf(h.stores.pharmacy.id, medicine.batchId), await stockOf(h.stores.hold.id, medicine.batchId), await stockOf(h.stores.theatre.id, gauze.batchId)]).toEqual([100 - 10 + 4 - 8 + 3, 0, 3]);
    for (const b of await db().stockBalance.findMany({ where: { store: { branchId: h.branchId } } })) {
      expect(n((await db().stockMovement.aggregate({ where: { storeId: b.storeId, batchId: b.batchId }, _sum: { quantity: true } }))._sum.quantity)).toBe(n(b.quantity));
    }

    // Money: the collection report is what was billed, and each counter closes with nothing missing.
    const report = await scroll(as.billingHead, { branchId: h.branchId, from: new Date(Date.now() - 24 * HOUR), to: new Date(Date.now() + 24 * HOUR) });
    expect(n(report.net)).toBe(outpatient + total);
    for (const [who, expected] of [[as.desk, 1000 + 500 + 5000], [as.pharmacist, 200 + 100 - 40]] as const) {
      const session = await db().cashierSession.findFirstOrThrow({ where: { cashierId: who.userId } });
      await billing.closeCounter(who, session.id, { countedCash: expected, version: session.version });
      const closed = await db().cashierSession.findUniqueOrThrow({ where: { id: session.id } });
      expect([n(closed.expectedCash), n(closed.countedCash)]).toEqual([expected, expected]);
    }

    // Every report opens, in every grouping, and says the same as the records.
    const today = localParts(new Date(), "Asia/Kolkata").date;
    const shown = new Map<string, Awaited<ReturnType<typeof viewReport>>>();
    for (const r of REPORTS) {
      for (const by of Object.keys(r.by ?? { "": "" })) {
        shown.set(by ? `${r.key}:${by}` : r.key, await viewReport(as.admin, r.key, { branch: h.branchId, from: addDays(today, -3), to: addDays(today, 2), ...(by ? { by } : {}) }));
      }
    }
    const totalOf = (key: string, column: string) => n(shown.get(key)!.totals.find((t) => t.key === column)!.value as string);
    for (const by of ["day", "cashier", "mode"]) expect(totalOf(`collections:${by}`, "net")).toBe(outpatient + total);
    for (const by of ["department", "doctor", "service", "payer", "heading", "day"]) expect(totalOf(`income:${by}`, "total")).toBe(outpatient + total);
    expect(totalOf("tax:rate", "total")).toBe(outpatient + total);
    expect([totalOf("concessions", "amount"), totalOf("refunds", "amount"), totalOf("dues:account", "owed"), totalOf("counters", "difference")]).toEqual([2000, 40, 0, 0]);
    expect(totalOf("pharmacy-sales:item", "total")).toBe(60 + 50 + 100);
    // The accountant's day book: both sides equal on every day, and the income is the same as in the Income report.
    for (const by of ["day", "ledger"]) expect(totalOf(`daybook:${by}`, "debit")).toBe(totalOf(`daybook:${by}`, "credit"));
    const book = shown.get("daybook:ledger")!.rows, side = (test: RegExp) => book.filter((r) => test.test(String(r.ledger))).reduce((t, r) => t + n(r.credit as string) - n(r.debit as string), 0);
    expect(side(/^(Income|GST on sales)/)).toBe(outpatient + total);
    expect(-side(/^(Cash|UPI|Bank|Card|Cheque)$/)).toBe(outpatient + total);
    expect(side(/^Patients and payers$/)).toBe(0);
    expect(shown.get("medicine-returns")!.rows.map((r) => [n(r.quantity as string), r.again])).toEqual([[3, "Yes"], [4, "Yes"]]);
    expect(shown.get("below-minimum")!.count).toBe(0);
    expect(shown.get("surgeries:all")!.rows).toMatchObject([{ procedures: "Test appendix removal, right side", surgeon: (await db().user.findUniqueOrThrow({ where: { id: h.surgeon.userId } })).name, status: "COMPLETED" }]);
    expect(shown.get("discharges:list")!.rows).toMatchObject([{ outcome: "IMPROVED" }]);

    // The log says who did what, without the patient's name.
    const log = await db().auditLog.findMany({ where: { patientId } });
    const { givenName, familyName, uhid } = (await getPatient(as.desk, patientId))!;
    expect(log.length).toBeGreaterThan(40);
    for (const secret of [givenName!, familyName!, uhid]) expect(JSON.stringify(log.map((l) => l.metadata))).not.toContain(secret);
  }, 90_000);
});

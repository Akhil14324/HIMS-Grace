/** The OP counter and billing: new visits with their money, pay-first gates, approvals, packages, claims and collections. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { balanceOf, isSettled } from "@/modules/billing/accounts";
import * as claims from "@/modules/billing/claims";
import * as desk from "@/modules/billing/desk";
import { consultationPaid, orderPaid } from "@/modules/billing/gates";
import * as billing from "@/modules/billing/service";
import * as views from "@/modules/billing/views";
import * as queue from "@/modules/queue/service";
import { saveSetting } from "@/modules/settings/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeVisit, race, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
const from = new Date(Date.now() - 86_400_000);
const n = (value: { toString(): string } | null) => Number(value);
const fee = (hospital: TestHospital, doctorId: string, kind: "FIRST" | "FOLLOW_UP" | "EMERGENCY", amount: number) =>
  db().doctorFee.create({ data: { doctorId, branchId: hospital.branchId, priceListId: hospital.priceListId, kind, amount, sharePercent: 50, effectiveFrom: from } });
beforeAll(async () => {
  h = await makeHospital();
  other = await makeHospital();
  for (const [kind, amount] of [["FIRST", 500], ["FOLLOW_UP", 300], ["EMERGENCY", 800]] as const) await fee(h, h.doctor.userId, kind, amount);
}, 120_000);

const upi = (amount: number) => [{ mode: "UPI", amount: String(amount), reference: "TEST" }];
const form = (patientId: string, over: Partial<desk.NewVisit> = {}): desk.NewVisit => ({
  patientId, departmentId: h.gen, providerId: h.doctor.userId, type: "OUTPATIENT", kind: "", caseType: "GENERAL", reason: "", origin: "", referrerId: "", isConfidential: false,
  payerId: "", coverageId: "", tenders: upi(500), concession: "", due: "", approvalReason: "", payLater: false, requestKey: randomUUID(), ...over,
});
const save = async (over: Partial<desk.NewVisit> = {}) => { const patientId = over.patientId ?? await makePatient(h); return { patientId, ...(await desk.saveVisit(h.desk, form(patientId, over))) }; };
const approve = async (id: string, who = h.admin) => billing.decideApproval(who, id, { approve: true, version: (await db().approvalRequest.findUniqueOrThrow({ where: { id } })).version });
const owes = async (accountId: string) => n((await balanceOf(accountId)).patientOwes);
const consultation = (accountId: string) => db().charge.findFirstOrThrow({ where: { accountId, kind: "CONSULTATION", reversesId: null } });
const gate = (id: string) => db().$transaction((tx) => consultationPaid(tx, id));
const order = async (encounterId: string, price: number, over: { quantity?: number; name?: string } = {}) => {
  const serviceId = await makeService(h, { price, departmentId: h.lab, name: over.name });
  const made = await work.raiseRequest(h.doctor, { encounterId, serviceId, priority: "ROUTINE", key: randomUUID(), quantity: over.quantity });
  return { id: made.id, chargeId: (await db().charge.findFirstOrThrow({ where: { sourceId: made.id } })).id };
};
const payer = (over: object = {}) => db().payer.create({ data: { hospitalId: h.hospitalId, code: randomUUID().slice(0, 8), name: "Test insurer (fictional)", type: "INSURANCE", payerSharePercent: 80, ...over } });

describe("a new visit at the counter", () => {
  it("saves the visit, token, charge, bill and payments together, with what was asked", async () => {
    const saved = await save({ reason: "Cough", caseType: "MEDICO_LEGAL", origin: "Referral", isConfidential: true, tenders: [{ mode: "CARD", amount: "200", reference: "A" }, ...upi(300)] });
    const visit = await db().visit.findFirstOrThrow({ where: { patientId: saved.patientId }, include: { encounters: true, queueEntries: true } });
    expect(visit).toMatchObject({ reason: "Cough", caseType: "MEDICO_LEGAL", origin: "Referral", isConfidential: true });
    expect(visit.encounters[0].consultationKind).toBe("FIRST");
    expect(visit.queueEntries).toHaveLength(1);
    const charge = await consultation(saved.accountId);
    expect([n(charge.total), n(charge.doctorShare), charge.doctorId]).toEqual([500, 250, h.doctor.userId]);
    expect(await db().payment.count({ where: { accountId: saved.accountId } })).toBe(2);
    expect(saved.billId).toBeTruthy();
    expect(await owes(saved.accountId)).toBe(0);
  });

  it("pressing twice at the same moment makes one of everything", async () => {
    const input = form(await makePatient(h));
    const results = await Promise.all([desk.saveVisit(h.desk, input), desk.saveVisit(h.desk, input), desk.saveVisit(h.desk, input)]);
    expect(new Set(results.map((r) => r.billId)).size).toBe(1);
    expect(await db().visit.count({ where: { patientId: input.patientId } })).toBe(1);
    expect(await db().payment.count({ where: { account: { patientId: input.patientId } } })).toBe(1);
  });

  it("two desks for one patient: one visit, and the second takes no money", async () => {
    const patientId = await makePatient(h);
    const desk2 = await actor("RECEPTIONIST", { branchId: h.branchId });
    const results = await Promise.all([desk.saveVisit(h.desk, form(patientId)), desk.saveVisit(desk2, form(patientId))]);
    expect(results.filter((r) => r.already)).toHaveLength(1);
    expect(await db().payment.count({ where: { account: { patientId } } })).toBe(1);
  });

  it("keeps nothing when the money is wrong or missing", async () => {
    const patientId = await makePatient(h);
    await expect(desk.saveVisit(h.desk, form(patientId, { tenders: upi(100) }))).rejects.toThrow(/400.00 is still to be paid/);
    await expect(desk.saveVisit(h.desk, form(patientId, { tenders: upi(600) }))).rejects.toThrow(/more than is owed/);
    await expect(desk.saveVisit(h.desk, form(patientId, { tenders: [{ mode: "CASH", amount: "500" }] }))).rejects.toThrow(/Open your counter/);
    await expect(desk.saveVisit(h.desk, form(patientId, { providerId: "" }))).rejects.toThrow(/Choose the doctor/);
    expect(await db().visit.count({ where: { patientId } })).toBe(0);
  });

  it("refuses other roles and another branch", async () => {
    const input = form(await makePatient(h));
    await expect(desk.saveVisit(h.cashier, input)).rejects.toThrow(/permission/);
    await expect(desk.saveVisit(h.nurse, input)).rejects.toThrow(/permission/);
    await expect(desk.saveVisit(other.desk, input)).rejects.toThrow(/permission/);
    await expect(desk.quoteVisit(h.nurse, { ...input })).rejects.toThrow(/permission/);
  });

  it("charges a free follow-up at nothing, and says so", async () => {
    const first = await save();
    await queue.startConsultation(h.doctor, first.encounterId!);
    await queue.completeConsultation(h.doctor, first.encounterId!, true);
    const q = { patientId: first.patientId, departmentId: h.gen, providerId: h.doctor.userId, type: "OUTPATIENT", kind: "", payerId: "" };
    expect(await desk.quoteVisit(h.desk, q)).toMatchObject({ suggested: "FOLLOW_UP", free: true, patient: "0.00" });
    expect(await desk.quoteVisit(h.desk, { ...q, kind: "FIRST" })).toMatchObject({ free: false, patient: "500.00" });
    const again = await save({ patientId: first.patientId, tenders: [] });
    const charge = await db().charge.findFirstOrThrow({ where: { sourceType: "encounter", sourceId: again.encounterId! } });
    expect([n(charge.total), charge.description]).toEqual([0, expect.stringContaining("free follow-up")]);
    expect((await gate(again.encounterId!)).paid).toBe(true);
  });

  it("splits the fee with a payer, and needs the letter where the payer asks for one", async () => {
    const p = await payer({ discountPercent: 10 });
    const saved = await save({ payerId: p.id, tenders: upi(90) });
    const balance = await balanceOf(saved.accountId);
    expect([n(balance.patientOwes), n(balance.payerOwes)]).toEqual([0, 360]);
    const strict = await payer({ letterRequired: true });
    await expect(save({ payerId: strict.id, tenders: [] })).rejects.toThrow(/letter number/);
    const inpatientOnly = await payer({ allowsOp: false });
    await expect(save({ payerId: inpatientOnly.id, tenders: [] })).rejects.toThrow(/does not pay for out-patients/);
  });

  it("an emergency may pay later, and is seen at once", async () => {
    const saved = await save({ type: "EMERGENCY", tenders: [], payLater: true });
    expect(saved.waiting).toBe("LATER");
    expect(await owes(saved.accountId)).toBe(800);
    await queue.startConsultation(h.doctor, saved.encounterId!);
  });

  it("without a doctor the fee is charged when one starts", async () => {
    const saved = await save({ type: "EMERGENCY", providerId: "", tenders: [] });
    expect(saved.waiting).toBe("NO_PRICE");
    await queue.startConsultation(h.doctor, saved.encounterId!);
    expect(await owes(saved.accountId)).toBe(800);
  });

  it("checks in a booking with its doctor and takes the fee; the plain walk-in is refused meanwhile", async () => {
    const patientId = await makePatient(h);
    const start = new Date();
    const booking = await db().appointment.create({ data: {
      number: `T-${randomUUID().slice(0, 8)}`, patientId, branchId: h.branchId, departmentId: h.gen, providerId: h.doctor.userId, scheduledStart: start, scheduledEnd: new Date(start.getTime() + 900_000), status: "BOOKED",
    } });
    await expect(desk.saveVisit(h.desk, form(patientId))).rejects.toThrow(/has appointment/);
    await expect(desk.saveVisit(h.desk, form(await makePatient(h), { appointmentId: booking.id }))).rejects.toThrow(/No such appointment/);
    const saved = await save({ patientId, appointmentId: booking.id, departmentId: "", providerId: "" });
    expect([saved.billId === null, await owes(saved.accountId)]).toEqual([false, 0]);
    expect((await db().appointment.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CHECKED_IN");
  });
});

describe("pay first", () => {
  it("an unpaid walk-in waits, shows as due in the queue, and starts once paid", async () => {
    const v = await makeVisit(h, { doctor: h.doctor });
    const row = async () => (await queue.listQueue(h.desk, { branchId: h.branchId, timeZone: "Asia/Kolkata" })).find((r) => r.encounterId === v.encounterId)!;
    expect((await row()).paymentDue).toBe(true);
    await expect(queue.startConsultation(h.doctor, v.encounterId)).rejects.toThrow(/Payment due/);
    const { accountId, id } = await db().charge.findFirstOrThrow({ where: { sourceId: v.encounterId } });
    await desk.billNow(h.cashier, accountId, { tenders: upi(500), chargeIds: [id], requestKey: randomUUID() });
    expect((await row()).paymentDue).toBe(false);
    await queue.startConsultation(h.doctor, v.encounterId);
  });

  it("the branch's setting turns it off", async () => {
    await fee(other, other.doctor.userId, "FIRST", 100);
    const v = await makeVisit(other, { doctor: other.doctor });
    expect((await gate(v.encounterId)).paid).toBe(false);
    await saveSetting(other.admin, "billing.payBeforeConsultation", { branchId: other.branchId }, "false");
    expect((await gate(v.encounterId)).paid).toBe(true);
  });

  it("an approved due opens the consultation, and is collected afterwards", async () => {
    const saved = await save({ tenders: upi(200), due: "300", approvalReason: "Will pay tomorrow" });
    expect([saved.waiting, saved.billId]).toEqual(["APPROVAL", null]);
    expect((await gate(saved.encounterId!)).paid).toBe(false);
    const due = await db().approvalRequest.findFirstOrThrow({ where: { accountId: saved.accountId } });
    await approve(due.id, h.billingHead);
    expect((await gate(saved.encounterId!)).paid).toBe(true);
    await desk.billNow(h.desk, saved.accountId, { tenders: [], chargeIds: [(await consultation(saved.accountId)).id], requestKey: randomUUID() });
    expect((await views.listDues(h.billing, h.branchId)).rows.find((r) => r.id === saved.accountId)).toMatchObject({ approvedBy: expect.any(String) });
    await expect(desk.collectDue(h.cashier, saved.accountId, { tenders: upi(301), requestKey: randomUUID() })).rejects.toThrow(/Only ₹300.00/);
    const key = randomUUID();
    await Promise.all([1, 2, 3].map(() => desk.collectDue(h.cashier, saved.accountId, { tenders: upi(300), requestKey: key })));
    expect(await owes(saved.accountId)).toBe(0);
    const { lost } = await race(desk.collectDue(h.cashier, saved.accountId, { tenders: upi(1), requestKey: randomUUID() }));
    expect(lost).toHaveLength(1);
  });

  it("each test waits for its own payment; emergencies, payers and unpriced tests do not", async () => {
    const saved = await save();
    const [paid, unpaid] = [await order(saved.encounterId!, 100), await order(saved.encounterId!, 250)];
    const ask = (id: string) => db().$transaction((tx) => orderPaid(tx, id));
    expect((await ask(paid.id)).paid).toBe(false);
    await desk.billNow(h.cashier, saved.accountId, { tenders: upi(100), chargeIds: [paid.chargeId], requestKey: randomUUID() });
    expect([(await ask(paid.id)).paid, (await ask(unpaid.id)).paid]).toEqual([true, false]);
    const urgent = await work.raiseRequest(h.doctor, { encounterId: saved.encounterId!, serviceId: await makeService(h, { price: 50, departmentId: h.lab }), priority: "EMERGENCY", key: randomUUID() });
    const free = await work.raiseRequest(h.doctor, { encounterId: saved.encounterId!, serviceId: await makeService(h, { departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    expect([await ask(urgent.id), await ask(free.id)]).toEqual([{ paid: true, noPrice: false }, { paid: true, noPrice: true }]);
    await billing.changePayer(h.billing, saved.accountId, { payerId: (await payer()).id });
    expect((await ask(unpaid.id)).paid).toBe(true);
  });

  it("leaving the queue takes the fee back, and the money needs an approved refund", async () => {
    const saved = await save();
    const entry = await db().queueEntry.findFirstOrThrow({ where: { encounterId: saved.encounterId } });
    await queue.queueAction(h.desk, entry.id, "cancel", entry.version, "Left");
    expect(await owes(saved.accountId)).toBe(-500);
    expect(await db().creditNote.count({ where: { billId: saved.billId! } })).toBe(1);
    const refund = await billing.requestApproval(h.cashier, { kind: "REFUND", accountId: saved.accountId, amount: 500, reason: "Left" });
    expect((await views.listApprovals(h.billingHead, h.branchId, "waiting")).find((r) => r.id === refund.id)?.withinLimit).toBe(true);
    await approve(refund.id, h.billingHead);
    expect((await views.listApprovals(h.cashier, h.branchId, "pay")).some((r) => r.id === refund.id)).toBe(true);
    const pay = () => billing.payRefund(h.cashier, refund.id, { mode: "UPI", reference: "R", requestKey: randomUUID() });
    expect((await race(pay(), pay())).won).toHaveLength(1);
    expect(await owes(saved.accountId)).toBe(0);
  });
});

describe("concessions and cancellations", () => {
  it("a concession asked for with the visit lowers the bill made after approval", async () => {
    const saved = await save({ tenders: [], concession: "10%", approvalReason: "Staff family" });
    const asked = await db().approvalRequest.findFirstOrThrow({ where: { accountId: saved.accountId } });
    expect([n(asked.amount), n(asked.percent)]).toEqual([50, 10]);
    await approve(asked.id, h.billingHead);
    const { bill } = await desk.billNow(h.desk, saved.accountId, { tenders: upi(450), chargeIds: [(await consultation(saved.accountId)).id], requestKey: randomUUID() });
    expect(n(bill.total)).toBe(450);
  });

  it("a concession after billing is a credit note, never more than the bill", async () => {
    const saved = await save();
    await expect(billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: saved.accountId, amount: 501, reason: "x" })).rejects.toThrow(/more than/);
    const [a, b] = [await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: saved.accountId, amount: 300, reason: "x" }), await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: saved.accountId, amount: 300, reason: "y" })];
    const { won, lost } = await race(approve(a.id), approve(b.id));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(await owes(saved.accountId)).toBe(-300);
  });

  it("cancelling billed lines takes back their share of the concession, to the last paisa", async () => {
    const saved = await save();
    const orders = [await order(saved.encounterId!, 333.33, { quantity: 3 }), await order(saved.encounterId!, 77.77)];
    const concession = await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: saved.accountId, amount: 123.45, reason: "x" });
    await approve(concession.id);
    await desk.billNow(h.cashier, saved.accountId, { tenders: upi(954.31), chargeIds: orders.map((o) => o.chargeId), requestKey: randomUUID() });
    expect(await owes(saved.accountId)).toBe(0);
    const cancel = async (lines: Record<string, string>) => approve((await desk.requestCancellation(h.cashier, saved.accountId, { lines, reason: "Not wanted", requestKey: randomUUID() })).id);
    await cancel({ [orders[0].chargeId]: "1" });
    expect(n((await db().serviceRequest.findUniqueOrThrow({ where: { id: orders[0].id } })).quantity)).toBe(2);
    expect(await owes(saved.accountId)).toBeCloseTo(-(333.33 - 123.45 * 333.33 / 1077.76), 1);
    await expect(desk.requestCancellation(h.cashier, saved.accountId, { lines: { [orders[0].chargeId]: "3" }, reason: "x", requestKey: randomUUID() })).rejects.toThrow(/At most 2/);
    await cancel({ [orders[0].chargeId]: "2", [orders[1].chargeId]: "1" });
    expect(await owes(saved.accountId)).toBe(-954.31);
    const bill = await db().bill.findFirstOrThrow({ where: { accountId: saved.accountId, id: { not: saved.billId! } }, include: { creditNotes: true } });
    expect(bill.creditNotes.reduce((t, c) => t.plus(c.amount), bill.total.minus(bill.total)).eq(bill.total)).toBe(true);
    expect((await db().serviceRequest.findMany({ where: { id: { in: orders.map((o) => o.id) } } })).map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
  });

  it("an unbilled test is cancelled with its order, and there is nothing left to bill", async () => {
    const saved = await save();
    const test = await order(saved.encounterId!, 100);
    const key = randomUUID();
    const ask = () => desk.requestCancellation(h.cashier, saved.accountId, { lines: { [test.chargeId]: "1" }, reason: "x", requestKey: key });
    const [a, b] = await Promise.all([ask(), ask()]);
    expect(a.id).toBe(b.id);
    await expect(desk.requestCancellation(h.cashier, saved.accountId, { lines: { [test.chargeId]: "1" }, reason: "x", requestKey: randomUUID() })).rejects.toThrow(/already asked/);
    await approve(a.id, h.billingHead);
    expect(await owes(saved.accountId)).toBe(0);
    await expect(desk.billNow(h.cashier, saved.accountId, { tenders: [], chargeIds: [test.chargeId], requestKey: randomUUID() })).rejects.toThrow(/nothing to bill/);
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: test.id } });
    await expect(work.changeTask(h.tech, task.id, { step: "accept", version: task.version })).rejects.toThrow();
  });

  it("work that started is shown to the approver, and work that starts meanwhile stops the approval", async () => {
    const saved = await save();
    const test = await order(saved.encounterId!, 100);
    const lines = { [test.chargeId]: "1" };
    const early = await desk.requestCancellation(h.cashier, saved.accountId, { lines, reason: "x", requestKey: randomUUID() });
    await db().$transaction((tx) => work.advanceRequest(tx, h.tech, test.id, { to: "IN_PROGRESS", departmentIds: [h.lab] }));
    await expect(approve(early.id)).rejects.toThrow(/Work has started/);
    await billing.decideApproval(h.admin, early.id, { approve: false, note: "Started", version: 1 });
    const late = await desk.requestCancellation(h.cashier, saved.accountId, { lines, reason: "x", requestKey: randomUUID() });
    expect((await views.listApprovals(h.billingHead, h.branchId, "waiting")).find((r) => r.id === late.id)?.lines[0].started).toBe(true);
    await approve(late.id);
    expect(await owes(saved.accountId)).toBe(0);
    expect((await db().workItem.findFirstOrThrow({ where: { requestId: test.id } })).status).toBe("IN_PROGRESS");
  });

  it("a department refusing a billed test with a concession on it credits what was paid", async () => {
    const saved = await save();
    const test = await order(saved.encounterId!, 200);
    await approve((await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: saved.accountId, amount: 200, reason: "x" })).id);
    await desk.billNow(h.cashier, saved.accountId, { tenders: [], chargeIds: [test.chargeId], requestKey: randomUUID() });
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: test.id } });
    await work.changeTask(h.tech, task.id, { step: "reject", version: task.version, reason: "No reagent" });
    expect(await owes(saved.accountId)).toBe(0);
  });

  it("a request can be withdrawn by the one who asked, and by nobody else", async () => {
    const saved = await save();
    const asked = await billing.requestApproval(h.cashier, { kind: "CREDIT_LIMIT", accountId: saved.accountId, amount: 1000, reason: "x" });
    await expect(billing.withdrawApproval(h.desk, asked.id, 1)).rejects.toThrow(/of yours/);
    await billing.withdrawApproval(h.cashier, asked.id, 1);
    await expect(approve(asked.id)).rejects.toThrow(/already dealt with/);
    await approve((await billing.requestApproval(h.cashier, { kind: "CREDIT_LIMIT", accountId: saved.accountId, amount: 2000, reason: "x" })).id);
    expect(n((await db().patientAccount.findUniqueOrThrow({ where: { id: saved.accountId } })).creditLimit)).toBe(2000);
  });
});

describe("services and packages", () => {
  it("a receptionist's test goes to its department; a cashier may not add one", async () => {
    const saved = await save();
    const serviceId = await makeService(h, { price: 150, departmentId: h.lab });
    await expect(desk.addService(h.cashier, saved.accountId, { serviceId, quantity: "1", requestKey: randomUUID() })).rejects.toThrow(/ordered by a doctor/);
    await expect(desk.addService(h.desk, saved.accountId, { serviceId, quantity: "1", unitPrice: "10", requestKey: randomUUID() })).rejects.toThrow(/cannot be changed/);
    const key = randomUUID();
    await Promise.all([1, 2].map(() => desk.addService(h.desk, saved.accountId, { serviceId, quantity: "2", requestKey: key })));
    expect(await owes(saved.accountId)).toBe(300);
    expect(await db().workItem.count({ where: { visit: { patientAccount: { id: saved.accountId } }, destinationDepartmentId: h.lab } })).toBe(1);
  });

  it("a service that allows it takes another price and a discount", async () => {
    const saved = await save();
    const serviceId = await makeService(h, { price: 150 });
    await db().service.update({ where: { id: serviceId }, data: { priceEditable: true, billHeading: "SERVICE" } });
    await expect(desk.addService(h.cashier, saved.accountId, { serviceId, quantity: "1", discount: "151", requestKey: randomUUID() })).rejects.toThrow(/more than the price/);
    await desk.addService(h.cashier, saved.accountId, { serviceId, quantity: "2", unitPrice: "100", discount: "20", requestKey: randomUUID() });
    expect(await owes(saved.accountId)).toBe(180);
  });

  it("a package is one price; its tests are ordered, wait for its payment, and stop with it", async () => {
    const tests = [await makeService(h, { price: 400, departmentId: h.lab }), await makeService(h, { price: 300, departmentId: h.lab })];
    const pack = await db().package.create({ data: {
      hospitalId: h.hospitalId, code: randomUUID().slice(0, 8), name: "Test package", kind: "TESTS", packageItems: { create: tests.map((serviceId) => ({ serviceId, maxQuantity: 1 })) },
      prices: { create: { priceListId: h.priceListId, amount: 500, effectiveFrom: from } },
    } });
    const saved = await save();
    await expect(desk.orderPackage(h.cashier, saved.accountId, { packageId: pack.id, requestKey: randomUUID() })).rejects.toThrow(/receptionist/);
    const key = randomUUID();
    await Promise.all([1, 2].map(() => desk.orderPackage(h.desk, saved.accountId, { packageId: pack.id, requestKey: key })));
    expect(await owes(saved.accountId)).toBe(500);
    const requests = await db().serviceRequest.findMany({ where: { serviceId: { in: tests } } });
    expect(requests).toHaveLength(2);
    const paid = () => db().$transaction((tx) => orderPaid(tx, requests[0].id));
    expect((await paid()).paid).toBe(false);
    const charge = await db().charge.findFirstOrThrow({ where: { sourceId: key } });
    await desk.billNow(h.desk, saved.accountId, { tenders: upi(500), chargeIds: [charge.id], requestKey: randomUUID() });
    expect((await paid()).paid).toBe(true);
    await approve((await desk.requestCancellation(h.desk, saved.accountId, { lines: { [charge.id]: "1" }, reason: "x", requestKey: randomUUID() })).id);
    expect(await owes(saved.accountId)).toBe(-500);
    expect(await db().serviceRequest.count({ where: { serviceId: { in: tests }, status: "CANCELLED" } })).toBe(2);
  });
});

describe("claims and collections", () => {
  it("the insurance desk settles, and billing records the money once", async () => {
    const saved = await save({ payerId: (await payer()).id, tenders: upi(100) });
    const insurance = await actor("INSURANCE_EXECUTIVE", { branchId: h.branchId });
    await expect(claims.requestPreauth(h.cashier, saved.accountId, { amount: "400", note: "", requestKey: randomUUID() })).rejects.toThrow(/permission/);
    const claim = await claims.requestPreauth(insurance, saved.accountId, { amount: "400", note: "", requestKey: randomUUID() });
    await expect(claims.requestPreauth(insurance, saved.accountId, { amount: "400", note: "", requestKey: randomUUID() })).rejects.toThrow(/under way/);
    await claims.moveClaim(insurance, claim.id, { step: "approve", version: 1, amount: "400", approvalNumber: "TEST-1" });
    await claims.moveClaim(insurance, claim.id, { step: "submit", version: 2 });
    await expect(claims.moveClaim(insurance, claim.id, { step: "settle", version: 3, amount: "401" })).rejects.toThrow(/more than the payer owes/);
    await expect(claims.postSettlement(h.billing, claim.id, { mode: "BANK", reference: "X" })).rejects.toThrow(/records the settled amount first/);
    await claims.moveClaim(insurance, claim.id, { step: "settle", version: 3, amount: "350" });
    await expect(claims.postSettlement(insurance, claim.id, { mode: "BANK", reference: "X" })).rejects.toThrow(/permission/);
    await Promise.all([1, 2].map(() => claims.postSettlement(h.billing, claim.id, { mode: "BANK", reference: "X" })));
    const balance = await balanceOf(saved.accountId);
    expect([n(balance.payerPaid), n(balance.payerOwes), n(balance.patientOwes)]).toEqual([350, 50, 0]);
    expect((await claims.listInsured(insurance, h.branchId)).find((a) => a.id === saved.accountId)?.claims[0].posted).toBe(true);
  });

  it("a cashier's scroll holds only their own money; the head's holds everyone's", async () => {
    const who = await actor("CASHIER", { branchId: h.branchId });
    await billing.startCounter(who, { branchId: h.branchId, counter: "9", openingCash: 100 });
    const saved = await save();
    await billing.payAccount(who, saved.accountId, { tenders: [{ mode: "CASH", amount: 70 }, ...upi(30)], kind: "ADVANCE", requestKey: randomUUID() });
    await billing.addCashEntry(who, { branchId: h.branchId, isIncome: false, category: "Repairs", amount: 20, reason: "Bulb", requestKey: randomUUID() });
    const day = { branchId: h.branchId, from, to: new Date(Date.now() + 86_400_000) };
    const own = await views.scroll(who, { ...day, cashierId: h.desk.userId });
    expect([n(own.collected), n(own.otherOut), n(own.net), own.byCashier.length]).toEqual([100, 20, 80, 1]);
    expect(own.byMode.map((m) => [m.name, n(m.net)]).sort()).toEqual([["CASH", 70], ["UPI", 30]]);
    const all = await views.scroll(h.billingHead, day);
    expect(all.byCashier.length).toBeGreaterThan(1);
    expect(all.collected.eq((await db().payment.findMany({ where: { branchId: h.branchId } })).reduce((t, p) => (p.kind === "REFUND" ? t.minus(p.amount) : t.plus(p.amount)), all.net.minus(all.net)))).toBe(true);
    await expect(views.scroll(other.cashier, day)).rejects.toThrow(/permission/);
    expect((await views.listCounters(who, h.branchId)).rows).toHaveLength(1);
    const session = (await views.listCounters(h.billingHead, h.branchId)).rows.find((r) => r.cashierId === who.userId)!;
    expect([n(session.expected), session.mayClose]).toEqual([150, true]);
  });

  it("another branch and clinical roles cannot open an account; the finder keeps to the branch", async () => {
    const saved = await save();
    const account = await views.getAccount(h.cashier, saved.accountId);
    for (const who of [other.cashier, h.nurse, h.pharmacist]) await expect(views.getAccount(who, saved.accountId)).rejects.toThrow();
    expect((await views.findBilling(h.cashier, account.bills[0].number))[0].href).toContain(saved.accountId);
    expect(await views.findBilling(other.cashier, account.number)).toEqual([]);
    expect(await views.printedBill(other.cashier, saved.billId!)).toBeNull();
    expect((await views.printedBill(h.cashier, saved.billId!))?.groups).toHaveLength(1);
  });

  it("an account with 500 lines opens within a second and shows its headings", async () => {
    const saved = await save();
    const { chargeId } = await order(saved.encounterId!, 1);
    const { id, createdAt, ...row } = await db().charge.findUniqueOrThrow({ where: { id: chargeId } });
    expect([id, createdAt]).toBeTruthy();
    await db().charge.createMany({ data: Array.from({ length: 500 }, () => ({ ...row, sourceId: randomUUID() })) });
    const started = performance.now();
    const view = await views.getAccount(h.cashier, saved.accountId);
    expect(performance.now() - started).toBeLessThan(1000);
    expect([view.lines.length, view.groups.find((g) => g.heading === "INVESTIGATION")?.count]).toEqual([0, 501]);
    expect((await views.getAccount(h.cashier, saved.accountId, "INVESTIGATION")).lines).toHaveLength(501);
    expect(await isSettled(saved.accountId)).toBe(false);
  });
});

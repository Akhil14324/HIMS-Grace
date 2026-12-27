/** The shared core: prices, charges, bills, payments, approvals, cashiers, stock, beds and signed records. */
import { randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { balanceOf, isSettled, openAccount, postCharge, reverseCharge } from "@/modules/billing/accounts";
import * as billing from "@/modules/billing/service";
import { followUpOf, pricesOf } from "@/modules/pricing/service";
import * as records from "@/modules/records/service";
import { saveSetting, settingOf } from "@/modules/settings/service";
import { moveStock } from "@/modules/stock/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makeService, makeStock, makeVisit, race, stockOf, type TestHospital } from "./support";

let h: TestHospital;
beforeAll(async () => { h = await makeHospital(); }, 120_000);

const account = async () => {
  const visit = await makeVisit(h);
  const row = await db().$transaction((tx) => openAccount(tx, h.desk.userId, { id: visit.visitId, patientId: visit.patientId, branchId: h.branchId }));
  return { ...visit, accountId: row.id };
};
const charge = (accountId: string, unitPrice: number, over: Partial<Parameters<typeof postCharge>[2]> = {}) => db().$transaction((tx) => postCharge(tx, h.desk.userId, {
  accountId, kind: "SERVICE", heading: "SERVICE", description: "Test", unitPrice, source: { type: "test", id: randomUUID() }, ...over,
}));
const settle = (accountId: string, amount: number, who = h.cashier) => db().$transaction((tx) => billing.billAndPay(tx, who, accountId, { tenders: [{ mode: "UPI", amount, reference: "TEST" }], requestKey: randomUUID() }));
const n = (value: { toString(): string }) => Number(value);

describe("prices", () => {
  it("prefers the payer's list, then the branch's price, and says when there is none", async () => {
    const serviceId = await makeService(h, { price: 100 });
    const unpriced = await makeService(h);
    const list = await db().priceList.create({ data: { hospitalId: h.hospitalId, code: "CO", name: "Company" } });
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: "CO", name: "Company", type: "COMPANY", priceListId: list.id } });
    const q = { hospitalId: h.hospitalId, branchId: h.branchId };
    expect(n((await pricesOf({ serviceIds: [serviceId, unpriced] }, q)).get(serviceId)!)).toBe(100);
    expect((await pricesOf({ serviceIds: [unpriced] }, q)).size).toBe(0);
    await db().price.create({ data: { priceListId: h.priceListId, serviceId, branchId: h.branchId, amount: 90 } });
    expect(n((await pricesOf({ serviceIds: [serviceId] }, q)).get(serviceId)!)).toBe(90);
    await db().price.create({ data: { priceListId: list.id, serviceId, amount: 70 } });
    expect(n((await pricesOf({ serviceIds: [serviceId] }, { ...q, payerId: payer.id })).get(serviceId)!)).toBe(70);
  });

  it("refuses two prices for one service at one time", async () => {
    const serviceId = await makeService(h, { price: 100 });
    await expect(db().price.create({ data: { priceListId: h.priceListId, serviceId, amount: 1 } })).rejects.toThrow(/price_no_overlap/);
  });

  it("a price change does not alter an earlier charge", async () => {
    const a = await account();
    const row = await charge(a.accountId, 250);
    const serviceId = await makeService(h, { price: 250 });
    await db().price.updateMany({ where: { serviceId }, data: { effectiveTo: new Date() } });
    expect(n((await db().charge.findUniqueOrThrow({ where: { id: row.id } })).total)).toBe(250);
    await expect(db().charge.update({ where: { id: row.id }, data: { total: 1 } })).rejects.toThrow();
  });

  it("gives one free follow-up in seven days with the same doctor", async () => {
    const v = await makeVisit(h, { doctor: h.doctor });
    const ask = () => followUpOf({ patientId: v.patientId, branchId: h.branchId, departmentId: h.gen, doctorId: h.doctor.userId });
    expect(await ask()).toEqual({ kind: "FIRST", free: false });
    await db().encounter.update({ where: { id: v.encounterId }, data: { status: "COMPLETED", endedAt: new Date(), consultationKind: "FIRST", startedAt: new Date(Date.now() - 86_400_000) } });
    expect(await ask()).toEqual({ kind: "FOLLOW_UP", free: true });
  });
});

describe("charges and balances", () => {
  it("the same order charged twice at the same moment gives one charge", async () => {
    const a = await account();
    const source = { type: "service_request", id: randomUUID() };
    const rows = await Promise.all(Array.from({ length: 5 }, () => charge(a.accountId, 100, { source })));
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    expect(n((await balanceOf(a.accountId)).charged)).toBe(100);
  });

  it("takes back part of a charge, never more than it was", async () => {
    const a = await account();
    const row = await charge(a.accountId, 3.33, { quantity: 10, taxPercent: 5, taxIncluded: true });
    const back = (quantity: number) => db().$transaction((tx) => reverseCharge(tx, h.desk.userId, row.id, { quantity, reason: "Returned", source: { type: "sale_return", id: randomUUID() } }));
    await back(5);
    await back(2);
    await expect(back(4)).rejects.toThrow(/Only 3/);
    await back(3);
    expect(n((await balanceOf(a.accountId)).charged)).toBe(0);
    const all = await db().charge.findMany({ where: { accountId: a.accountId } });
    expect(n(all.reduce((t, c) => t + Number(c.taxAmount), 0).toFixed(2))).toBe(0);
  });

  it("splits the price between patient and payer", async () => {
    const a = await account();
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: "INS", name: "Insurer", type: "INSURANCE", discountPercent: 10, payerSharePercent: 80 } });
    await billing.changePayer(h.billing, a.accountId, { payerId: payer.id });
    const row = await charge(a.accountId, 1000);
    expect([row.discountAmount, row.total, row.payerAmount, row.patientAmount].map(n)).toEqual([100, 900, 720, 180]);
  });

  it("covers what a package covers, up to its limit", async () => {
    const a = await account();
    const pack = await db().package.create({ data: { hospitalId: h.hospitalId, code: "P1", name: "Pack", kind: "SURGERY", packageItems: { create: [{ heading: "PHARMACY", maxAmount: 100 }] } } });
    await db().patientPackage.create({ data: { accountId: a.accountId, packageId: pack.id, startsAt: new Date(Date.now() - 1000) } });
    const first = await charge(a.accountId, 70, { heading: "PHARMACY" });
    const second = await charge(a.accountId, 70, { heading: "PHARMACY" });
    expect([first.total, second.total].map(n)).toEqual([0, 40]);
  });

  it("balances agree over random sequences of charges, returns, bills, payments and refunds", async () => {
    for (let round = 0; round < 6; round++) {
      const a = await account();
      let owed = 0;
      const rows: { id: string; left: number; price: number }[] = [];
      for (let step = 0; step < 14; step++) {
        const pick = randomInt(4);
        if (pick <= 1 || !rows.length) {
          const price = randomInt(1, 50_000) / 100;
          const quantity = randomInt(1, 6);
          const row = await charge(a.accountId, price, { quantity });
          rows.push({ id: row.id, left: quantity, price });
          owed += Math.round(price * quantity * 100);
        } else if (pick === 2) {
          const row = rows[randomInt(rows.length)];
          if (!row.left) continue;
          const quantity = randomInt(1, row.left + 1);
          const done = await db().$transaction((tx) => reverseCharge(tx, h.desk.userId, row.id, { quantity, reason: "Test", source: { type: "t", id: randomUUID() } }));
          row.left -= quantity;
          owed += Math.round(n(done.total) * 100);
        } else {
          const { patientOwes, unbilled } = await balanceOf(a.accountId);
          if (patientOwes.gt(0) && unbilled.gt(0)) { await settle(a.accountId, n(patientOwes)); owed = 0; }
        }
        expect(Math.round(n((await balanceOf(a.accountId)).patientOwes) * 100)).toBe(owed);
      }
    }
  }, 120_000);
});

describe("orders and their charges", () => {
  it("an order is charged when it reaches the department, and taken back when refused", async () => {
    const serviceId = await makeService(h, { price: 300, departmentId: h.lab });
    const v = await makeVisit(h);
    const raise = (key = randomUUID()) => work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId, priority: "ROUTINE", key, quantity: 2, note: "Test" });
    const made = await raise();
    const { accountId } = await db().charge.findFirstOrThrow({ where: { sourceId: made.id } });
    expect(n((await balanceOf(accountId)).charged)).toBe(600);
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: made.id } });
    await work.changeTask(h.tech, task.id, { step: "reject", version: task.version, reason: "No reagent" });
    expect(n((await balanceOf(accountId)).charged)).toBe(0);
    expect((await db().serviceRequest.findUniqueOrThrow({ where: { id: made.id } })).status).toBe("CANCELLED");
  });

  it("a department's own screens move its task along once", async () => {
    const serviceId = await makeService(h, { departmentId: h.lab });
    const v = await makeVisit(h);
    const made = await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId, priority: "ROUTINE", key: randomUUID() });
    const step = (to: "IN_PROGRESS" | "COMPLETED") => db().$transaction((tx) => work.advanceRequest(tx, h.tech, made.id, { to, departmentIds: [h.lab] }));
    await step("IN_PROGRESS");
    await step("IN_PROGRESS");
    await step("COMPLETED");
    expect((await db().serviceRequest.findUniqueOrThrow({ where: { id: made.id } })).status).toBe("COMPLETED");
    expect((await db().workItemEvent.findMany({ where: { workItem: { requestId: made.id } }, orderBy: { id: "asc" } })).map((e) => e.toStatus)).toEqual(["PENDING", "ACCEPTED", "IN_PROGRESS", "COMPLETED"]);
    await expect(step("COMPLETED")).rejects.toThrow(/finished/);
  });
});

describe("bills, payments and approvals", () => {
  it("bills and takes the money once, however often it is pressed", async () => {
    const a = await account();
    await charge(a.accountId, 500);
    const key = randomUUID();
    const press = () => db().$transaction((tx) => billing.billAndPay(tx, h.cashier, a.accountId, { tenders: [{ mode: "CARD", amount: 500, reference: "X" }], requestKey: key }));
    const { won } = await race(press(), press(), press());
    expect(won).toHaveLength(3);
    expect(await db().bill.count({ where: { accountId: a.accountId } })).toBe(1);
    expect(await db().payment.count({ where: { accountId: a.accountId } })).toBe(1);
    expect(await isSettled(a.accountId)).toBe(true);
  });

  it("refuses an unpaid balance without an approved due", async () => {
    const a = await account();
    await charge(a.accountId, 500);
    await expect(settle(a.accountId, 200)).rejects.toThrow(/still to be paid/);
    const due = await billing.requestApproval(h.cashier, { kind: "DUE", accountId: a.accountId, amount: 300, reason: "Will pay tomorrow" });
    await billing.decideApproval(h.billingHead, due.id, { approve: true, version: 1 });
    expect(n((await settle(a.accountId, 200)).owes)).toBe(300);
  });

  it("nobody approves their own request, or one above their limit, or without a role", async () => {
    const a = await account();
    await charge(a.accountId, 1000);
    const own = await billing.requestApproval(h.billingHead, { kind: "CONCESSION", accountId: a.accountId, amount: 50, reason: "Test" });
    await expect(billing.decideApproval(h.billingHead, own.id, { approve: true, version: 1 })).rejects.toThrow(/own request/);
    const big = await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: a.accountId, amount: 500, reason: "Test" });
    await expect(billing.decideApproval(h.billingHead, big.id, { approve: true, version: 1 })).rejects.toThrow(/above your approval limit/);
    await expect(billing.decideApproval(h.cashier, big.id, { approve: true, version: 1 })).rejects.toThrow(/permission/);
    await billing.decideApproval(h.admin, big.id, { approve: true, version: 1 });
    expect(n((await balanceOf(a.accountId)).patientOwes)).toBe(500);
  });

  it("a refund needs approval, money held, and is paid once", async () => {
    const a = await account();
    const row = await charge(a.accountId, 400);
    await settle(a.accountId, 400);
    await expect(billing.requestApproval(h.cashier, { kind: "REFUND", accountId: a.accountId, amount: 400, reason: "x" })).rejects.toThrow(/does not hold/);
    await db().$transaction((tx) => reverseCharge(tx, h.desk.userId, row.id, { reason: "Not done", source: { type: "t", id: randomUUID() } }));
    expect(await db().creditNote.count({ where: { bill: { accountId: a.accountId } } })).toBe(1);
    const refund = await billing.requestApproval(h.cashier, { kind: "REFUND", accountId: a.accountId, amount: 400, reason: "Not done" });
    const pay = () => billing.payRefund(h.cashier, refund.id, { mode: "UPI", reference: "R", requestKey: randomUUID() });
    await expect(pay()).rejects.toThrow(/not approved/);
    await billing.decideApproval(h.billingHead, refund.id, { approve: true, version: 1 });
    const { won, lost } = await race(pay(), pay());
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(n((await balanceOf(a.accountId)).patientOwes)).toBe(0);
  });

  it("a cashier's expected cash equals their cash payments, refunds and entries", async () => {
    const who = await actor("CASHIER", { branchId: h.branchId });
    const a = await account();
    await charge(a.accountId, 700);
    const cash = () => db().$transaction((tx) => billing.billAndPay(tx, who, a.accountId, { tenders: [{ mode: "CASH", amount: 500 }, { mode: "UPI", amount: 200, reference: "U" }], requestKey: randomUUID() }));
    await expect(cash()).rejects.toThrow(/Open your counter/);
    const counter = await billing.startCounter(who, { branchId: h.branchId, counter: "1", openingCash: 1000 });
    await cash();
    await billing.addCashEntry(who, { branchId: h.branchId, isIncome: false, category: "Repairs", amount: 120, reason: "Bulb", requestKey: randomUUID() });
    await expect(billing.closeCounter(who, counter.id, { countedCash: 1300, version: 1 })).rejects.toThrow(/1380.00 was expected/);
    const closed = await billing.closeCounter(who, counter.id, { countedCash: 1300, note: "Short by 80", version: 1 });
    expect(n(closed.expectedCash!)).toBe(1380);
  });

  it("refuses cash above the legal limit, over the whole day", async () => {
    const who = await actor("CASHIER", { branchId: h.branchId });
    await billing.startCounter(who, { branchId: h.branchId, counter: "2", openingCash: 0 });
    const a = await account();
    const pay = (amount: number) => billing.payAccount(who, a.accountId, { tenders: [{ mode: "CASH", amount }], kind: "ADVANCE", requestKey: randomUUID() });
    await pay(150_000);
    await expect(pay(50_000)).rejects.toThrow(/is refused/);
  });

  it("keeps out people of another branch and roles without the permission", async () => {
    const other = await makeHospital();
    const a = await account();
    await expect(billing.payAccount(other.cashier, a.accountId, { tenders: [{ mode: "UPI", amount: 1, reference: "x" }], requestKey: randomUUID() })).rejects.toThrow(/permission/);
    await expect(billing.payAccount(h.nurse, a.accountId, { tenders: [{ mode: "UPI", amount: 1, reference: "x" }], requestKey: randomUUID() })).rejects.toThrow(/permission/);
  }, 60_000);
});

describe("stock", () => {
  const sell = (batchId: string, quantity: number) => db().$transaction((tx) => moveStock(tx, h.pharmacist.userId, [{ storeId: h.stores.pharmacy.id, batchId, kind: "SALE", quantity, source: { type: "sale", id: randomUUID() } }]));

  it("two sales of the last strip: one succeeds, one is refused", async () => {
    const { batchId } = await makeStock(h, { quantity: 10 });
    const { won, lost } = await race(sell(batchId, 10), sell(batchId, 10));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]).toMatch(/not enough/);
    expect(await stockOf(h.stores.pharmacy.id, batchId)).toBe(0);
  });

  it("refuses an expired or recalled batch", async () => {
    const old = await makeStock(h, { expiry: new Date("2020-01-01") });
    await expect(sell(old.batchId, 1)).rejects.toThrow(/expired or recalled/);
    const recalled = await makeStock(h);
    await db().itemBatch.update({ where: { id: recalled.batchId }, data: { recalledAt: new Date(), recallReason: "Test" } });
    await expect(sell(recalled.batchId, 1)).rejects.toThrow(/expired or recalled/);
  });

  it("the application may not write a balance or change a movement", async () => {
    const { batchId } = await makeStock(h);
    await expect(db().stockBalance.updateMany({ where: { batchId }, data: { quantity: 999 } })).rejects.toThrow();
    await expect(db().stockMovement.updateMany({ where: { batchId }, data: { quantity: 999 } })).rejects.toThrow();
  });
});

describe("beds", () => {
  it("two stays in one bed: one succeeds, one is refused", async () => {
    const admit = async () => {
      const v = await account();
      const visit = await db().visit.create({ data: { visitNumber: randomUUID(), patientId: v.patientId, branchId: h.branchId, type: "INPATIENT" } });
      const own = await db().$transaction((tx) => openAccount(tx, h.desk.userId, { id: visit.id, patientId: v.patientId, branchId: h.branchId }));
      return db().admission.create({ data: { number: randomUUID(), patientId: v.patientId, visitId: visit.id, branchId: h.branchId, accountId: own.id, departmentId: h.gen, kind: "PLANNED", mainDoctorId: h.doctor.userId } });
    };
    const [one, two] = [await admit(), await admit()];
    const stay = (admissionId: string) => db().bedStay.create({ data: { admissionId, bedId: h.beds[0].id, fromAt: new Date() } });
    const { won, lost } = await race(stay(one.id), stay(two.id));
    expect([won.length, lost.length]).toEqual([1, 1]);
    // Straight at the database, without the service's lock, PostgreSQL may also end the tie as a deadlock.
    expect(lost[0]).toMatch(/bed_stay_one_patient|deadlock/);
  });
});

describe("clinical records", () => {
  const place = async () => { const v = await makeVisit(h); return { type: "OP_NOTE" as const, patientId: v.patientId, visitId: v.visitId, encounterId: v.encounterId, branchId: h.branchId }; };
  const me = () => h.doctor.userId;

  it("a signed version cannot be changed; a correction is a new version with a reason", async () => {
    const record = await db().$transaction(async (tx) => records.recordFor(tx, me(), await place()));
    const draft = await db().$transaction((tx) => records.saveDraft(tx, me(), record.id, { content: { complaint: "Cough" }, version: 0 }));
    await expect(db().$transaction((tx) => records.saveDraft(tx, me(), record.id, { content: { complaint: "Other window" }, version: 9 }))).rejects.toThrow(/another window/);
    await expect(db().$transaction((tx) => records.saveDraft(tx, h.doctor2.userId, record.id, { content: {}, version: 1 }))).rejects.toThrow(/has a draft/);
    const signed = await db().$transaction((tx) => records.signDraft(tx, me(), record.id));
    expect(signed.contentHash).toBe(records.contentHash({ complaint: "Cough" }));
    await expect(db().clinicalRecordVersion.update({ where: { id: draft.id }, data: { content: {} } })).rejects.toThrow(/signed version/);
    await expect(db().$transaction((tx) => records.saveDraft(tx, me(), record.id, { content: { complaint: "Fever" }, version: 0 }))).rejects.toThrow(/Reason for the correction/);
    await db().$transaction((tx) => records.saveDraft(tx, me(), record.id, { content: { complaint: "Fever" }, version: 0, reason: "Typed wrongly" }));
    expect((await records.versionsOf(record.id)).map((v) => [v.number, v.status])).toEqual([[2, "DRAFT"], [1, "SIGNED"]]);
  });

  it("an issued prescription cannot be changed, only stopped", async () => {
    const p = await place();
    const line = { rank: 1, medicineName: "Test", doseQuantity: 1, doseUnit: "tablet", morning: 1, days: 3, route: "Oral" };
    const row = await db().prescription.create({ data: { number: randomUUID(), patientId: p.patientId, visitId: p.visitId, encounterId: p.encounterId, branchId: h.branchId, doctorId: me(), prescriptionLines: { create: line } }, include: { prescriptionLines: true } });
    await db().prescription.update({ where: { id: row.id }, data: { status: "ISSUED", issuedAt: new Date() } });
    const id = row.prescriptionLines[0].id;
    await expect(db().prescriptionLine.update({ where: { id }, data: { days: 30 } })).rejects.toThrow(/issued prescription/);
    await db().prescriptionLine.update({ where: { id }, data: { stoppedAt: new Date(), stopReason: "Rash" } });
  });
});

describe("settings", () => {
  it("a branch's value wins, later values wait, and the old ones stay", async () => {
    const place = { branchId: h.branchId };
    expect(await settingOf("billing.followUpDays", place)).toBe(7);
    await saveSetting(h.admin, "billing.followUpDays", { hospitalId: h.hospitalId }, "10");
    expect(await settingOf("billing.followUpDays", place)).toBe(10);
    await saveSetting(h.admin, "billing.followUpDays", place, "14");
    await saveSetting(h.admin, "billing.followUpDays", place, "30", new Date(Date.now() + 86_400_000));
    expect(await settingOf("billing.followUpDays", place)).toBe(14);
    await expect(saveSetting(h.admin, "billing.followUpDays", place, "-1")).rejects.toThrow(/from 0/);
    await expect(saveSetting(h.desk, "billing.followUpDays", place, "1")).rejects.toThrow(/permission/);
    await expect(db().setting.updateMany({ where: { branchId: h.branchId }, data: { value: 1 } })).rejects.toThrow();
  });
});

/** Reports: the figures agree with the records and with each other, and each role gets only its own. */
import { randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { Prisma } from "@/generated/prisma/client";
import { AccessDenied, type Actor } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { balanceOf, openAccount, postCharge, reverseCharge } from "@/modules/billing/accounts";
import * as billing from "@/modules/billing/service";
import { listDues, scroll } from "@/modules/billing/views";
import { myBranches } from "@/modules/organization/service";
import { pharmacyHome } from "@/modules/pharmacy/service";
import { REPORTS } from "@/modules/reports/catalogue";
import { csvLine, csvRow, rupeeText, shown } from "@/modules/reports/format";
import { todaysFigures } from "@/modules/reports/dashboard";
import { exportReport, myReports, viewReport, type Params } from "@/modules/reports/service";

import { actor, db, makeHospital, makeService, makeStock, makeVisit, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital, cashier2: Actor, manager: Actor, payerId: string;
const zone = "Asia/Kolkata";
const today = localParts(new Date(), zone).date;
const paise = (v: unknown) => Math.round(Number(String(v ?? 0)) * 100);
const view = (who: Actor, key: string, asked: Params = {}, at = h) => viewReport(who, key, { branch: at.branchId, from: today, to: today, ...asked });
const totals = async (who: Actor, key: string, asked: Params = {}) => Object.fromEntries((await view(who, key, asked)).totals.map((t) => [t.key, paise(t.value)]));
const run = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db().$transaction(work);

beforeAll(async () => {
  h = await makeHospital();
  other = await makeHospital();
  cashier2 = await actor("CASHIER", { branchId: h.branchId });
  manager = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.lab });
  payerId = (await db().payer.create({ data: { hospitalId: h.hospitalId, code: "INS", name: "Test insurer", type: "INSURANCE", payerSharePercent: 60, discountPercent: 5 } })).id;
  await db().approvalLimit.createMany({ data: [{ hospitalId: h.hospitalId, roleCode: "HOSPITAL_ADMIN", kind: "REFUND" }, { hospitalId: h.hospitalId, roleCode: "HOSPITAL_ADMIN", kind: "CONCESSION" }], skipDuplicates: true });
  for (const who of [h.cashier, cashier2]) await billing.startCounter(who, { branchId: h.branchId, counter: "Test", openingCash: 100 });

  const stock = await makeStock(h, { quantity: 1000, mrp: 11.2 });
  for (let n = 0; n < 12; n++) {
    const who = n % 2 ? h.cashier : cashier2;
    const v = await makeVisit(h, { doctor: n % 3 ? h.doctor : h.doctor2 });
    const account = await run((tx) => openAccount(tx, h.desk.userId, { id: v.visitId, patientId: v.patientId, branchId: h.branchId }));
    if (n % 4 === 0) await billing.changePayer(h.billing, account.id, { payerId });
    const rows: { id: string }[] = [];
    for (let i = 0; i < 4; i++) {
      const item = i === 3;
      rows.push(await run((tx) => postCharge(tx, who.userId, {
        accountId: account.id, kind: item ? "ITEM" : i ? "SERVICE" : "CONSULTATION", heading: item ? "PHARMACY" : i ? "SERVICE" : "CONSULTATION", description: "Test", quantity: randomInt(1, 5),
        unitPrice: item ? 11.2 : randomInt(100, 90_000) / 100, taxPercent: item ? 12 : i === 2 ? 18 : 0, taxIncluded: item, ...(item ? stock : {}),
        departmentId: i === 1 ? null : h.gen, doctorId: i ? null : h.doctor.userId, doctorSharePercent: i ? 0 : 40, source: { type: "test", id: randomUUID() },
      })));
    }
    const owed = async () => (await balanceOf(account.id)).patientOwes;
    const pay = (tx: Prisma.TransactionClient, amount: Prisma.Decimal | number) => billing.billAndPay(tx, who, account.id, { tenders: [n % 3 ? { mode: "UPI", amount, reference: "TEST" } : { mode: "CASH", amount }], requestKey: randomUUID() });
    if (n === 11) { await run((tx) => billing.issueBill(tx, who, account.id)); continue; } // Stays due.
    await billing.payAccount(who, account.id, { tenders: [{ mode: "CASH", amount: 1 }], kind: "ADVANCE", requestKey: randomUUID() });
    await run(async (tx) => pay(tx, (await balanceOf(account.id, tx)).patientOwes));
    expect(paise(await owed())).toBe(0);
    if (n % 3 === 0) {
      await run((tx) => reverseCharge(tx, who.userId, rows[n % 2 ? 2 : 3].id, { reason: "Test return", source: { type: "test", id: randomUUID() } }));
      const back = (await owed()).negated();
      if (back.gt(0)) {
        const asked = await billing.requestApproval(who, { kind: "REFUND", accountId: account.id, amount: back, reason: "Test", requestKey: randomUUID() });
        await billing.decideApproval(h.admin, asked.id, { approve: true, version: asked.version });
        await billing.payRefund(who, asked.id, { mode: "UPI", reference: "TEST", requestKey: randomUUID() });
      }
    }
  }
  await billing.addCashEntry(h.cashier, { branchId: h.branchId, isIncome: true, category: "Ambulance", amount: 250, reason: "Test", requestKey: randomUUID() });
  await billing.addCashEntry(cashier2, { branchId: h.branchId, isIncome: false, category: "Repairs", amount: 40, reason: "Test", requestKey: randomUUID() });
}, 300_000);

describe("every report", () => {
  it("runs in every view, for someone who may open it, with filters", async () => {
    for (const report of REPORTS) {
      for (const by of Object.keys(report.by ?? { "": "" })) {
        const filters = { by: by || undefined, department: h.gen, doctor: h.doctor.userId, payer: payerId, staff: h.cashier.userId, mode: "CASH" };
        for (const asked of [{ by: by || undefined }, filters]) {
          const seen = await view(h.admin, report.key, asked as Params).catch((e: Error) => { throw new Error(`${report.key} by ${by}: ${e.message}`); });
          for (const c of seen.columns) if (seen.rows.length) expect(Object.keys(seen.rows[0]), `${report.key}.${c.key}`).toContain(c.key);
          for (const row of seen.rows.slice(0, 3)) for (const c of seen.columns) { seen.linkOf(c, row); shown(row[c.key], c.type, zone); csvRow(row, seen.columns, zone); }
        }
      }
    }
  }, 120_000);

  it("has its own key and a first view", () => {
    expect(new Set(REPORTS.map((r) => r.key)).size).toBe(REPORTS.length);
  });
});

describe("money", () => {
  it("collections agree in every view, with the payments list, the refunds, the cash screen and the records", async () => {
    const all = await totals(h.billingHead, "collections");
    for (const by of ["month", "cashier", "mode", "kind"]) expect(await totals(h.billingHead, "collections", { by }), by).toEqual(all);
    expect((await totals(h.admin, "receipts")).amount).toBe(all.net);
    expect((await totals(h.admin, "refunds")).amount).toBe(all.refunds);
    expect(all.refunds).toBeGreaterThan(0);
    const records = await db().payment.groupBy({ by: ["kind"], where: { branchId: h.branchId }, _sum: { amount: true } });
    expect(records.reduce((t, r) => t + paise(r._sum.amount) * (r.kind === "REFUND" ? -1 : 1), 0)).toBe(all.net);

    const period = { branchId: h.branchId, from: new Date(`${today}T00:00:00+05:30`), to: new Date(Date.now() + 60_000) };
    for (const who of [h.billingHead, h.admin, h.billing, h.cashier, cashier2]) {
      const screen = await scroll(who, period);
      expect((await totals(who, "collections")).net).toBe(paise(screen.collected));
      const money = await totals(who, "other-money");
      expect([money.moneyIn, money.moneyOut]).toEqual([paise(screen.otherIn), paise(screen.otherOut)]);
      const modes = await view(who, "collections", { by: "mode" });
      expect(Object.fromEntries(modes.rows.map((r) => [r.label, paise(r.net)]))).toEqual(Object.fromEntries(screen.byMode.map((m) => [m.name, paise(m.net)])));
    }
  });

  it("income agrees in every view, with its lines and the accounts", async () => {
    const { lines, total, patientPart, payerPart, tax, price, discount } = await totals(h.admin, "income");
    for (const by of ["doctor", "service", "payer", "heading", "day", "month"]) expect(await totals(h.admin, "income", { by }), by).toMatchObject({ lines, total, patientPart, payerPart, tax, price, discount });
    const list = await totals(h.admin, "charges");
    expect([list.total, list.tax, list.price]).toEqual([total, tax, price]);
    expect((await totals(h.admin, "income", { by: "doctor" })).share).toBe(list.share);
    let charged = 0, payers = 0;
    for (const a of await db().patientAccount.findMany({ where: { branchId: h.branchId } })) { const b = await balanceOf(a.id); charged += paise(b.charged); payers += paise(b.payerOwes); }
    expect(total).toBe(charged);
    expect((await totals(h.admin, "receivables")).owed).toBe(payers);
    expect(payers).toBeGreaterThan(0);
  });

  it("tax agrees with the bills and credit notes, and medicine sales with income", async () => {
    const tax = await totals(h.billingHead, "tax");
    expect(await totals(h.billingHead, "tax", { by: "day" })).toEqual(tax);
    const documents = await totals(h.billingHead, "tax-documents");
    expect(documents).toEqual({ taxable: tax.taxable, tax: tax.tax, total: tax.total });
    const [bills, notes] = await Promise.all([db().bill.aggregate({ where: { branchId: h.branchId }, _sum: { total: true, taxAmount: true } }), db().creditNote.aggregate({ where: { bill: { branchId: h.branchId } }, _sum: { amount: true } })]);
    expect(tax.total).toBe(paise(bills._sum.total) - paise(notes._sum.amount));
    expect(tax.billedTax).toBe(paise(bills._sum.taxAmount));
    expect((await totals(h.admin, "credit-notes")).amount).toBe(paise(notes._sum.amount));

    const heading = (await view(h.admin, "income", { by: "heading" })).rows.find((r) => r.label === "PHARMACY")!;
    for (const by of ["day", "rate", "manufacturer", "item"]) expect((await totals(h.pharmacist, "pharmacy-sales", { by })).total, by).toBe(paise(heading.total));
    const profit = await totals(h.pharmacist, "pharmacy-profit");
    expect(profit.profit).toBe(profit.value - profit.cost);
  });

  it("dues agree with the Dues screen, and count from the day they began", async () => {
    const { rows } = await listDues(h.billingHead, h.branchId);
    expect(rows).toHaveLength(1);
    const dues = await view(h.billingHead, "dues");
    expect(dues.rows.map((r) => [r.accountId, paise(r.owed), Number(r.days)])).toEqual(rows.map((r) => [r.id, paise(r.owes), 0]));
    expect((await totals(h.billingHead, "dues", { by: "age" })).owed).toBe(paise(rows[0].owes));
  });

  it("a counter that is short shows it", async () => {
    const who = await actor("CASHIER", { branchId: h.branchId });
    const counter = await billing.startCounter(who, { branchId: h.branchId, counter: "Short", openingCash: 500 });
    await billing.closeCounter(who, counter.id, { countedCash: 480, note: "Test", version: counter.version });
    const seen = await view(who, "counters");
    expect(seen.rows.map((r) => [paise(r.expected), paise(r.difference)])).toEqual([[50_000, -2_000]]);
  });

  it("days follow the branch's calendar, and each day stands alone", async () => {
    const v = await makeVisit(other);
    const account = await run((tx) => openAccount(tx, other.desk.userId, { id: v.visitId, patientId: v.patientId, branchId: other.branchId }));
    // Half past eleven at night and half past midnight in India are the same day in UTC.
    for (const at of ["2026-03-31T18:00:00Z", "2026-03-31T19:00:00Z"]) {
      await run((tx) => postCharge(tx, other.desk.userId, { accountId: account.id, kind: "OTHER", heading: "OTHER", description: "Test", unitPrice: 10, at: new Date(at), source: { type: "test", id: randomUUID() } }));
    }
    const march = await view(other.admin, "income", { from: "2026-03-31", to: "2026-04-01", by: "month" }, other);
    expect(march.rows.map((r) => [r.label, paise(r.total)])).toEqual([["2026-03", 1000], ["2026-04", 1000]]);
    expect((await view(other.admin, "income", { from: "2026-03-01", to: "2026-03-31" }, other)).totals.find((t) => t.key === "total")!.value).toEqual(new Prisma.Decimal(10));
    const link = march.linkOf(march.columns.find((c) => c.key === "total")!, march.rows[1])!;
    expect(link).toContain("from=2026-04-01&to=2026-04-01");
  });
});

describe("care and stock", () => {
  it("orders, stays, surgeries and stock are counted", async () => {
    const serviceId = await makeService(h, { price: 300, departmentId: h.lab, module: "laboratory" });
    const v = await makeVisit(h, { doctor: h.doctor });
    const request = await db().serviceRequest.create({ data: { number: `T-${randomUUID()}`, patientId: v.patientId, branchId: h.branchId, visitId: v.visitId, encounterId: v.encounterId, serviceId, sourceDepartmentId: h.gen, requestedById: h.doctor.userId, status: "ROUTED", idempotencyKey: randomUUID() } });
    await db().workItem.create({ data: { number: `T-${randomUUID()}`, requestId: request.id, patientId: v.patientId, branchId: h.branchId, visitId: v.visitId, serviceId, sourceDepartmentId: h.gen, destinationDepartmentId: h.lab, requestedById: h.doctor.userId } });
    const sample = { patientId: v.patientId, branchId: h.branchId, sampleType: "Blood", collectedById: h.tech.userId };
    await db().sample.create({ data: { ...sample, number: `T-${randomUUID()}`, status: "REJECTED", rejectReason: "Clotted", sampleRequests: { create: { serviceRequestId: request.id } } } });
    for (const who of [h.admin, h.pathologist, manager]) {
      expect(Number((await view(who, "tests-laboratory")).totals[0].value)).toBe(1);
      expect((await view(who, "rejected-samples")).count).toBe(1);
    }
    expect((await view(h.radiologist, "tests-laboratory")).count).toBe(0);
    expect((await view(h.radiologist, "rejected-samples")).count).toBe(0);

    const account = await run((tx) => openAccount(tx, h.desk.userId, { id: v.visitId, patientId: v.patientId, branchId: h.branchId }));
    const day = 86_400_000, now = Date.now();
    const admission = await db().admission.create({ data: { number: `T-${randomUUID()}`, patientId: v.patientId, visitId: v.visitId, branchId: h.branchId, accountId: account.id, departmentId: h.gen, kind: "PLANNED", mainDoctorId: h.doctor.userId, admittedAt: new Date(now - 4 * day),
      status: "DISCHARGED", dischargeDecidedAt: new Date(now - 90 * 60_000), dischargedAt: new Date(now - 30 * 60_000), outcome: "DIED", causeOfDeath: "Test cause" } });
    await db().bedStay.create({ data: { admissionId: admission.id, bedId: h.beds[0].id, fromAt: new Date(now - 4 * day), toAt: new Date(now - 30 * 60_000) } });
    await db().bed.updateMany({ where: { branchId: h.branchId }, data: { createdAt: new Date(now - 40 * day) } });
    // Days are the branch's, so an hour after midnight the patient left yesterday.
    const left = localParts(admission.dischargedAt!, zone).date;
    const gone = (await view(h.admin, "discharges", { from: left, to: left })).rows;
    expect(gone.map((r) => [r.outcome, Number(r.days)])).toEqual([["DIED", 4]]);
    expect((await view(h.admin, "births-deaths", { from: left, to: left })).rows[0].detail).toBe("Test cause");
    const twoDaysAgo = localParts(new Date(now - 2 * day), zone).date;
    const beds = await view(h.desk, "occupancy", { from: twoDaysAgo, to: twoDaysAgo });
    expect(beds.rows.map((r) => [Number(r.beds), Number(r.occupied), Number(r.percent)])).toEqual([[3, 1, 33.3]]);

    await db().incident.create({ data: { number: `T-${randomUUID()}`, branchId: h.branchId, departmentId: h.gen, kind: "FALL", occurredAt: new Date(now - 60_000), description: "Test", severity: "Minor", reportedById: h.nurse.userId } });
    const quality = async (name: string) => (await view(h.admin, "quality", { from: localParts(new Date(now - 10 * day), zone).date })).rows.find((r) => r.indicator === name)!;
    const falls = await quality("Falls");
    expect([Number(falls.cases), Number(falls.of)]).toEqual([1, 4]);
    expect(Number(falls.value)).toBeCloseTo(1000 / 4, -1);
    expect(Number((await quality("Time to discharge")).value)).toBe(60);
    expect(Number((await quality("Samples rejected")).value)).toBe(100);
  });

  it("opening and closing stock are worked back from now", async () => {
    const at = await makeStock(other, { quantity: 0 });
    const move = (kind: "OPENING" | "SALE", quantity: number, createdAt: string) => db().stockMovement.create({ data: { storeId: other.stores.pharmacy.id, batchId: at.batchId, kind, quantity, sourceType: "test", sourceId: randomUUID(), createdAt: new Date(createdAt) } });
    await move("OPENING", 100, "2026-01-10T06:00:00Z");
    await move("SALE", -30, "2026-02-10T06:00:00Z");
    await move("SALE", -20, "2026-03-10T06:00:00Z");
    const [row] = (await view(other.storeKeeper, "stock-period", { from: "2026-02-01", to: "2026-02-28" }, other)).rows;
    expect([row.opening, row.sold, row.closing].map(Number)).toEqual([100, -30, 70]);
    expect((await view(other.storeKeeper, "stock-period", { from: "2026-02-01", to: "2026-02-28", by: "store" }, other)).totals.map((t) => Number(t.value))).toEqual([500, 0, 150, 350]);
    expect((await view(other.storeKeeper, "stock-now", {}, other)).totals.map((t) => Number(t.value))).toEqual([250, 500]);
  });
});

describe("who sees what", () => {
  const keys = async (who: Actor) => (await myReports(who)).map((r) => r.key);

  it("each role is offered its own reports and refused the rest", async () => {
    expect(await keys(h.nurse)).toEqual([]);
    expect(await keys(h.doctor)).toEqual([]);
    expect(await keys(h.tech)).toEqual(["blood-use", "blood-discarded"]);
    expect(await keys(h.cashier)).toEqual(["collections", "receipts", "refunds", "other-money", "counters", "in-hospital", "admissions", "discharges", "occupancy"]);
    expect(await keys(h.storeKeeper)).toEqual(["stock-now", "stock-period", "near-expiry", "below-minimum", "purchases"]);
    expect(await keys(h.pathologist)).toEqual(["tests-laboratory", "tests-radiology", "turnaround", "rejected-samples", "critical-results", "blood-use", "blood-discarded"]);
    expect(await keys(await actor("ACCOUNTANT", { branchId: h.branchId }))).toEqual(["stock-now", "stock-period", "near-expiry", "below-minimum", "purchases", "daybook", "expenses", "supplier-payments"]);
    expect(await keys(await actor("HR_EXECUTIVE", { branchId: h.branchId }))).toEqual(["attendance", "staff-renewals"]);
    expect(await keys(h.pharmacist)).toContain("pharmacy-profit");
    expect(await keys(h.pharmacist)).not.toContain("income");
    expect(await keys(h.admin)).toEqual(REPORTS.map((r) => r.key));
    expect(await keys(h.billingHead)).not.toContain("diagnoses");
    for (const [who, key] of [[h.cashier, "income"], [h.cashier, "dues"], [h.nurse, "stock-now"], [h.doctor, "outpatients"], [manager, "quality"], [h.desk, "tax"]] as const) {
      await expect(view(who, key), key).rejects.toBeInstanceOf(AccessDenied);
      await expect(exportReport(who, key, { branch: h.branchId }), key).rejects.toBeInstanceOf(AccessDenied);
    }
    expect(await db().auditLog.count({ where: { actorId: h.nurse.userId, action: "access.denied" } })).toBeGreaterThan(0);
  });

  it("another branch is refused, and never mixed in", async () => {
    for (const key of ["collections", "stock-now", "in-hospital"]) await expect(view(h.admin, key, {}, other), key).rejects.toBeInstanceOf(AccessDenied);
    expect((await view(other.admin, "collections", {}, other)).count).toBe(0);
    expect((await view(other.admin, "outpatients", { department: h.gen }, other)).count).toBe(0);
  });

  it("a cashier gets only their own money, whatever they ask for", async () => {
    const all = await totals(h.billingHead, "collections"), one = await totals(h.cashier, "collections"), two = await totals(cashier2, "collections");
    expect(one.net + two.net).toBe(all.net);
    expect(one.net).toBeGreaterThan(0);
    expect(two.net).toBeGreaterThan(0);
    expect((await view(h.cashier, "receipts", { staff: cashier2.userId })).count).toBe(0);
    expect(new Set((await view(h.cashier, "counters")).rows.map((r) => r.cashier)).size).toBe(1);
    expect((await exportReport(h.cashier, "receipts", { branch: h.branchId, from: today, to: today })).totals.map((t) => paise(t.value))).toEqual([one.net]);
  });

  it("a department manager sees only that department's rows", async () => {
    const own = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.gen });
    expect(Number((await view(own, "outpatients")).totals[0].value)).toBeGreaterThan(0);
    expect((await view(manager, "outpatients")).count).toBe(0);
    expect((await view(manager, "outpatients", { department: h.gen })).count).toBe(0);
    expect((await view(manager, "incidents")).count).toBe(0);
  });

  it("names and amounts are left out for people who may not read them, on screen and in files", async () => {
    const own = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.gen });
    const has = async (who: Actor, key: string, column: string) => [(await view(who, key)).columns, (await exportReport(who, key, { branch: h.branchId, from: today, to: today })).columns].map((cs) => cs.some((c) => c.key === column));
    expect(await has(h.admin, "outpatient-list", "patient")).toEqual([true, true]);
    expect(await has(own, "outpatient-list", "patient")).toEqual([false, false]);
    expect(await has(own, "outpatient-list", "uhid")).toEqual([false, false]);
    expect(await has(h.pathologist, "tests-laboratory", "amount")).toEqual([false, false]);
    const seen = await view(own, "outpatient-list");
    expect(seen.columns.map((c) => seen.linkOf(c, seen.rows[0])).filter(Boolean)).toEqual([]);
  });

  it("refuses what is not a date, a place or a listed choice", async () => {
    for (const asked of [{ from: "yesterday" }, { from: "2026-02-30" }, { from: "2027-01-02", to: "2027-01-01" }, { from: "2020-01-01" }, { by: "patient" }, { by: "constructor" }, { mode: "BARTER" }, { staff: "x' OR true" }]) {
      await expect(view(h.billingHead, "collections", asked), JSON.stringify(asked)).rejects.toThrow(/dates?|list|three years/);
    }
  });

  it("viewing and saving a report is recorded without what was asked", async () => {
    await exportReport(h.billingHead, "receipts", { branch: h.branchId, from: today, to: today });
    const entry = await db().auditLog.findFirstOrThrow({ where: { actorId: h.billingHead.userId, action: "report.exported" }, orderBy: { occurredAt: "desc" } });
    expect(entry.entityId).toBe("receipts");
    expect(Object.keys(entry.metadata as object).sort()).toEqual(["names", "rows"]);
  });
});

describe("dashboard", () => {
  const figures = async (who: Actor, at = h) => {
    const branch = (await myBranches(who)).find((b) => b.id === at.branchId)!;
    return Object.fromEntries((await todaysFigures(who, branch)).map((f) => [f.key, f]));
  };

  it("each role gets its own cards, and the figures are the screens'", async () => {
    const admin = await figures(h.admin);
    expect(admin.collections.value).toBe(rupeeText((await db().$queryRaw<{ v: unknown }[]>`SELECT sum(CASE WHEN "kind" = 'REFUND' THEN -"amount" ELSE "amount" END) AS v FROM payment WHERE "branchId" = ${h.branchId}::uuid`)[0].v));
    expect(admin.collections.href).toContain("/reports/collections?show=1");
    expect(admin.beds).toMatchObject({ value: "3", note: "Free now, of 3" });
    expect(admin.laboratory.value).toBe("1");
    expect(Number((await figures(h.cashier)).collections.value.replace(/[₹,]/g, ""))).toBeLessThan(Number(admin.collections.value.replace(/[₹,]/g, "")));
    expect(Object.keys(await figures(h.storeKeeper))).toEqual(["stock"]);
    expect(Object.keys(await figures(h.pharmacist))).toEqual(expect.arrayContaining(["prescriptions", "stock", "collections"]));
    expect(Number((await figures(h.pharmacist)).prescriptions.value)).toBe((await pharmacyHome(h.pharmacist, h.branchId)).prescriptions.length);
    const doctor = await figures(h.doctor);
    for (const key of ["collections", "stock", "approvals", "patients", "laboratory"]) expect(doctor[key], key).toBeUndefined();
    expect(Object.keys(await figures(other.cashier, other))).toContain("collections");
    expect((await figures(other.cashier, other)).collections.value).toBe("₹0.00");
  });

  it("an approval is waiting for whoever may decide it, never for who asked", async () => {
    const before = Number((await figures(h.billingHead)).approvals.value);
    const account = await db().patientAccount.findFirstOrThrow({ where: { branchId: h.branchId, charges: { some: { patientAmount: { gt: 1 } } } } });
    await billing.requestApproval(h.billingHead, { kind: "CONCESSION", accountId: account.id, amount: 1, reason: "Test", requestKey: randomUUID() });
    expect(Number((await figures(h.billingHead)).approvals.value)).toBe(before);
    expect(Number((await figures(h.admin)).approvals.value)).toBe(before + 1);
    expect((await figures(h.cashier)).approvals).toBeUndefined();
  });
});

describe("files", () => {
  it("text that looks like a formula is made safe; numbers below zero stay numbers", () => {
    expect(csvLine(["=1+1", "+91", "-x", "@a", " =1", "\t=1", "＝1", "Ordinary"])).toBe("'=1+1,'+91,'-x,'@a,' =1,'\t=1,'＝1,Ordinary\r\n");
    const columns = [{ key: "a", label: "A", type: "text" as const }, { key: "b", label: "B", type: "money" as const }, { key: "c", label: "C", type: "time" as const }];
    expect(csvRow({ a: `=cmd|"x"`, b: new Prisma.Decimal("-12.5"), c: new Date("2026-03-31T19:00:00Z") }, columns, zone)).toBe(`"'=cmd|""x""",-12.50,2026-04-01 00:30\r\n`);
    expect(rupeeText(new Prisma.Decimal("-12345678.9"))).toBe("-₹1,23,45,678.90");
    expect(rupeeText(new Prisma.Decimal("999999999999.99"))).toBe("₹9,99,99,99,99,999.99");
  });
});

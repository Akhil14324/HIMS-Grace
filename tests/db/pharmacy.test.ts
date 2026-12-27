/** The pharmacy: counter sales, ward requests, returns, discounts and consumables. Everything is fictional. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { AccessDenied, type Actor } from "@/modules/access/service";
import { balanceOf, openAccount, postCharge } from "@/modules/billing/accounts";
import { decideApproval, startCounter } from "@/modules/billing/service";
import * as pharmacy from "@/modules/pharmacy/service";
import { doseText } from "@/modules/pharmacy/policy";
import { recallBatch } from "@/modules/stores/service";

import { db, makeHospital, makeStock, makeVisit, race, short, stockOf, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  await startCounter(h.pharmacist, { branchId: h.branchId, counter: "Pharmacy 1", openingCash: 500 });
}, 180_000);

const n = (v: { toString(): string } | null | undefined) => Number(v);
const upi = (amount: number) => [{ mode: "UPI", amount, reference: "TEST" }];
type Rx = { itemId?: string | null; quantity?: number | null };
/** Doctors write these in their own module; the pharmacy only reads them. */
async function prescribe(lines: Rx[], about?: { patientId: string; visitId: string; encounterId?: string }) {
  const visit = about ?? await makeVisit(h, { doctor: h.doctor });
  const rx = await db().prescription.create({ data: {
    number: `RX-${short()}${short()}`, patientId: visit.patientId, visitId: visit.visitId, branchId: h.branchId, doctorId: h.doctor.userId,
    prescriptionLines: { create: lines.map((l, i) => ({ rank: i + 1, itemId: l.itemId ?? null, medicineName: "Test medicine", doseQuantity: 1, doseUnit: "tablet", morning: 1, night: 1, days: 5, route: "Oral", foodTiming: "AFTER" as const, quantity: l.quantity === undefined ? 10 : l.quantity })) },
  }, include: { prescriptionLines: { orderBy: { rank: "asc" } } } });
  await db().prescription.update({ where: { id: rx.id }, data: { status: "ISSUED", issuedAt: new Date() } });
  return { ...visit, id: rx.id, number: rx.number, lines: rx.prescriptionLines.map((l) => l.id) };
}
const sale = (lines: pharmacy.GiveLine[], over: Partial<pharmacy.SaleInput> = {}): pharmacy.SaleInput =>
  ({ storeId: h.stores.pharmacy.id, customerName: "Test customer", tenders: [], requestKey: randomUUID(), lines, ...over });
async function admit(doctor: Actor = h.doctor) {
  const visit = await makeVisit(h, { doctor });
  await db().visit.update({ where: { id: visit.visitId }, data: { type: "INPATIENT" } });
  const account = await db().$transaction((tx) => openAccount(tx, h.desk.userId, { id: visit.visitId, patientId: visit.patientId, branchId: h.branchId }));
  const admission = await db().admission.create({ data: { number: `ADM-${short()}${short()}`, patientId: visit.patientId, visitId: visit.visitId, branchId: h.branchId, accountId: account.id, departmentId: h.gen, kind: "EMERGENCY", mainDoctorId: doctor.userId, encounterId: visit.encounterId } });
  return { ...visit, accountId: account.id, admissionId: admission.id };
}

describe("a sale from a prescription", () => {
  it("lowers the stock, bills in the pharmacy's series and takes the money, once however often it is pressed", async () => {
    const { itemId, batchId } = await makeStock(h, { quantity: 20, mrp: 10.5, item: { taxPercent: 5 } }), rx = await prescribe([{ itemId }]);
    const start = await pharmacy.startSale(h.pharmacist, h.stores.pharmacy.id, { prescriptionId: rx.id });
    expect([start.lines[0].left, start.lines[0].item!.batches[0].batchId, start.lines[0].dose]).toEqual([10, batchId, "1 tablet in the morning and 1 tablet at night, after food, for 5 days"]);
    const input = sale([{ batchId, quantity: 10, prescriptionLineId: rx.lines[0] }], { prescriptionId: rx.id, tenders: [{ mode: "CASH", amount: 105 }] });
    const [one, two] = await Promise.all([pharmacy.sell(h.pharmacist, input), pharmacy.sell(h.pharmacist, input)]);
    expect(two.id).toBe(one.id);
    const saved = (await pharmacy.getSale(h.pharmacist, one.id))!;
    expect([await stockOf(h.stores.pharmacy.id, batchId), saved.bill!.series, n(saved.bill!.total), n(saved.bill!.taxAmount), n(saved.balance!.patientOwes)]).toEqual([10, "PHB", 105, 5, 0]);
    const paper = (await pharmacy.billForPrint(h.pharmacist, one.id))!;
    expect(paper.tax.map((t) => [t.rate, n(t.taxable), n(t.tax)])).toEqual([["5", 100, 5]]);
    expect((await pharmacy.labelsFor(h.pharmacist, one.id))!.labels[0].quantity).toBe(10);
  });
  it("never gives more than was prescribed, over two sales or two counters", async () => {
    const { itemId, batchId } = await makeStock(h, { quantity: 50 }), rx = await prescribe([{ itemId }]);
    const give = (quantity: number, who = h.pharmacist) => pharmacy.sell(who, sale([{ batchId, quantity, prescriptionLineId: rx.lines[0] }], { prescriptionId: rx.id, tenders: upi(quantity * 10) }));
    await give(4);
    expect((await pharmacy.pharmacyHome(h.pharmacist, h.branchId)).prescriptions.find((p) => p.id === rx.id)?.started).toBe(true);
    await expect(give(7)).rejects.toThrow("only 6 is still to be given");
    const { won, lost } = await race(give(6), give(6, h.pharmacist2));
    expect([won.length, lost]).toEqual([1, [expect.stringContaining("already given in full")]]);
    expect((await pharmacy.pharmacyHome(h.pharmacist, h.branchId)).prescriptions.some((p) => p.id === rx.id)).toBe(false);
  });
  it("refuses a stopped, replaced or cancelled medicine", async () => {
    const { itemId, batchId } = await makeStock(h), rx = await prescribe([{ itemId }, { itemId }]);
    const give = (i: number) => pharmacy.sell(h.pharmacist, sale([{ batchId, quantity: 1, prescriptionLineId: rx.lines[i] }], { prescriptionId: rx.id, tenders: upi(10) }));
    await db().prescriptionLine.update({ where: { id: rx.lines[0] }, data: { stoppedAt: new Date(), stopReason: "Test" } });
    await expect(give(0)).rejects.toThrow("stopped");
    await db().prescription.update({ where: { id: rx.id }, data: { status: "REPLACED" } });
    await expect(give(1)).rejects.toThrow("replaced");
    await db().prescription.update({ where: { id: rx.id }, data: { status: "CANCELLED" } });
    await expect(give(1)).rejects.toThrow("cancelled");
    expect(await stockOf(h.stores.pharmacy.id, batchId)).toBe(10);
  });
  it("needs a reason for another medicine, a second pharmacist for a high-risk one, and a check of an allergy", async () => {
    const asked = await makeStock(h), risky = await makeStock(h, { item: { isHighRisk: true, genericName: "riskol" } }), rx = await prescribe([{ itemId: asked.itemId }]);
    const line = { batchId: risky.batchId, quantity: 1, prescriptionLineId: rx.lines[0] };
    const give = (over: object, more: Partial<pharmacy.SaleInput> = {}) => pharmacy.sell(h.pharmacist, sale([{ ...line, ...over }], { prescriptionId: rx.id, tenders: upi(10), ...more }));
    await expect(give({})).rejects.toThrow("Say why");
    await expect(give({ substituteReason: "Out of stock", checkedById: h.pharmacist.userId })).rejects.toThrow("Another pharmacist");
    await expect(give({ substituteReason: "Out of stock", checkedById: h.nurse.userId })).rejects.toThrow("Another pharmacist");
    await db().patientAllergy.create({ data: { patientId: rx.patientId, substance: "Riskol", genericName: "riskol", recordedById: h.doctor.userId } });
    const good = { substituteReason: "Out of stock", checkedById: h.pharmacist2.userId };
    await expect(give(good)).rejects.toThrow("allergy recorded to Riskol");
    const made = await give(good, { allergyChecked: true });
    expect((await pharmacy.getSale(h.doctor, made.id))!.lines[0]).toMatchObject({ substituteReason: "Out of stock", checkedById: h.pharmacist2.userId });
  });
  it("collects only its own money when other work on the visit is unpaid", async () => {
    const { itemId, batchId } = await makeStock(h), rx = await prescribe([{ itemId }]);
    await db().$transaction(async (tx) => {
      const account = await openAccount(tx, h.desk.userId, { id: rx.visitId, patientId: rx.patientId, branchId: h.branchId });
      await postCharge(tx, h.desk.userId, { accountId: account.id, kind: "SERVICE", heading: "INVESTIGATION", description: "Test", unitPrice: 500, source: { type: "test", id: randomUUID() } });
    });
    const give = (paid: number) => pharmacy.sell(h.pharmacist, sale([{ batchId, quantity: 2, prescriptionLineId: rx.lines[0] }], { prescriptionId: rx.id, tenders: upi(paid) }));
    await expect(give(19)).rejects.toThrow("₹1.00 is still to be paid");
    await expect(give(30)).rejects.toThrow("₹20.00 is to be paid, not ₹30.00");
    const made = await give(20);
    expect(n((await balanceOf(made.accountId)).patientOwes)).toBe(500);
    expect(await pharmacy.getSale(h.pharmacist, made.id)).toMatchObject({ number: made.number });
  });
});

describe("a sale over the counter", () => {
  it("sells the last strip to one of two customers", async () => {
    const { batchId } = await makeStock(h, { quantity: 1 });
    const { won, lost } = await race(...[h.pharmacist, h.pharmacist2].map((who) => pharmacy.sell(who, sale([{ batchId, quantity: 1 }], { tenders: upi(10) }))));
    expect([won.length, lost, await stockOf(h.stores.pharmacy.id, batchId)]).toEqual([1, [expect.stringContaining("not enough")], 0]);
    expect(await db().pharmacySale.count({ where: { pharmacySaleLines: { some: { batchId } } } })).toBe(1);
  });
  it("offers the soonest expiry first and refuses expired, recalled and unsold things", async () => {
    const { itemId, batchId } = await makeStock(h), item = { itemId, mrp: 10, unitCost: 5 };
    const [soon, old] = await Promise.all([["2027-06-30", "S"], ["2024-01-31", "O"]].map(([expiry, batchNumber]) => db().itemBatch.create({ data: { ...item, batchNumber, expiry: new Date(expiry) } })));
    for (const b of [soon, old]) await db().stockMovement.create({ data: { storeId: h.stores.pharmacy.id, batchId: b.id, kind: "OPENING", quantity: 5, sourceType: "test", sourceId: randomUUID() } });
    expect((await pharmacy.itemForSale(h.pharmacist, h.stores.pharmacy.id, itemId))!.batches.map((b) => b.batchId)).toEqual([soon.id, batchId]);
    await expect(pharmacy.sell(h.pharmacist, sale([{ batchId: old.id, quantity: 1 }], { tenders: upi(10) }))).rejects.toThrow("expired or recalled");
    await recallBatch(h.pharmacist, soon.id, "Notice");
    await expect(pharmacy.sell(h.pharmacist, sale([{ batchId: soon.id, quantity: 1 }], { tenders: upi(10) }))).rejects.toThrow("expired or recalled");
    const unsold = await makeStock(h, { item: { isSellable: false } });
    await expect(pharmacy.sell(h.pharmacist, sale([{ batchId: unsold.batchId, quantity: 1 }], { tenders: upi(10) }))).rejects.toThrow("not for sale");
  });
  it("needs the outside doctor for a prescription medicine, and puts H1 in the register", async () => {
    const { batchId } = await makeStock(h, { item: { schedule: "H1" } });
    const input = sale([{ batchId, quantity: 2 }], { tenders: upi(20) });
    await expect(pharmacy.sell(h.pharmacist, { ...input, prescriberName: "Dr Outside" })).rejects.toThrow("name and address of the doctor");
    const made = await pharmacy.sell(h.pharmacist, { ...input, prescriberName: "Dr Outside", prescriberAddress: "1 Test Street" });
    const day = 86_400_000, rows = await pharmacy.medicineRegister(h.pharmacist, h.branchId, { schedule: "H1", from: new Date(Date.now() - day), to: new Date(Date.now() + day) });
    expect(rows.find((r) => r.saleId === made.id)).toMatchObject({ patient: "Test customer", prescriber: "Dr Outside, 1 Test Street" });
    await expect(pharmacy.medicineRegister(h.nurse, h.branchId, { schedule: "H1", from: new Date(), to: new Date() })).rejects.toThrow(AccessDenied);
  });
  it("refuses other roles, another branch, other stores and a patient nobody sent", async () => {
    const { batchId } = await makeStock(h), input = sale([{ batchId, quantity: 1 }], { tenders: upi(10) });
    for (const who of [h.storeKeeper, h.nurse, h.cashier, other.pharmacist]) await expect(pharmacy.sell(who, { ...input, requestKey: randomUUID() })).rejects.toThrow(AccessDenied);
    const stranger = await makeVisit(h);
    await expect(pharmacy.sell(h.pharmacist, { ...input, patientId: stranger.patientId })).rejects.toThrow(AccessDenied);
    await expect(pharmacy.sell(h.pharmacist, { ...input, customerName: "" })).rejects.toThrow("customer's name");
    const made = await pharmacy.sell(h.pharmacist, input);
    expect([await pharmacy.getSale(other.pharmacist, made.id), await pharmacy.getSale(h.doctor, made.id)]).toEqual([null, null]);
    await expect(pharmacy.getSale(h.storeKeeper, made.id)).rejects.toThrow(AccessDenied);
  });
  it("finds a prescription, a patient and a sale", async () => {
    const { itemId } = await makeStock(h), rx = await prescribe([{ itemId }]), { uhid } = await db().patient.findUniqueOrThrow({ where: { id: rx.patientId } });
    expect((await pharmacy.find(h.pharmacist, rx.number.toLowerCase())).map((f) => f.href)).toContain(`/pharmacy/sale?prescription=${rx.id}`);
    expect((await pharmacy.find(h.pharmacist, uhid)).map((f) => f.href)).toEqual([`/pharmacy/sale?prescription=${rx.id}`, `/pharmacy/sale?patient=${rx.patientId}`]);
    expect(await pharmacy.find(other.pharmacist, rx.number)).toEqual([]);
  });
});

describe("returns", () => {
  it("takes back sealed and opened medicines to the right store and asks for the refund", async () => {
    const { batchId } = await makeStock(h, { quantity: 10 }), made = await pharmacy.sell(h.pharmacist, sale([{ batchId, quantity: 6 }], { tenders: upi(60) }));
    const { lines: [line] } = (await pharmacy.getSale(h.pharmacist, made.id))!;
    const back = (quantity: number, sealed: boolean, requestKey = randomUUID()) => pharmacy.returnSale(h.pharmacist, made.id, { reason: "Not needed", requestKey, lines: [{ saleLineId: line.id, quantity, sealed }] });
    const key = randomUUID(), [one, two] = await Promise.all([back(2, true, key), back(2, true, key)]);
    expect(two.id).toBe(one.id);
    await back(1, false);
    await expect(back(4, true)).rejects.toThrow("only 3 can still come back");
    expect([await stockOf(h.stores.pharmacy.id, batchId), await stockOf(h.stores.hold.id, batchId)]).toEqual([6, 1]);
    const saved = (await pharmacy.getSale(h.pharmacist, made.id))!;
    expect([saved.approvals.map((a) => [a.kind, n(a.amount)]), n(saved.balance!.patientOwes), saved.bill!.creditNotes.length]).toEqual([[["REFUND", 20], ["REFUND", 10]], -30, 2]);
    await expect(pharmacy.returnSale(other.pharmacist, made.id, { reason: "x", requestKey: randomUUID(), lines: [{ saleLineId: line.id, quantity: 1 }] })).rejects.toThrow(AccessDenied);
    await decideApproval(h.admin, saved.approvals[0].id, { approve: true, version: 1 });
    await pharmacy.payBack(h.pharmacist, made.id, saved.approvals[0].id, { mode: "UPI", reference: "TEST", requestKey: randomUUID() });
    expect(n((await balanceOf(made.accountId)).patientOwes)).toBe(-10);
  });
  it("never takes back injections or refrigerated medicines", async () => {
    for (const item of [{ form: "Injection" }, { keepCold: true }]) {
      const { batchId } = await makeStock(h, { item }), made = await pharmacy.sell(h.pharmacist, sale([{ batchId, quantity: 1 }], { tenders: upi(10) }));
      const line = await db().pharmacySaleLine.findFirstOrThrow({ where: { saleId: made.id } });
      await expect(pharmacy.returnSale(h.pharmacist, made.id, { reason: "x", requestKey: randomUUID(), lines: [{ saleLineId: line.id, quantity: 1, sealed: true }] })).rejects.toThrow("not taken back");
    }
  });
  it("discounts through an approval, only on items that allow one, and refunds no more than was paid", async () => {
    const yes = await makeStock(h), no = await makeStock(h, { item: { discountAllowed: false } });
    const made = await pharmacy.sell(h.pharmacist, sale([{ batchId: yes.batchId, quantity: 10 }, { batchId: no.batchId, quantity: 10 }], { tenders: upi(200) }));
    const ask = (amount: string) => pharmacy.askDiscount(h.pharmacist, made.id, { amount, reason: "Staff family", requestKey: randomUUID() });
    await expect(ask("101")).rejects.toThrow("₹100.00 of this bill");
    const request = await ask("20");
    await decideApproval(h.admin, request.id, { approve: true, version: 1 });
    await pharmacy.askRefund(h.pharmacist, made.id, { reason: "Discount", requestKey: randomUUID() });
    await expect(pharmacy.askRefund(h.pharmacist, made.id, { reason: "Again", requestKey: randomUUID() })).rejects.toThrow("nothing more");
    // Everything comes back: 200 charged, 20 discounted, so 180 is credited.
    const lines = await db().pharmacySaleLine.findMany({ where: { saleId: made.id } });
    await pharmacy.returnSale(h.pharmacist, made.id, { reason: "All", requestKey: randomUUID(), lines: lines.map((l) => ({ saleLineId: l.id, quantity: 10, sealed: true })) });
    expect([n((await balanceOf(made.accountId)).patientOwes), n((await balanceOf(made.accountId)).charged)]).toEqual([-200, 0]);
  });
});

describe("wards and theatre", () => {
  it("asks, is given part and then the rest, receives, and pays through the running bill", async () => {
    const { itemId, batchId } = await makeStock(h, { quantity: 10 }), stay = await admit(), rx = await prescribe([{ itemId, quantity: 8 }], stay);
    const input = { visitId: stay.visitId, departmentId: h.gen, requestKey: randomUUID(), lines: [{ itemId, quantity: 8, prescriptionLineId: rx.lines[0] }] };
    const [request, same] = await Promise.all([pharmacy.requestMedicines(h.nurse, input), pharmacy.requestMedicines(h.nurse, input)]);
    expect(same.id).toBe(request.id);
    await expect(pharmacy.requestMedicines(h.theatreNurse, { ...input, requestKey: randomUUID() })).rejects.toThrow(AccessDenied);
    await expect(pharmacy.requestMedicines(h.pharmacist, { ...input, requestKey: randomUUID() })).rejects.toThrow(AccessDenied);
    const lineId = (await pharmacy.getMedicineRequest(h.pharmacist, request.id))!.lines[0].id;
    const issue = (quantity: number, version: number, who = h.pharmacist, requestKey = randomUUID()) => pharmacy.issueMedicines(who, request.id, { version, requestKey, lines: [{ lineId, batchId, quantity }] });
    await expect(issue(1, 1, h.nurse)).rejects.toThrow(AccessDenied);
    const { won, lost } = await race(issue(5, 1), issue(5, 1, h.pharmacist2));
    expect([won.length, lost.length]).toEqual([1, 1]);
    await expect(issue(4, 2)).rejects.toThrow("only 3 is still to be given");
    await expect(pharmacy.receiveMedicines(h.nurse, request.id, { version: 2, lines: [{ lineId, quantity: 6 }] })).rejects.toThrow("sent 5");
    await pharmacy.receiveMedicines(h.nurse, request.id, { version: 2, lines: [{ lineId, quantity: 5 }] });
    const key = randomUUID(), [a, b] = [await issue(3, 3, h.pharmacist, key), await issue(3, 3, h.pharmacist, key)];
    expect(b.id).toBe(a.id);
    const done = await pharmacy.receiveMedicines(h.nurse, request.id, { version: 4, lines: [{ lineId, quantity: 3 }] });
    expect([done.status, await stockOf(h.stores.pharmacy.id, batchId), n((await balanceOf(stay.accountId)).patientOwes), await db().bill.count({ where: { accountId: stay.accountId } })]).toEqual(["RECEIVED", 2, 80, 0]);
    expect(a.isConsumption).toBe(false);

    // Two come back: off the bill at once, on the shelf only when the pharmacist has looked.
    const saleLineId = (await db().pharmacySaleLine.findFirstOrThrow({ where: { saleId: a.id } })).id;
    await pharmacy.returnFromWard(h.nurse, a.id, { reason: "Stopped", requestKey: randomUUID(), lines: [{ saleLineId, quantity: 2 }] });
    expect([n((await balanceOf(stay.accountId)).patientOwes), await stockOf(h.stores.hold.id, batchId)]).toEqual([60, 2]);
    const waiting = (await pharmacy.wardReturns(h.pharmacist, h.branchId)).find((r) => r.batch.id === batchId)!;
    await expect(pharmacy.checkWardReturn(h.nurse, waiting.id, true)).rejects.toThrow(AccessDenied);
    const checks = await race(pharmacy.checkWardReturn(h.pharmacist, waiting.id, true), pharmacy.checkWardReturn(h.pharmacist2, waiting.id, false));
    expect(checks.won.length).toBe(1);
    expect(await stockOf(h.stores.hold.id, batchId)).toBe(0);
    expect((await pharmacy.wardReturns(h.pharmacist, h.branchId)).some((r) => r.id === waiting.id)).toBe(false);
  });
  it("puts a counter sale of an admitted patient on the running bill, without payment", async () => {
    const { itemId, batchId } = await makeStock(h), stay = await admit(), rx = await prescribe([{ itemId }], stay);
    const input = sale([{ batchId, quantity: 2, prescriptionLineId: rx.lines[0] }], { prescriptionId: rx.id });
    await expect(pharmacy.sell(h.pharmacist, { ...input, tenders: upi(20) })).rejects.toThrow("running bill");
    const made = await pharmacy.sell(h.pharmacist, input);
    expect([made.accountId, n((await balanceOf(stay.accountId)).patientOwes)]).toEqual([stay.accountId, 20]);
  });
  it("closes a request, and refuses one for a stay that has ended", async () => {
    const { itemId } = await makeStock(h), stay = await admit(), input = { visitId: stay.visitId, departmentId: h.gen, requestKey: randomUUID(), lines: [{ itemId, quantity: 1 }] };
    const request = await pharmacy.requestMedicines(h.doctor, input);
    await pharmacy.closeMedicineRequest(h.nurse, request.id, { reason: "Not needed", version: 1 });
    await expect(pharmacy.closeMedicineRequest(h.pharmacist, request.id, { reason: "Again", version: 2 })).rejects.toThrow("already dealt with");
    await db().admission.update({ where: { id: stay.admissionId }, data: { status: "DISCHARGED", dischargedAt: new Date(), outcome: "ROUTINE" as never } }).catch(() => db().admission.update({ where: { id: stay.admissionId }, data: { status: "CANCELLED" } }));
    await expect(pharmacy.requestMedicines(h.nurse, { ...input, requestKey: randomUUID() })).rejects.toThrow("ended");
  });
  it("records consumables from the ward's store, soonest expiry first, once, and corrects a mistake", async () => {
    const stay = await admit(), { itemId, batchId } = await makeStock(h, { quantity: 3, storeId: h.stores.ward.id, item: { isMedicine: false } });
    const soon = await db().itemBatch.create({ data: { itemId, batchNumber: "S", expiry: new Date("2027-06-30"), mrp: 20, unitCost: 5 } });
    await db().stockMovement.create({ data: { storeId: h.stores.ward.id, batchId: soon.id, kind: "OPENING", quantity: 2, sourceType: "test", sourceId: randomUUID() } });
    const use = (quantity: number, who = h.nurse, requestKey = randomUUID(), accountId = stay.accountId) => db().$transaction((tx) => pharmacy.consumeItems(tx, who, { storeId: h.stores.ward.id, accountId, patientId: stay.patientId, items: [{ itemId, quantity }], requestKey }));
    const key = randomUUID(), [one, two] = await Promise.all([use(3, h.nurse, key), use(3, h.nurse, key)]);
    expect([two.id === one.id, one.isConsumption, await stockOf(h.stores.ward.id, soon.id), await stockOf(h.stores.ward.id, batchId), n((await balanceOf(stay.accountId)).patientOwes)]).toEqual([true, true, 0, 2, 50]);
    await expect(use(1, h.theatreNurse)).rejects.toThrow(AccessDenied);
    await expect(use(1, h.nurse, randomUUID(), (await admit()).accountId)).rejects.toThrow("not this patient's");
    const { won, lost } = await race(use(2), use(2, h.nurse2));
    expect([won.length, lost]).toEqual([1, [expect.stringContaining("not enough usable stock")]]);
    const charge = await db().charge.findFirstOrThrow({ where: { accountId: stay.accountId } });
    expect([charge.heading, charge.kind]).toEqual(["CONSUMABLE", "ITEM"]);
    const wrong = await db().pharmacySaleLine.findFirstOrThrow({ where: { saleId: one.id, batchId } });
    await pharmacy.returnFromWard(h.nurse, one.id, { reason: "Typed wrongly", requestKey: randomUUID(), lines: [{ saleLineId: wrong.id, quantity: 1 }] });
    expect([await stockOf(h.stores.ward.id, batchId), n((await balanceOf(stay.accountId)).patientOwes)]).toEqual([1, 60]);
  });
});

it("says how to take a medicine in plain words", () => {
  const base = { doseQuantity: 5, doseUnit: "ml", whenNeeded: false, foodTiming: "ANY" as const, route: "Oral" };
  expect([doseText({ ...base, everyHours: 8, days: 1 }), doseText({ ...base, whenNeeded: true, everyHours: 6 }), doseText({ ...base, everyHours: 168, days: 28 })])
    .toEqual(["5 ml every 8 hours, for 1 day", "5 ml when needed, at least 6 hours apart", "5 ml once a week, for 28 days"]);
});

/** Stores: lists, orders, receipts, transfers, requests, vendor returns, counts and recalls. Everything is fictional. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { AccessDenied, type Actor } from "@/modules/access/service";
import { parseExpiry } from "@/modules/stores/policy";
import * as stores from "@/modules/stores/service";

import { db, makeHospital, makeStock, race, short, stockOf, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital, vendorId: string;
beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  vendorId = (await stores.saveVendor(h.storeKeeper, null, h.hospitalId, { name: `Vendor ${short()}`, gstin: "", drugLicence: "", phone: "", paymentDays: "30" })).id;
}, 180_000);

const n = (v: { toString(): string }) => Number(v);
const line = (itemId: string, over: Partial<stores.ReceiptLineInput> = {}): stores.ReceiptLineInput =>
  ({ itemId, batchNumber: `B${short()}`, expiry: "12/2030", quantity: 10, free: 0, price: 5, discount: 0, tax: 0, mrp: 10, ...over });
const receipt = (lines: stores.ReceiptLineInput[], over: Partial<stores.ReceiptInput> = {}): stores.ReceiptInput =>
  ({ storeId: h.stores.central.id, vendorId, orderId: "", invoiceNumber: `INV-${short()}`, invoiceDate: "2026-04-01", requestKey: randomUUID(), lines, ...over });
const newItem = async (over: Record<string, unknown> = {}) => (await makeStock(h, { quantity: 0, item: over })).itemId;
const order = (itemId: string, quantity: number, by: Actor = h.storeKeeper, submit = true) =>
  stores.createOrder(by, { storeId: h.stores.central.id, vendorId, expectedOn: "", submit, requestKey: randomUUID(), lines: [{ itemId, quantity, price: "5" }] });
const version = async (id: string) => (await db().purchaseOrder.findUniqueOrThrow({ where: { id } })).version;

describe("items and vendors", () => {
  const input = (over: Partial<stores.ItemInput> = {}): stores.ItemInput => ({
    code: `T-${short()}`, name: "Test syrup", genericName: "Testol", categoryId: "", form: "Syrup", strength: "5 mg/ml", unit: "Bottle", packSize: "1", hsn: "", taxPercent: "5", minimumQuantity: "3",
    manufacturer: "", schedule: "H", defaultRoute: "", defaultDoseUnit: "", flags: ["isMedicine", "isSellable", "hasExpiry"], ...over,
  });
  it("creates and changes an item, and refuses a second change made from an old screen", async () => {
    const made = input(), item = await stores.saveItem(h.storeKeeper, null, made);
    await stores.saveItem(h.admin, item.id, { ...made, name: "Test syrup new" }, { version: 1 });
    await expect(stores.saveItem(h.storeKeeper, item.id, made, { version: 1 })).rejects.toThrow("Someone else changed");
    const saved = await db().item.findUniqueOrThrow({ where: { id: item.id } });
    expect([saved.name, saved.genericName, saved.schedule, saved.discountAllowed]).toEqual(["Test syrup new", "testol", "H", false]);
    expect((await stores.searchItems(h.pharmacist, "syrup new")).map((i) => i.id)).toContain(item.id);
  });
  it("refuses a pharmacist and a nurse, and a cashier sees nothing", async () => {
    await expect(stores.saveItem(h.pharmacist, null, input())).rejects.toThrow(AccessDenied);
    await expect(stores.saveItem(h.nurse, null, input())).rejects.toThrow(AccessDenied);
    await expect(stores.listItems(h.cashier, {})).rejects.toThrow(AccessDenied);
    await expect(stores.saveVendor(h.storeKeeper, null, other.hospitalId, { name: "X", gstin: "", drugLicence: "", phone: "", paymentDays: "" })).rejects.toThrow("your own hospital");
  });
  it("reads expiry dates as they are printed on packs", () => {
    expect([parseExpiry("2/28"), parseExpiry("02/2028"), parseExpiry("2028-02")].map((d) => d?.toISOString().slice(0, 10))).toEqual(["2028-02-29", "2028-02-29", "2028-02-29"]);
    expect([parseExpiry("13/2028"), parseExpiry("soon"), parseExpiry("2028-02-31")]).toEqual([null, null, null]);
  });
});

describe("orders and receipts", () => {
  it("goes from order to approval to goods, partly and then fully", async () => {
    const itemId = await newItem(), made = await order(itemId, 10);
    await expect(stores.decideOrder(h.storeKeeper, made.id, { approve: true, version: 1 })).rejects.toThrow(AccessDenied);
    await expect(stores.receiveGoods(h.storeKeeper, receipt([line(itemId)], { orderId: made.id }))).rejects.toThrow("not approved");
    await stores.decideOrder(h.admin, made.id, { approve: true, version: 1 });
    const batchNumber = `B${short()}`;
    await stores.receiveGoods(h.storeKeeper, receipt([line(itemId, { quantity: 4, batchNumber })], { orderId: made.id }));
    expect((await stores.getOrder(h.storeKeeper, made.id)).status).toBe("APPROVED");
    const last = await stores.receiveGoods(h.storeKeeper, receipt([line(itemId, { quantity: 6, batchNumber })], { orderId: made.id }));
    expect((await stores.getOrder(h.storeKeeper, made.id)).status).toBe("RECEIVED");
    const batch = await db().itemBatch.findFirstOrThrow({ where: { itemId, batchNumber } });
    expect(await stockOf(h.stores.central.id, batch.id)).toBe(10);
    // Cancelling the second delivery opens the order again.
    await stores.askReceiptCancel(h.storeKeeper, last.id, { reason: "Typed wrongly", version: 1 });
    await stores.decideReceiptCancel(h.admin, last.id, { approve: true, version: 2 });
    expect([await stockOf(h.stores.central.id, batch.id), (await stores.getOrder(h.admin, made.id)).status]).toEqual([4, "APPROVED"]);
  });
  it("lets a draft be changed and nobody approve their own order", async () => {
    const [a, b] = [await newItem(), await newItem()], made = await order(a, 3, h.storeKeeper, false);
    await stores.changeOrder(h.storeKeeper, made.id, { vendorId, expectedOn: "2027-01-05", submit: false, version: 1, lines: [{ itemId: b, quantity: 2, price: 1 }, { itemId: a, quantity: 1, price: 1 }] });
    await stores.changeOrder(h.storeKeeper, made.id, { vendorId, expectedOn: "", submit: true, version: 2, lines: [{ itemId: b, quantity: 7, price: 2 }] });
    const saved = await stores.getOrder(h.admin, made.id);
    expect([saved.status, saved.lines.map((l) => [l.itemId, n(l.quantity)]), n(saved.total)]).toEqual(["SUBMITTED", [[b, 7]], 14]);
    await stores.decideOrder(h.admin, made.id, { approve: false, reason: "Too many", version: 3 });
    await stores.cancelOrder(h.storeKeeper, made.id, { reason: "Not needed", version: await version(made.id) });
    await expect(stores.cancelOrder(h.storeKeeper, made.id, { reason: "Again", version: await version(made.id) })).rejects.toThrow("already dealt with");
  });
  it("works out the unit cost with free goods, discount and tax", async () => {
    const itemId = await newItem();
    // 100 at 10 less 10% is 900, plus 5% tax is 945, over 105 units.
    const made = await stores.receiveGoods(h.storeKeeper, receipt([line(itemId, { quantity: 100, free: 5, price: 10, discount: 10, tax: 5, mrp: 20 })]));
    const saved = await stores.getReceipt(h.storeKeeper, made.id);
    expect([n(saved.total), n(saved.lines[0].batch.unitCost), await stockOf(h.stores.central.id, saved.lines[0].batchId)]).toEqual([945, 9, 105]);
  });
  it("saves a delivery once when pressed twice, and refuses the same invoice again", async () => {
    const itemId = await newItem(), input = receipt([line(itemId)]);
    const [one, two] = await Promise.all([stores.receiveGoods(h.storeKeeper, input), stores.receiveGoods(h.storeKeeper, input)]);
    expect(two.id).toBe(one.id);
    await expect(stores.receiveGoods(h.storeKeeper, { ...input, invoiceNumber: input.invoiceNumber.toLowerCase(), requestKey: randomUUID() })).rejects.toThrow("already received");
    const again = race(...[1, 2].map(() => stores.receiveGoods(h.storeKeeper, receipt([line(itemId)], { invoiceNumber: "RACE-1" }))));
    expect([(await again).won.length, (await again).lost[0]]).toEqual([1, expect.stringContaining("already received")]);
  });
  it("refuses expired goods, a missing expiry, an MRP below cost, and stores of others", async () => {
    const itemId = await newItem(), save = (over: Partial<stores.ReceiptLineInput>, by = h.storeKeeper) => stores.receiveGoods(by, receipt([line(itemId, over)]));
    await expect(save({ expiry: "01/2020" })).rejects.toThrow("expired");
    await expect(save({ expiry: "" })).rejects.toThrow("needs an expiry");
    await expect(save({ price: 50 })).rejects.toThrow("more than its MRP");
    await expect(save({}, other.storeKeeper)).rejects.toThrow(AccessDenied);
    await expect(save({}, h.pharmacist)).rejects.toThrow(AccessDenied);
    await expect(save({}, h.nurse)).rejects.toThrow(AccessDenied);
    expect(await db().itemBatch.count({ where: { itemId } })).toBe(1);
  });
  it("does not cancel a receipt whose goods have left, nor for the person who asked", async () => {
    const itemId = await newItem(), made = await stores.receiveGoods(h.storeKeeper, receipt([line(itemId)]));
    const { batchId } = await db().goodsReceiptLine.findFirstOrThrow({ where: { receiptId: made.id } });
    await stores.moveBetween(h.storeKeeper, { fromStoreId: h.stores.central.id, toStoreId: h.stores.pharmacy.id, reason: "Refill", requestKey: randomUUID(), lines: [{ batchId, quantity: 1 }] });
    await stores.askReceiptCancel(h.storeKeeper, made.id, { reason: "Wrong", version: 1 });
    await expect(stores.decideReceiptCancel(h.storeKeeper, made.id, { approve: true, version: 2 })).rejects.toThrow(AccessDenied);
    await expect(stores.decideReceiptCancel(h.admin, made.id, { approve: true, version: 2 })).rejects.toThrow("already left the store");
    await stores.decideReceiptCancel(h.admin, made.id, { approve: false, version: 2 });
    expect((await stores.getReceipt(h.admin, made.id)).cancelReason).toBeNull();
  });
});

describe("between stores", () => {
  it("issues a nurse's request in parts and never more than was asked", async () => {
    const { itemId, batchId } = await makeStock(h, { quantity: 20, storeId: h.stores.central.id });
    const input = { fromStoreId: h.stores.central.id, toStoreId: h.stores.ward.id, note: "", requestKey: randomUUID(), lines: [{ itemId, quantity: 10 }] };
    const [request, same] = await Promise.all([stores.askForStock(h.nurse, input), stores.askForStock(h.nurse, input)]);
    expect(same.id).toBe(request.id);
    const { stockRequestLines: [want] } = (await stores.getRequest(h.storeKeeper, request.id))!;
    const issue = (quantity: number, v: number, requestKey = randomUUID()) => stores.issueRequest(h.storeKeeper, request.id, { requestKey, version: v, lines: [{ lineId: want.id, batchId, quantity }] });
    await expect(stores.issueRequest(h.nurse, request.id, { requestKey: randomUUID(), version: 1, lines: [{ lineId: want.id, batchId, quantity: 1 }] })).rejects.toThrow(AccessDenied);
    const key = randomUUID();
    await Promise.all([issue(4, 1, key), issue(4, 1, key)]);
    await expect(issue(7, 2)).rejects.toThrow("only 6 is still to be given");
    await issue(6, 2);
    expect([await stockOf(h.stores.central.id, batchId), await stockOf(h.stores.ward.id, batchId), (await stores.getRequest(h.nurse, request.id))!.status]).toEqual([10, 10, "ISSUED"]);
    await expect(stores.askForStock(h.nurse, { ...input, toStoreId: h.stores.theatre.id, requestKey: randomUUID() })).rejects.toThrow(AccessDenied);
    // The ward sends some back; it may not send stock to another ward.
    const back = { fromStoreId: h.stores.ward.id, reason: "Not needed", lines: [{ batchId, quantity: 3 }] };
    await stores.moveBetween(h.nurse, { ...back, toStoreId: h.stores.central.id, requestKey: randomUUID() });
    await expect(stores.moveBetween(h.nurse, { ...back, toStoreId: h.stores.theatre.id, requestKey: randomUUID() })).rejects.toThrow("main store or the pharmacy");
    expect(await stockOf(h.stores.central.id, batchId)).toBe(13);
  });
  it("moves once when pressed twice, and never below nothing for two people", async () => {
    const { batchId } = await makeStock(h, { quantity: 5, storeId: h.stores.central.id });
    const move = (quantity: number, requestKey = randomUUID()) => stores.moveBetween(h.storeKeeper, { fromStoreId: h.stores.central.id, toStoreId: h.stores.pharmacy.id, reason: "Refill", requestKey, lines: [{ batchId, quantity }] });
    const key = randomUUID();
    await Promise.all([move(1, key), move(1, key)]);
    expect(await stockOf(h.stores.central.id, batchId)).toBe(4);
    const { won, lost } = await race(move(3), move(3));
    expect([won.length, lost]).toEqual([1, [expect.stringContaining("not enough")]]);
  });
  it("sends expired goods only to the store that sells nothing, or back to the vendor", async () => {
    const { batchId } = await makeStock(h, { quantity: 5, storeId: h.stores.central.id, expiry: new Date("2024-01-31") });
    const move = (toStoreId: string) => stores.moveBetween(h.storeKeeper, { fromStoreId: h.stores.central.id, toStoreId, reason: "Expired", requestKey: randomUUID(), lines: [{ batchId, quantity: 2 }] });
    await expect(move(h.stores.pharmacy.id)).rejects.toThrow("expired or recalled");
    await move(h.stores.hold.id);
    const input = { storeId: h.stores.central.id, vendorId, reason: "Expired", requestKey: randomUUID(), lines: [{ batchId, quantity: 3 }] };
    const [one, two] = await Promise.all([stores.returnToVendor(h.storeKeeper, input), stores.returnToVendor(h.storeKeeper, input)]);
    expect([one.id === two.id, n(one.total), await stockOf(h.stores.central.id, batchId), await stockOf(h.stores.hold.id, batchId)]).toEqual([true, 15, 0, 2]);
    await expect(stores.returnToVendor(h.nurse, { ...input, requestKey: randomUUID() })).rejects.toThrow(AccessDenied);
  });
});

describe("counts and recalls", () => {
  it("moves the difference only after someone else approves, keeping what was sold meanwhile", async () => {
    const { batchId } = await makeStock(h, { quantity: 10 }), good = await makeStock(h, { quantity: 4 });
    const [count, same] = await Promise.all([stores.startCount(h.pharmacist, h.stores.pharmacy.id), stores.startCount(h.pharmacist, h.stores.pharmacy.id)]);
    expect(same.id).toBe(count.id);
    const save = (counted: string, reason: string, submit = false, v = 1) => stores.saveCount(h.pharmacist, count.id, { version: v, submit, lines: [{ batchId, counted, reason }, { batchId: good.batchId, counted: "4", reason: "" }] });
    await expect(save("8", "")).rejects.toThrow("say why it differs");
    await save("8", "Broken strip");
    await save("8", "Broken strip", true, 2);
    await stores.moveBetween(h.pharmacist, { fromStoreId: h.stores.pharmacy.id, toStoreId: h.stores.ward.id, reason: "Meanwhile", requestKey: randomUUID(), lines: [{ batchId, quantity: 1 }] });
    await expect(stores.decideCount(h.pharmacist, count.id, { approve: true, version: 3 })).rejects.toThrow(AccessDenied);
    await stores.decideCount(h.admin, count.id, { approve: true, version: 3 });
    expect([await stockOf(h.stores.pharmacy.id, batchId), await stockOf(h.stores.pharmacy.id, good.batchId)]).toEqual([7, 4]);
    expect(await db().stockMovement.findFirst({ where: { batchId, kind: "COUNT_LOSS" } })).toMatchObject({ reason: "Broken strip" });
  });
  it("blocks a recalled batch everywhere until an administrator ends the recall", async () => {
    const { batchId } = await makeStock(h, { quantity: 5, storeId: h.stores.central.id });
    await expect(stores.recallBatch(h.nurse, batchId, "Notice")).rejects.toThrow(AccessDenied);
    await stores.recallBatch(h.storeKeeper, batchId, "Notice from the maker");
    const move = () => stores.moveBetween(h.storeKeeper, { fromStoreId: h.stores.central.id, toStoreId: h.stores.pharmacy.id, reason: "Refill", requestKey: randomUUID(), lines: [{ batchId, quantity: 1 }] });
    await expect(move()).rejects.toThrow("recalled");
    await expect(stores.endRecall(h.storeKeeper, batchId)).rejects.toThrow(AccessDenied);
    await stores.endRecall(h.admin, batchId);
    await move();
  });
});

describe("what waits, and what each role sees", () => {
  it("lists low and expiring stock, and keeps costs from wards", async () => {
    const low = await makeStock(h, { quantity: 2, item: { name: `Low ${short()}`, minimumQuantity: 1_000_000_000 } });
    const soon = await makeStock(h, { quantity: 2, expiry: new Date(Date.now() + 5 * 86_400_000), item: { name: `Soon ${short()}` } });
    const work = await stores.needsAction(h.storeKeeper, h.branchId);
    expect(work.low.map((l) => l.id)).toContain(low.itemId);
    expect(work.soon.map((s) => s.batchId)).toContain(soon.batchId);
    expect((await stores.needsAction(other.storeKeeper, h.branchId)).soon).toEqual([]);
    const ward = await makeStock(h, { quantity: 3, storeId: h.stores.ward.id });
    const seen = await stores.stockNow(h.nurse, h.stores.ward.id);
    expect([seen.value, seen.rows.find((r) => r.id === ward.itemId)?.value]).toEqual([null, null]);
    await expect(stores.stockNow(h.nurse, h.stores.pharmacy.id)).rejects.toThrow(AccessDenied);
    await expect(stores.stockNow(h.pharmacist, h.stores.central.id)).rejects.toThrow(AccessDenied);
    await expect(stores.listOrders(h.nurse, { branchId: h.branchId })).rejects.toThrow(AccessDenied);
    expect(n((await stores.stockNow(h.storeKeeper, h.stores.pharmacy.id)).rows.find((r) => r.id === low.itemId)!.value!)).toBe(10);
    expect((await stores.itemHistory(h.storeKeeper, low.itemId, 1)).rows).toHaveLength(1);
    expect((await stores.itemHistory(h.nurse, low.itemId, 1)).rows).toHaveLength(0);
  });
});

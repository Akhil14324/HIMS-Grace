/** Purchase orders and goods received. Each function checks the store first. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { D, paise, sum, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { receiptIsPaid } from "@/modules/finance/service";
import { batchFor, moveStock } from "@/modules/stock/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { audit, isId, once, PAGE, pageOf, quantityOf, requireBuying, requireStore, saving, storeWhere, type Tx } from "./access";
import { vendorOf } from "./lists";
import { itemText, parseExpiry, today } from "./policy";

const money = (value: string | number, label: string) => {
  let amount: Amount;
  try { amount = D(typeof value === "string" ? value.replace(/[,\s₹]/g, "") || 0 : value); } catch { throw new Invalid(`${label} must be an amount.`); }
  if (!amount.isFinite() || amount.lt(0) || amount.gt(99_999_999) || amount.decimalPlaces() > 2) throw new Invalid(`${label} must be an amount in rupees and paise.`);
  return amount;
};
const percent = (value: string | number, label: string) => {
  const p = money(value, label);
  if (p.gt(100)) throw new Invalid(`${label} must be a percentage up to 100.`);
  return p;
};
const dateOf = (typed: string, label: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(typed) ? parseExpiry(typed) : null;
  if (!date) throw new Invalid(`${label} is not a date.`);
  return date;
};

// ───── Orders ─────

export interface OrderInput {
  storeId: string; vendorId: string; expectedOn: string; submit: boolean; requestKey: string;
  lines: { itemId: string; quantity: string | number; price: string | number }[];
}

async function orderLines(input: OrderInput["lines"]) {
  if (!input.length) throw new Invalid("Add at least one item.");
  if (input.length > 200) throw new Invalid("An order holds up to 200 lines.");
  const lines = input.map((l) => ({ itemId: l.itemId, quantity: quantityOf(l.quantity), price: money(l.price, "Price") }));
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new Invalid("An item is on the order twice. Put it on one line.");
  if (lines.some((l) => !isId(l.itemId)) || (await getDb().item.count({ where: { id: { in: lines.map((l) => l.itemId) }, isActive: true } })) !== lines.length) throw new Invalid("Choose items from the list.");
  return lines;
}

export async function createOrder(actor: Actor, input: OrderInput) {
  const store = await requireStore(actor, input.storeId, "create");
  const vendor = await vendorOf(store.branch.hospitalId, input.vendorId);
  const lines = await orderLines(input.lines);
  const expectedOn = input.expectedOn ? dateOf(input.expectedOn, "Delivery date") : null;
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.purchaseOrder.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const order = await tx.purchaseOrder.create({ data: {
      number: await nextNumber(tx, store.branchId, "PO"), storeId: store.id, vendorId: vendor.id, status: input.submit ? "SUBMITTED" : "DRAFT", expectedOn,
      requestKey: input.requestKey, createdById: actor.userId, updatedById: actor.userId, purchaseOrderLines: { create: lines },
    } });
    await audit(tx, actor, input.submit ? "order.submitted" : "order.created", "purchase_order", order.id, { branchId: store.branchId });
    await announce(tx, "stock", store.branchId, order.id);
    return order;
  });
}

async function orderFor(actor: Actor, id: string, action: "read" | "create" | "update" | "approve") {
  const order = isId(id) ? await getDb().purchaseOrder.findUnique({ where: { id }, include: { store: true } }) : null;
  if (!order) throw new Invalid("No such order.");
  await requireStore(actor, order.storeId, action);
  return order;
}

async function step(tx: Tx, actor: Actor, order: { id: string; store: { branchId: string } }, version: number, from: ("DRAFT" | "SUBMITTED" | "APPROVED")[], action: string, data: Prisma.PurchaseOrderUncheckedUpdateManyInput) {
  const { count } = await tx.purchaseOrder.updateMany({ where: { id: order.id, version, status: { in: from } }, data: { ...data, updatedById: actor.userId, version: { increment: 1 } } });
  if (!count) throw new Invalid("This order was already dealt with. Reload.");
  await audit(tx, actor, action, "purchase_order", order.id, { branchId: order.store.branchId });
  await announce(tx, "stock", order.store.branchId, order.id);
}

/** Changes a draft. Lines cannot be deleted, so one taken off stays as nothing and is not shown. */
export async function changeOrder(actor: Actor, id: string, input: Omit<OrderInput, "storeId" | "requestKey"> & { version: number }) {
  const order = await orderFor(actor, id, "update");
  const store = await requireStore(actor, order.storeId, "update");
  const vendor = await vendorOf(store.branch.hospitalId, input.vendorId);
  const lines = await orderLines(input.lines);
  const expectedOn = input.expectedOn ? dateOf(input.expectedOn, "Delivery date") : null;
  return saving(async (tx) => {
    await step(tx, actor, order, input.version, ["DRAFT"], input.submit ? "order.submitted" : "order.changed", { vendorId: vendor.id, expectedOn, cancelReason: null, status: input.submit ? "SUBMITTED" : "DRAFT" });
    const old = await tx.purchaseOrderLine.findMany({ where: { orderId: id }, orderBy: { id: "asc" } });
    for (const [i, line] of lines.entries()) {
      if (old[i]) await tx.purchaseOrderLine.update({ where: { id: old[i].id }, data: line });
      else await tx.purchaseOrderLine.create({ data: { ...line, orderId: id } });
    }
    await tx.purchaseOrderLine.updateMany({ where: { id: { in: old.slice(lines.length).map((l) => l.id) } }, data: { quantity: 0 } });
    return order;
  });
}

/** Approved or sent back by someone other than the person who made it. */
export async function decideOrder(actor: Actor, id: string, input: { approve: boolean; reason?: string; version: number }) {
  const order = await orderFor(actor, id, "approve");
  if (order.createdById === actor.userId || order.updatedById === actor.userId) throw new Invalid("Someone else has to approve your own order.");
  const reason = input.approve ? null : text(input.reason ?? "", "Reason", 300);
  await saving((tx) => step(tx, actor, order, input.version, ["SUBMITTED"], input.approve ? "order.approved" : "order.sent_back", input.approve
    ? { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date(), cancelReason: null } : { status: "DRAFT", cancelReason: reason }));
}

/** An order on which nothing has come may be cancelled; one partly received is closed instead. */
export async function cancelOrder(actor: Actor, id: string, input: { reason: string; version: number }) {
  const order = await orderFor(actor, id, "update");
  const reason = text(input.reason, "Reason", 300);
  await saving(async (tx) => {
    await lock(tx, `order:${id}`);
    const received = await tx.goodsReceipt.count({ where: { orderId: id, cancelledAt: null } });
    await step(tx, actor, order, input.version, ["DRAFT", "SUBMITTED", "APPROVED"], received ? "order.closed" : "order.cancelled", { status: received ? "RECEIVED" : "CANCELLED", cancelReason: reason });
  });
}

export async function listOrders(actor: Actor, filter: { branchId: string; status?: string; page?: unknown }) {
  await requireBuying(actor);
  const page = pageOf(filter.page);
  const status = (["DRAFT", "SUBMITTED", "APPROVED", "RECEIVED", "CANCELLED"] as const).find((s) => s === filter.status);
  const rows = await getDb().purchaseOrder.findMany({
    where: { store: { AND: [storeWhere(actor, "read"), { branchId: filter.branchId }] }, status },
    include: { store: { select: { name: true } }, vendor: { select: { name: true } }, purchaseOrderLines: { select: { quantity: true, price: true } } },
    orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE + 1,
  });
  return { page, more: rows.length > PAGE, rows: rows.slice(0, PAGE).map((o) => ({
    ...o, total: sum(o.purchaseOrderLines.map((l) => paise(l.quantity.times(l.price)))), lines: o.purchaseOrderLines.filter((l) => l.quantity.gt(0)).length,
  })) };
}

const receivedOf = async (tx: Tx, orderId: string) => new Map((await tx.goodsReceiptLine.groupBy({
  by: ["itemId"], where: { receipt: { orderId, cancelledAt: null } }, _sum: { quantity: true },
})).map((r) => [r.itemId, D(r._sum.quantity ?? 0)]));

export async function getOrder(actor: Actor, id: string) {
  await requireBuying(actor);
  const order = await orderFor(actor, id, "read");
  const [row, received, people] = await Promise.all([
    getDb().purchaseOrder.findUniqueOrThrow({ where: { id }, include: {
      store: { select: { name: true, branchId: true, branch: { select: { name: true, hospitalId: true, timezone: true } } } }, vendor: true,
      purchaseOrderLines: { where: { quantity: { gt: 0 } }, include: { item: true }, orderBy: { id: "asc" } },
      goodsReceipts: { select: { id: true, number: true, createdAt: true, cancelledAt: true, total: true }, orderBy: { createdAt: "asc" } },
    } }),
    receivedOf(getDb(), id), namesOf([order.createdById, order.approvedById]),
  ]);
  return {
    ...row, by: people.get(order.createdById ?? ""), approvedBy: people.get(order.approvedById ?? ""),
    lines: row.purchaseOrderLines.map((l) => ({ ...l, amount: paise(l.quantity.times(l.price)), received: received.get(l.itemId) ?? D(0) })),
    total: sum(row.purchaseOrderLines.map((l) => paise(l.quantity.times(l.price)))),
  };
}

export async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const known = [...new Set(ids.filter((id): id is string => !!id))];
  return new Map(known.length ? (await getDb().user.findMany({ where: { id: { in: known } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]) : []);
}

// ───── Goods received ─────

export interface ReceiptLineInput {
  itemId: string; batchNumber: string; expiry: string;
  quantity: string | number; free: string | number; price: string | number; discount: string | number; tax: string | number; mrp: string | number;
}
export interface ReceiptInput { storeId: string; vendorId: string; orderId: string; invoiceNumber: string; invoiceDate: string; requestKey: string; lines: ReceiptLineInput[] }

/** What was paid for a line, tax included, and what one unit cost when the free ones are counted in. */
export function lineCost(line: { quantity: Amount; free: Amount; price: Amount; discount: Amount; tax: Amount }) {
  const net = paise(line.quantity.times(line.price).times(D(100).minus(line.discount)).div(100));
  const total = net.plus(paise(net.times(line.tax).div(100)));
  return { total, unitCost: paise(total.div(line.quantity.plus(line.free))) };
}

async function checkedLines(input: ReceiptLineInput[]) {
  if (!input.length) throw new Invalid("Add at least one item.");
  if (input.length > 200) throw new Invalid("Up to 200 lines at a time.");
  const ids = [...new Set(input.map((l) => l.itemId))];
  const items = new Map(ids.every(isId) ? (await getDb().item.findMany({ where: { id: { in: ids } } })).map((i) => [i.id, i]) : []);
  const seen = new Set<string>();
  return input.map((l, i) => {
    const item = items.get(l.itemId);
    if (!item) throw new Invalid(`Line ${i + 1}: choose an item from the list.`);
    const fail = (why: string): never => { throw new Invalid(`${itemText(item)}: ${why}`); };
    const quantity = quantityOf(l.quantity || 0, `${item.name}: quantity`, true), free = quantityOf(l.free || 0, `${item.name}: free quantity`, true);
    if (quantity.plus(free).lte(0)) fail("enter the quantity received.");
    const price = money(l.price || 0, `${item.name}: price`), mrp = money(l.mrp || 0, `${item.name}: MRP`);
    const discount = percent(l.discount || 0, `${item.name}: discount`), tax = percent(l.tax || 0, `${item.name}: tax`);
    const expiry = l.expiry.trim() ? parseExpiry(l.expiry) : null;
    if (l.expiry.trim() && !expiry) fail("write the expiry as month and year, such as 08/2027.");
    if (expiry && expiry < today()) fail("this batch has expired. Send it back instead of receiving it.");
    const { total, unitCost } = lineCost({ quantity, free, price, discount, tax });
    if (item.isSellable && unitCost.gt(mrp)) fail(`one ${item.unit} cost ₹${unitCost}, which is more than its MRP. Check the price and the MRP: both are for one ${item.unit}.`);
    const key = `${item.id}:${l.batchNumber.trim().toUpperCase()}`;
    if (seen.has(key)) fail("the same batch is on two lines. Put it on one.");
    seen.add(key);
    return { item, batchNumber: l.batchNumber, expiry, quantity, free, price, discount, tax, mrp, total, unitCost };
  });
}

/** Saves the delivery and raises the stock in one step. */
export async function receiveGoods(actor: Actor, input: ReceiptInput) {
  const store = await requireStore(actor, input.storeId, "create");
  const vendor = await vendorOf(store.branch.hospitalId, input.vendorId);
  const invoiceNumber = text(input.invoiceNumber, "Invoice number", 40).toUpperCase();
  const invoiceDate = dateOf(input.invoiceDate, "Invoice date");
  if (invoiceDate > today()) throw new Invalid("The invoice date is in the future.");
  const lines = await checkedLines(input.lines);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.goodsReceipt.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    await lock(tx, `invoice:${vendor.id}:${invoiceNumber}`);
    const same = await tx.goodsReceipt.findFirst({ where: { vendorId: vendor.id, invoiceNumber, cancelledAt: null }, select: { number: true } });
    if (same) throw new Invalid(`Invoice ${invoiceNumber} of this vendor was already received as ${same.number}.`);
    if (input.orderId) {
      if (!isId(input.orderId)) throw new Invalid("No such order.");
      await lock(tx, `order:${input.orderId}`);
      const order = await tx.purchaseOrder.findUnique({ where: { id: input.orderId } });
      if (!order || order.storeId !== store.id || order.vendorId !== vendor.id) throw new Invalid("That order is for another store or vendor.");
      if (order.status !== "APPROVED") throw new Invalid(order.status === "RECEIVED" ? "Everything on this order was already received." : "This order is not approved.");
    }
    // Batches first, in one order, so that two deliveries of the same goods never wait for each other in a circle.
    const saved: { line: (typeof lines)[number]; batchId: string }[] = [];
    for (const line of [...lines].sort((a, b) => `${a.item.id}${a.batchNumber}`.localeCompare(`${b.item.id}${b.batchNumber}`))) {
      const batch = await batchFor(tx, actor.userId, { itemId: line.item.id, batchNumber: line.batchNumber, expiry: line.expiry, mrp: line.mrp, unitCost: line.unitCost });
      if (batch.recalledAt) throw new Invalid(`${itemText(line.item)}: batch ${batch.batchNumber} was recalled. Send it back.`);
      saved.push({ line, batchId: batch.id });
    }
    const receipt = await tx.goodsReceipt.create({ data: {
      number: await nextNumber(tx, store.branchId, "GRN"), storeId: store.id, vendorId: vendor.id, orderId: input.orderId || null, invoiceNumber, invoiceDate,
      total: sum(lines.map((l) => l.total)), requestKey: input.requestKey, createdById: actor.userId,
      goodsReceiptLines: { create: lines.map((line) => ({
        itemId: line.item.id, batchId: saved.find((s) => s.line === line)!.batchId, quantity: line.quantity, freeQuantity: line.free, price: line.price,
        discountPercent: line.discount, taxPercent: line.tax, mrp: line.mrp,
      })) },
    }, include: { goodsReceiptLines: true } });
    await moveStock(tx, actor.userId, receipt.goodsReceiptLines.map((l) => ({
      storeId: store.id, batchId: l.batchId, kind: "RECEIPT", quantity: l.quantity.plus(l.freeQuantity), source: { type: "goods_receipt_line", id: l.id },
    })));
    if (input.orderId) await orderStatus(tx, actor, input.orderId);
    await audit(tx, actor, "goods.received", "goods_receipt", receipt.id, { branchId: store.branchId });
    return receipt;
  });
}

/** An order is received when every item on it has come in full. */
async function orderStatus(tx: Tx, actor: Actor, orderId: string) {
  const [lines, received] = [await tx.purchaseOrderLine.findMany({ where: { orderId } }), await receivedOf(tx, orderId)];
  const full = lines.every((l) => (received.get(l.itemId) ?? D(0)).gte(l.quantity));
  await tx.purchaseOrder.updateMany({ where: { id: orderId, status: full ? "APPROVED" : "RECEIVED" }, data: { status: full ? "RECEIVED" : "APPROVED", updatedById: actor.userId, version: { increment: 1 } } });
}

async function receiptFor(actor: Actor, id: string, action: "read" | "update" | "approve") {
  const receipt = isId(id) ? await getDb().goodsReceipt.findUnique({ where: { id }, include: { store: true } }) : null;
  if (!receipt) throw new Invalid("No such receipt.");
  await requireStore(actor, receipt.storeId, action);
  return receipt;
}

/** A wrong receipt is cancelled whole and typed again. Asked for with a reason; someone else approves. */
export async function askReceiptCancel(actor: Actor, id: string, input: { reason: string; version: number }) {
  const receipt = await receiptFor(actor, id, "update");
  const cancelReason = text(input.reason, "Reason", 300);
  await saving(async (tx) => {
    const { count } = await tx.goodsReceipt.updateMany({ where: { id, version: input.version, cancelledAt: null, cancelReason: null }, data: { cancelReason, updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("This receipt was already dealt with. Reload.");
    await audit(tx, actor, "goods.cancel_asked", "goods_receipt", id, { branchId: receipt.store.branchId });
    await announce(tx, "stock", receipt.store.branchId, id);
  });
}

export async function decideReceiptCancel(actor: Actor, id: string, input: { approve: boolean; version: number }) {
  const receipt = await receiptFor(actor, id, "approve");
  if (receipt.updatedById === actor.userId) throw new Invalid("Someone else has to approve your own request.");
  await saving(async (tx) => {
    if (receipt.orderId) await lock(tx, `order:${receipt.orderId}`);
    if (input.approve) {
      await lock(tx, `payables:${receipt.store.branchId}:${receipt.vendorId}`);
      if (await receiptIsPaid(tx, id)) throw new Invalid("A payment for this invoice was made or asked for. Accounts cancels the payment first.");
    }
    const { count } = await tx.goodsReceipt.updateMany({
      where: { id, version: input.version, cancelledAt: null, cancelReason: { not: null } },
      data: { ...(input.approve ? { cancelledAt: new Date() } : { cancelReason: null }), version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This receipt was already dealt with. Reload.");
    if (input.approve) {
      const lines = await tx.goodsReceiptLine.findMany({ where: { receiptId: id } });
      try {
        await moveStock(tx, actor.userId, lines.map((l) => ({
          storeId: receipt.storeId, batchId: l.batchId, kind: "RECEIPT_REVERSAL", quantity: l.quantity.plus(l.freeQuantity), source: { type: "goods_receipt_line", id: l.id }, reason: receipt.cancelReason,
        })));
      } catch (error) {
        if (error instanceof Invalid) throw new Invalid("Some of these goods have already left the store, so the receipt cannot be cancelled. Correct it with a stock count.");
        throw error;
      }
      if (receipt.orderId) await orderStatus(tx, actor, receipt.orderId);
    }
    await audit(tx, actor, input.approve ? "goods.cancelled" : "goods.cancel_refused", "goods_receipt", id, { branchId: receipt.store.branchId });
    await announce(tx, "stock", receipt.store.branchId, id);
  });
}

export async function listReceipts(actor: Actor, filter: { branchId: string; vendorId?: string; page?: unknown }) {
  await requireBuying(actor);
  const page = pageOf(filter.page);
  const rows = await getDb().goodsReceipt.findMany({
    where: { store: { AND: [storeWhere(actor, "read"), { branchId: filter.branchId }] }, vendorId: isId(filter.vendorId) ? filter.vendorId : undefined },
    include: { store: { select: { name: true } }, vendor: { select: { name: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE + 1,
  });
  return { page, more: rows.length > PAGE, rows: rows.slice(0, PAGE) };
}

export async function getReceipt(actor: Actor, id: string) {
  await requireBuying(actor);
  const receipt = await receiptFor(actor, id, "read");
  const [row, people] = await Promise.all([
    getDb().goodsReceipt.findUniqueOrThrow({ where: { id }, include: {
      store: { select: { name: true, branchId: true, branch: { select: { timezone: true } } } }, vendor: { select: { name: true } }, order: { select: { id: true, number: true } },
      goodsReceiptLines: { include: { item: true, batch: true }, orderBy: { id: "asc" } },
    } }),
    namesOf([receipt.createdById]),
  ]);
  return { ...row, by: people.get(receipt.createdById ?? ""), lines: row.goodsReceiptLines.map((l) => ({ ...l, ...lineCost({ quantity: l.quantity, free: l.freeQuantity, price: l.price, discount: l.discountPercent, tax: l.taxPercent }) })) };
}

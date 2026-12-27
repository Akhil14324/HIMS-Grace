/** Stock between stores, back to vendors, counted, and recalled. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { patientWhere } from "@/modules/access/policy";
import { authorize, permits, type Actor } from "@/modules/access/service";
import { D, paise, sum, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { moveStock, type Movement } from "@/modules/stock/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { audit, isId, once, PAGE, pageOf, quantityOf, requireStore, saving, seesCost, storeAt, storeWhere, type StoreRow, type Tx } from "./access";
import { vendorOf } from "./lists";
import { namesOf } from "./purchasing";
import { itemText, today } from "./policy";

export interface BatchLine { batchId: string; quantity: string | number }

/** One entry for each batch, so that a batch typed twice moves once. */
function merged(lines: BatchLine[]): { batchId: string; quantity: Amount }[] {
  if (!lines.length) throw new Invalid("Add at least one item.");
  if (lines.length > 200) throw new Invalid("Up to 200 lines at a time.");
  const total = new Map<string, Amount>();
  for (const l of lines) {
    if (!isId(l.batchId)) throw new Invalid("Choose a batch on every line.");
    total.set(l.batchId, (total.get(l.batchId) ?? D(0)).plus(quantityOf(l.quantity)));
  }
  return [...total].map(([batchId, quantity]) => ({ batchId, quantity }));
}

async function batchesOn(ids: string[], db: Tx = getDb()) {
  const rows = await db.itemBatch.findMany({ where: { id: { in: ids } }, include: { item: true } });
  if (rows.length !== new Set(ids).size) throw new Invalid("Choose a batch on every line.");
  return new Map(rows.map((r) => [r.id, r]));
}

/** Both sides of a transfer in one go. An expired or recalled batch may only go to a store that sells nothing. */
async function transfer(tx: Tx, actor: Actor, from: StoreRow, to: StoreRow, lines: { batchId: string; quantity: Amount }[], source: { type: string; id: string }, reason: string) {
  if (to.kind !== "QUARANTINE") {
    for (const b of (await batchesOn(lines.map((l) => l.batchId), tx)).values()) {
      if (b.recalledAt || (b.expiry && b.expiry < today())) throw new Invalid(`${itemText(b.item)}, batch ${b.batchNumber}, is expired or recalled. It may only go to a store that is not for sale.`);
    }
  }
  const side = (storeId: string, kind: "ISSUE_OUT" | "ISSUE_IN"): Movement[] => lines.map((l) => ({ storeId, batchId: l.batchId, kind, quantity: l.quantity, source, reason }));
  // Out before in, on locks taken together.
  await moveStock(tx, actor.userId, [...side(from.id, "ISSUE_OUT"), ...side(to.id, "ISSUE_IN")]);
}

export interface TransferInput { fromStoreId: string; toStoreId: string; reason: string; requestKey: string; lines: BatchLine[] }

/** Issues without a request, or a department sending items back to the store they came from. */
export async function moveBetween(actor: Actor, input: TransferInput) {
  const mine = await requireStore(actor, input.fromStoreId, permits(actor, "stock", "update") ? "update" : "ask");
  const to = await storeAt(mine.branchId, input.toStoreId);
  if (!to || to.id === mine.id) throw new Invalid("Choose another store of this branch.");
  // Without the right to change stock, items may only go back.
  if (!permits(actor, "stock", "update") && to.kind !== "CENTRAL" && to.kind !== "PHARMACY") throw new Invalid("Send items back to the main store or the pharmacy.");
  const reason = text(input.reason, "Reason", 300), lines = merged(input.lines);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.stockMovement.findFirst({ where: { sourceType: "stock_transfer", sourceId: input.requestKey }, select: { id: true } }));
    if (repeated) return;
    await transfer(tx, actor, mine, to, lines, { type: "stock_transfer", id: input.requestKey }, reason);
    await audit(tx, actor, "stock.moved", "store", mine.id, { branchId: mine.branchId, metadata: { to: to.id, lines: lines.length } });
  });
}

// ───── Department requests ─────

export interface StockRequestInput { fromStoreId: string; toStoreId: string; note: string; requestKey: string; lines: { itemId: string; quantity: string | number }[] }

/** A department asks another store. `fromStoreId` is where the items come from. */
export async function askForStock(actor: Actor, input: StockRequestInput) {
  const to = await requireStore(actor, input.toStoreId, "ask");
  const from = await storeAt(to.branchId, input.fromStoreId);
  if (!from || from.id === to.id || from.kind === "QUARANTINE") throw new Invalid("Choose the store to ask.");
  if (!input.lines.length || input.lines.length > 100) throw new Invalid("Add from 1 to 100 items.");
  const lines = input.lines.map((l) => ({ itemId: l.itemId, quantity: quantityOf(l.quantity) }));
  const ids = lines.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) throw new Invalid("An item is on the request twice. Put it on one line.");
  if (!ids.every(isId) || (await getDb().item.count({ where: { id: { in: ids }, isActive: true } })) !== ids.length) throw new Invalid("Choose items from the list.");
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.stockRequest.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const request = await tx.stockRequest.create({ data: {
      number: await nextNumber(tx, to.branchId, "SRQ"), fromStoreId: from.id, toStoreId: to.id, note: input.note.trim().slice(0, 300) || null,
      requestKey: input.requestKey, createdById: actor.userId, stockRequestLines: { create: lines },
    } });
    await audit(tx, actor, "stock_request.created", "stock_request", request.id, { branchId: to.branchId });
    await announce(tx, "stock", to.branchId, request.id);
    return request;
  });
}

const requestInclude = { fromStore: { include: { branch: true } }, toStore: { include: { branch: true } } } satisfies Prisma.StockRequestInclude;

export async function issueRequest(actor: Actor, id: string, input: { requestKey: string; version: number; lines: (BatchLine & { lineId: string })[] }) {
  const request = isId(id) ? await getDb().stockRequest.findUnique({ where: { id }, include: requestInclude }) : null;
  if (!request) throw new Invalid("No such request.");
  const from = await requireStore(actor, request.fromStoreId, "update");
  const lines = input.lines.filter((l) => Number(l.quantity) > 0);
  const all = merged(lines);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.stockMovement.findFirst({ where: { sourceType: "stock_transfer", sourceId: input.requestKey }, select: { id: true } }));
    if (repeated) return;
    await lock(tx, `stock-request:${id}`);
    const wanted = await tx.stockRequestLine.findMany({ where: { requestId: id } });
    const batches = await batchesOn(all.map((l) => l.batchId), tx);
    for (const want of wanted) {
      const given = sum(lines.filter((l) => l.lineId === want.id).map((l) => {
        if (batches.get(l.batchId)!.itemId !== want.itemId) throw new Invalid("That batch is of another item than was asked for.");
        return quantityOf(l.quantity);
      }));
      if (given.eq(0)) continue;
      if (want.issuedQuantity.plus(given).gt(want.quantity)) throw new Invalid(`${itemText(batches.get(lines.find((l) => l.lineId === want.id)!.batchId)!.item)}: only ${want.quantity.minus(want.issuedQuantity)} is still to be given.`);
      want.issuedQuantity = want.issuedQuantity.plus(given);
      await tx.stockRequestLine.update({ where: { id: want.id }, data: { issuedQuantity: want.issuedQuantity } });
    }
    if (lines.some((l) => !wanted.some((w) => w.id === l.lineId))) throw new Invalid("That line is not on this request.");
    const { count } = await tx.stockRequest.updateMany({
      where: { id, version: input.version, status: { in: ["REQUESTED", "PART_ISSUED"] } },
      data: { status: wanted.every((w) => w.issuedQuantity.gte(w.quantity)) ? "ISSUED" : "PART_ISSUED", updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    await transfer(tx, actor, from, request.toStore, all, { type: "stock_transfer", id: input.requestKey }, `Request ${request.number}`);
    await audit(tx, actor, "stock_request.issued", "stock_request", id, { branchId: from.branchId });
    await announce(tx, "stock", from.branchId, id);
  });
}

/** Withdraws a request, or closes one of which only part will be given. Either side may. */
export async function closeRequest(actor: Actor, id: string, version: number) {
  const request = isId(id) ? await getDb().stockRequest.findUnique({ where: { id } }) : null;
  if (!request) throw new Invalid("No such request.");
  const giving = await getDb().store.findFirst({ where: { AND: [storeWhere(actor, "update"), { id: request.fromStoreId }] }, select: { id: true } });
  const store = await requireStore(actor, giving ? request.fromStoreId : request.toStoreId, giving ? "update" : "ask");
  await saving(async (tx) => {
    const { count } = await tx.stockRequest.updateMany({
      where: { id, version, status: { in: ["REQUESTED", "PART_ISSUED"] } }, data: { status: request.status === "REQUESTED" ? "CANCELLED" : "ISSUED", updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    await audit(tx, actor, "stock_request.closed", "stock_request", id, { branchId: store.branchId });
    await announce(tx, "stock", store.branchId, id);
  });
}

export async function listRequests(actor: Actor, filter: { branchId: string; open?: boolean; page?: unknown }) {
  await authorize(actor, "stock", "read");
  const page = pageOf(filter.page), mine = { AND: [storeWhere(actor, "read"), { branchId: filter.branchId }] };
  const rows = await getDb().stockRequest.findMany({
    where: { OR: [{ fromStore: mine }, { toStore: mine }], ...(filter.open ? { status: { in: ["REQUESTED", "PART_ISSUED"] } } : {}) },
    include: { fromStore: { select: { name: true } }, toStore: { select: { name: true } }, _count: { select: { stockRequestLines: true } } },
    orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE + 1,
  });
  return { page, more: rows.length > PAGE, rows: rows.slice(0, PAGE) };
}

export async function getRequest(actor: Actor, id: string) {
  await authorize(actor, "stock", "read");
  const mine = storeWhere(actor, "read");
  const row = isId(id) ? await getDb().stockRequest.findFirst({
    where: { id, OR: [{ fromStore: mine }, { toStore: mine }] },
    include: { fromStore: true, toStore: { include: { branch: { select: { timezone: true } } } }, stockRequestLines: { include: { item: true }, orderBy: { id: "asc" } } },
  }) : null;
  if (!row) return null;
  const can = async (storeId: string, action: "update" | "ask") => !!(await getDb().store.findFirst({ where: { AND: [storeWhere(actor, action), { id: storeId }] }, select: { id: true } }));
  const [mayIssue, mayAsk, people] = await Promise.all([can(row.fromStoreId, "update"), can(row.toStoreId, "ask"), namesOf([row.createdById])]);
  return { ...row, mayIssue, mayClose: mayIssue || mayAsk, by: people.get(row.createdById ?? "") };
}

// ───── Back to the vendor ─────

export async function returnToVendor(actor: Actor, input: { storeId: string; vendorId: string; reason: string; requestKey: string; lines: BatchLine[] }) {
  const store = await requireStore(actor, input.storeId, "update");
  const vendor = await vendorOf(store.branch.hospitalId, input.vendorId);
  const reason = text(input.reason, "Reason", 300), lines = merged(input.lines), batches = await batchesOn(lines.map((l) => l.batchId));
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.vendorReturn.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const priced = lines.map((l) => ({ ...l, amount: paise(l.quantity.times(batches.get(l.batchId)!.unitCost)) }));
    const row = await tx.vendorReturn.create({ data: {
      number: await nextNumber(tx, store.branchId, "VRT"), storeId: store.id, vendorId: vendor.id, reason, total: sum(priced.map((l) => l.amount)),
      requestKey: input.requestKey, createdById: actor.userId, vendorReturnLines: { create: priced },
    }, include: { vendorReturnLines: true } });
    await moveStock(tx, actor.userId, row.vendorReturnLines.map((l) => ({ storeId: store.id, batchId: l.batchId, kind: "VENDOR_RETURN", quantity: l.quantity, source: { type: "vendor_return_line", id: l.id }, reason })));
    await audit(tx, actor, "stock.returned_to_vendor", "vendor_return", row.id, { branchId: store.branchId });
    return row;
  });
}

export async function listVendorReturns(actor: Actor, branchId: string) {
  await authorize(actor, "stock", permits(actor, "stock", "approve") ? "approve" : "create");
  return getDb().vendorReturn.findMany({
    where: { store: { AND: [storeWhere(actor, "read"), { branchId }] } },
    include: { store: { select: { name: true } }, vendor: { select: { name: true } }, vendorReturnLines: { include: { batch: { include: { item: true } } } } },
    orderBy: { createdAt: "desc" }, take: PAGE,
  });
}

// ───── Counts ─────

/** One count at a time in a store. A second press opens the same one. */
export async function startCount(actor: Actor, storeId: string) {
  const store = await requireStore(actor, storeId, "create");
  return saving(async (tx) => {
    await lock(tx, `count:${storeId}`);
    const open = await tx.stockCount.findFirst({ where: { storeId, status: { in: ["DRAFT", "SUBMITTED"] } } });
    if (open) return open;
    const count = await tx.stockCount.create({ data: { number: await nextNumber(tx, store.branchId, "CNT"), storeId, createdById: actor.userId, updatedById: actor.userId } });
    await audit(tx, actor, "count.started", "stock_count", count.id, { branchId: store.branchId });
    return count;
  });
}

async function countFor(actor: Actor, id: string, action: "read" | "update" | "approve") {
  const count = isId(id) ? await getDb().stockCount.findUnique({ where: { id }, include: { store: true } }) : null;
  if (!count) throw new Invalid("No such count.");
  await requireStore(actor, count.storeId, action);
  return count;
}

/** Saves what was counted. The quantity expected is what the store holds at that moment. */
export async function saveCount(actor: Actor, id: string, input: { version: number; lines: { batchId: string; counted: string | number; reason: string }[]; submit?: boolean; note?: string }) {
  const count = await countFor(actor, id, "update");
  const lines = input.lines.filter((l) => String(l.counted).trim() !== "").map((l) => ({ batchId: l.batchId, counted: quantityOf(l.counted, "Counted quantity", true), reason: l.reason.trim().slice(0, 200) || null }));
  if (!lines.every((l) => isId(l.batchId))) throw new Invalid("Choose a batch on every line.");
  await saving(async (tx) => {
    const { count: changed } = await tx.stockCount.updateMany({
      where: { id, version: input.version, status: "DRAFT" },
      data: { ...(input.submit ? { status: "SUBMITTED", note: input.note?.trim().slice(0, 300) || null } : {}), updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!changed) throw new Invalid("Someone else changed this count. Reload.");
    const balances = new Map((await tx.stockBalance.findMany({ where: { storeId: count.storeId, batchId: { in: lines.map((l) => l.batchId) } } })).map((b) => [b.batchId, b.quantity]));
    const items = lines.length ? await batchesOn(lines.map((l) => l.batchId), tx) : new Map();
    for (const l of lines) {
      const expected = balances.get(l.batchId);
      if (!expected) throw new Invalid("That batch was never in this store.");
      if (!expected.eq(l.counted) && !l.reason) throw new Invalid(`${itemText(items.get(l.batchId)!.item)}, batch ${items.get(l.batchId)!.batchNumber}: say why it differs from ${expected}.`);
      await tx.stockCountLine.upsert({ where: { countId_batchId: { countId: id, batchId: l.batchId } }, update: { expected, counted: l.counted, reason: l.reason }, create: { countId: id, batchId: l.batchId, expected, counted: l.counted, reason: l.reason } });
    }
    if (input.submit && !(await tx.stockCountLine.count({ where: { countId: id } }))) throw new Invalid("Count at least one batch first.");
    await audit(tx, actor, input.submit ? "count.submitted" : "count.saved", "stock_count", id, { branchId: count.store.branchId });
    await announce(tx, "stock", count.store.branchId, id);
  });
}

/** Approval moves the difference, so sales made since the count stay counted. */
export async function decideCount(actor: Actor, id: string, input: { approve: boolean; note?: string; version: number }) {
  const count = await countFor(actor, id, "approve");
  if (count.createdById === actor.userId || count.updatedById === actor.userId) throw new Invalid("Someone else has to approve your own count.");
  const note = input.note?.trim().slice(0, 300) || null;
  if (!input.approve && !note) throw new Invalid("Say why it is refused.");
  await saving(async (tx) => {
    const { count: changed } = await tx.stockCount.updateMany({
      where: { id, version: input.version, status: "SUBMITTED" },
      data: { status: input.approve ? "APPROVED" : "REJECTED", ...(input.approve ? { approvedById: actor.userId, approvedAt: new Date() } : {}), ...(note ? { note } : {}), version: { increment: 1 } },
    });
    if (!changed) throw new Invalid("This count was already dealt with. Reload.");
    if (input.approve) {
      const lines = (await tx.stockCountLine.findMany({ where: { countId: id } })).filter((l) => !l.counted.eq(l.expected));
      await moveStock(tx, actor.userId, lines.map((l) => ({
        storeId: count.storeId, batchId: l.batchId, kind: l.counted.gt(l.expected) ? "COUNT_GAIN" : "COUNT_LOSS", quantity: l.counted.minus(l.expected).abs(),
        source: { type: "stock_count_line", id: l.id }, reason: l.reason,
      })));
    }
    await audit(tx, actor, input.approve ? "count.approved" : "count.refused", "stock_count", id, { branchId: count.store.branchId });
    await announce(tx, "stock", count.store.branchId, id);
  });
}

export async function listCounts(actor: Actor, branchId: string) {
  await authorize(actor, "stock", permits(actor, "stock", "approve") ? "approve" : "create");
  const rows = await getDb().stockCount.findMany({
    where: { store: { AND: [storeWhere(actor, "read"), { branchId }] } }, include: { store: { select: { name: true } }, _count: { select: { stockCountLines: true } } }, orderBy: { createdAt: "desc" }, take: PAGE,
  });
  return rows;
}

/** While counting: what the store holds, a page at a time. Afterwards: what was counted. */
export async function getCount(actor: Actor, id: string, options: { page?: unknown; categoryId?: string } = {}) {
  await authorize(actor, "stock", permits(actor, "stock", "approve") ? "approve" : "create");
  const count = await countFor(actor, id, "read");
  const page = pageOf(options.page), size = 50, open = count.status === "DRAFT";
  const batch = { include: { item: true } } as const;
  const [counted, balances, total, people, store] = await Promise.all([
    getDb().stockCountLine.findMany({ where: { countId: id }, include: { batch }, orderBy: [{ batch: { item: { name: "asc" } } }] }),
    open ? getDb().stockBalance.findMany({
      where: { storeId: count.storeId, quantity: { gt: 0 }, batch: { item: { categoryId: isId(options.categoryId) ? options.categoryId : undefined } } },
      include: { batch }, orderBy: [{ batch: { item: { name: "asc" } } }, { batch: { expiry: "asc" } }], skip: (page - 1) * size, take: size + 1,
    }) : [],
    getDb().stockBalance.count({ where: { storeId: count.storeId, quantity: { gt: 0 } } }),
    namesOf([count.createdById, count.approvedById]),
    getDb().store.findUniqueOrThrow({ where: { id: count.storeId }, select: { name: true, branch: { select: { timezone: true } } } }),
  ]);
  return {
    ...count, storeName: store.name, zone: store.branch.timezone, by: people.get(count.createdById ?? ""), approvedBy: people.get(count.approvedById ?? ""),
    page, more: balances.length > size, balances: balances.slice(0, size), counted, total,
    difference: sum(counted.map((l) => l.counted.minus(l.expected).times(l.batch.unitCost))),
  };
}

// ───── Recalls ─────

export async function recallBatch(actor: Actor, batchId: string, reason: string) {
  await authorize(actor, "stock", "update");
  const why = text(reason, "Reason", 300);
  if (!isId(batchId)) throw new Invalid("No such batch.");
  await saving(async (tx) => {
    const { count } = await tx.itemBatch.updateMany({ where: { id: batchId, recalledAt: null }, data: { recalledAt: new Date(), recallReason: why } });
    if (!count) throw new Invalid("This batch is already recalled.");
    await audit(tx, actor, "batch.recalled", "item_batch", batchId);
    for (const { store } of await tx.stockBalance.findMany({ where: { batchId, quantity: { gt: 0 } }, select: { store: { select: { branchId: true, id: true } } } })) await announce(tx, "stock", store.branchId, store.id);
  });
}

/** For a batch recalled by mistake; needs a person who approves stock. */
export async function endRecall(actor: Actor, batchId: string) {
  await authorize(actor, "stock", "approve");
  if (!isId(batchId)) throw new Invalid("No such batch.");
  await saving(async (tx) => {
    const { count } = await tx.itemBatch.updateMany({ where: { id: batchId, recalledAt: { not: null } }, data: { recalledAt: null, recallReason: null } });
    if (!count) throw new Invalid("This batch is not recalled.");
    await audit(tx, actor, "batch.recall_ended", "item_batch", batchId);
  });
}

export async function listRecalls(actor: Actor) {
  await authorize(actor, "stock", "read");
  return getDb().itemBatch.findMany({ where: { recalledAt: { not: null } }, include: { item: true, stockBalances: { where: { store: storeWhere(actor, "read"), quantity: { gt: 0 } }, select: { quantity: true } } }, orderBy: { recalledAt: "desc" }, take: PAGE });
}

/** A batch, where it is, and who received it for roles that may open those patients. */
export async function getBatch(actor: Actor, id: string, withPeople: boolean) {
  await authorize(actor, "stock", "read");
  const batch = isId(id) ? await getDb().itemBatch.findUnique({ where: { id }, include: { item: true } }) : null;
  if (!batch) return null;
  const mine = storeWhere(actor, "read"), given = { batchId: id, sale: { store: { branch: { stores: { some: mine } } } } };
  const [balances, sales] = await Promise.all([
    getDb().stockBalance.findMany({ where: { batchId: id, quantity: { gt: 0 }, store: mine }, include: { store: { select: { name: true, branch: { select: { name: true } } } } } }),
    getDb().pharmacySaleLine.count({ where: given }),
  ]);
  let people: { saleId: string; number: string; at: Date; name: string; contact: string | null; patientId: string | null; quantity: Amount }[] | null = null;
  if (withPeople && permits(actor, "patient", "read")) {
    const access = await authorize(actor, "patient", "read");
    const rows = await getDb().pharmacySaleLine.findMany({
      where: { AND: [given, { sale: { OR: [{ patientId: null }, { patient: patientWhere(access) }] } }] },
      include: { saleReturnLines: { select: { quantity: true } }, sale: { include: { patient: { select: { id: true, givenName: true, familyName: true, uhid: true, mobile: true } }, account: { select: { customerName: true, customerMobile: true } } } } },
      orderBy: { sale: { createdAt: "desc" } }, take: 200,
    });
    people = rows.map(({ sale, ...l }) => ({
      saleId: sale.id, number: sale.number, at: sale.createdAt, patientId: sale.patientId, contact: sale.patient?.mobile ?? sale.account.customerMobile,
      name: sale.patient ? `${[sale.patient.givenName, sale.patient.familyName].filter(Boolean).join(" ")} (${sale.patient.uhid})` : sale.account.customerName ?? "Customer",
      quantity: l.quantity.minus(sum(l.saleReturnLines.map((r) => r.quantity))),
    }));
    await getDb().$transaction((tx) => audit(tx, actor, "batch.recipients_viewed", "item_batch", id, { metadata: { results: rows.length } }));
  }
  return { ...batch, unitCost: seesCost(actor) ? batch.unitCost : null, balances, sales, people };
}

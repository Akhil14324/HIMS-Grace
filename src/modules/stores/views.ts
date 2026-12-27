/** What the stores' screens read: work waiting, stock now, and an item's history. */
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { authorize, permits, type Actor } from "@/modules/access/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

import { isId, PAGE, pageOf, requireStore, seesCost, storesFor, storeWhere } from "./access";
import { namesOf } from "./purchasing";
import { today } from "./policy";

export interface BatchChoice { batchId: string; batchNumber: string; expiry: string | null; mrp: number; quantity: number; usable: boolean }

/** Batches of several items in one store, the soonest to expire first. `all` includes those that may not be given out. */
export async function batchesFor(actor: Actor, storeId: string, itemIds: string[], all = false): Promise<Map<string, BatchChoice[]>> {
  await requireStore(actor, storeId, "read");
  const now = today(), found = new Map<string, BatchChoice[]>();
  if (!itemIds.length) return found;
  const rows = await getDb().stockBalance.findMany({
    where: { storeId, quantity: { gt: 0 }, batch: { itemId: { in: itemIds.filter(isId) } } }, include: { batch: true },
    orderBy: [{ batch: { expiry: { sort: "asc", nulls: "last" } } }, { batch: { createdAt: "asc" } }],
  });
  for (const r of rows) {
    const usable = !r.batch.recalledAt && (!r.batch.expiry || r.batch.expiry >= now);
    if (!usable && !all) continue;
    found.set(r.batch.itemId, [...(found.get(r.batch.itemId) ?? []), {
      batchId: r.batchId, batchNumber: r.batch.batchNumber, expiry: r.batch.expiry?.toISOString() ?? null, mrp: Number(r.batch.mrp), quantity: Number(r.quantity), usable,
    }]);
  }
  return found;
}

interface Low { id: string; name: string; unit: string; minimum: Prisma.Decimal; held: Prisma.Decimal; total: bigint }

/** Everything in the branch that waits for a person, within the stores open to them. */
export async function needsAction(actor: Actor, branchId: string) {
  const stores = await storesFor(actor, "read", branchId);
  const ids = stores.map((s) => s.id), db = getDb();
  const mine = { AND: [storeWhere(actor, "read"), { branchId }] }, buys = seesCost(actor);
  const near = new Date(today().getTime() + (await settingOf("stock.nearExpiryDays", { branchId })) * 86_400_000);
  const expiring: Prisma.StockBalanceWhereInput = { storeId: { in: ids }, store: { kind: { not: "QUARANTINE" } }, quantity: { gt: 0 }, batch: { OR: [{ expiry: { lte: near } }, { recalledAt: { not: null } }] } };
  // Below minimum is about the whole branch, so only for those who buy; and only items the branch has ever held.
  const [low, soon, soonTotal, orders, cancellations, requests, counts] = await Promise.all([
    buys ? db.$queryRaw<Low[]>`
      SELECT i."id", i."name", i."unit", i."minimumQuantity" AS minimum, h.held AS held, count(*) OVER () AS total
      FROM item i JOIN (
        SELECT b."itemId", coalesce(sum(s."quantity") FILTER (WHERE b."recalledAt" IS NULL AND (b."expiry" IS NULL OR b."expiry" >= ${today()}::date)), 0) AS held FROM stock_balance s JOIN item_batch b ON b."id" = s."batchId" JOIN store t ON t."id" = s."storeId"
        WHERE t."branchId" = ${branchId}::uuid AND t."kind" <> 'QUARANTINE' GROUP BY b."itemId"
      ) h ON h."itemId" = i."id"
      WHERE i."isActive" AND i."minimumQuantity" > 0 AND h.held < i."minimumQuantity"
      ORDER BY h.held / i."minimumQuantity", i."name" LIMIT 20` : [],
    db.stockBalance.findMany({ where: expiring, include: { store: { select: { name: true } }, batch: { include: { item: true } } }, orderBy: { batch: { expiry: "asc" } }, take: 20 }),
    db.stockBalance.count({ where: expiring }),
    buys ? db.purchaseOrder.findMany({ where: { store: mine, status: "SUBMITTED" }, include: { vendor: { select: { name: true } }, store: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 20 }) : [],
    buys ? db.goodsReceipt.findMany({ where: { store: mine, cancelledAt: null, cancelReason: { not: null } }, include: { vendor: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 20 }) : [],
    db.stockRequest.findMany({ where: { OR: [{ fromStore: mine }, { toStore: mine }], status: { in: ["REQUESTED", "PART_ISSUED"] } }, include: { fromStore: { select: { name: true } }, toStore: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 20 }),
    buys ? db.stockCount.findMany({ where: { store: mine, status: { in: ["DRAFT", "SUBMITTED"] } }, include: { store: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 20 }) : [],
  ]);
  return { stores, buys, low, lowTotal: Number(low[0]?.total ?? 0), soon, soonTotal, orders, cancellations, requests, counts, approves: permits(actor, "stock", "approve") };
}

interface StockRow { id: string; name: string; strength: string | null; unit: string; minimumQuantity: Prisma.Decimal; held: Prisma.Decimal; unusable: Prisma.Decimal; value: Prisma.Decimal; soonest: Date | null; batches: bigint; total: bigint }

/** What one store holds, an item to a line. */
export async function stockNow(actor: Actor, storeId: string, filter: { categoryId?: string; page?: unknown } = {}) {
  const store = await requireStore(actor, storeId, "read");
  const page = pageOf(filter.page), category = isId(filter.categoryId) ? filter.categoryId : null;
  const [rows, [totals]] = await Promise.all([
    getDb().$queryRaw<StockRow[]>`
      SELECT i."id", i."name", i."strength", i."unit", i."minimumQuantity", sum(s."quantity") AS held, count(*) AS batches,
        coalesce(sum(s."quantity") FILTER (WHERE b."recalledAt" IS NOT NULL OR b."expiry" < ${today()}::date), 0) AS unusable,
        sum(round(s."quantity" * b."unitCost", 2)) AS value, min(b."expiry") AS soonest, count(*) OVER () AS total
      FROM stock_balance s JOIN item_batch b ON b."id" = s."batchId" JOIN item i ON i."id" = b."itemId"
      WHERE s."storeId" = ${store.id}::uuid AND s."quantity" > 0 AND (${category}::uuid IS NULL OR i."categoryId" = ${category}::uuid)
      GROUP BY i."id" ORDER BY i."name", i."id" LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
    getDb().$queryRaw<{ value: Prisma.Decimal | null }[]>`
      SELECT sum(round(s."quantity" * b."unitCost", 2)) AS value FROM stock_balance s JOIN item_batch b ON b."id" = s."batchId" WHERE s."storeId" = ${store.id}::uuid AND s."quantity" > 0`,
  ]);
  const cost = seesCost(actor), total = Number(rows[0]?.total ?? 0);
  return { store, page, pages: Math.max(1, Math.ceil(total / PAGE)), total, value: cost ? totals.value ?? new Prisma.Decimal(0) : null, rows: rows.map((r) => ({ ...r, batches: Number(r.batches), value: cost ? r.value : null })) };
}

/** Where an item is, batch by batch, in the stores open to this person. */
export async function itemStock(actor: Actor, itemId: string) {
  await authorize(actor, "stock", "read");
  const rows = await getDb().stockBalance.findMany({
    where: { batch: { itemId }, quantity: { gt: 0 }, store: storeWhere(actor, "read") },
    include: { batch: true, store: { select: { name: true, kind: true, branch: { select: { name: true } } } } }, orderBy: [{ store: { name: "asc" } }, { batch: { expiry: "asc" } }], take: 200,
  });
  const cost = seesCost(actor);
  return rows.map((r) => ({ ...r, value: cost ? r.quantity.times(r.batch.unitCost).toDecimalPlaces(2) : null }));
}

export async function itemHistory(actor: Actor, itemId: string, requested: unknown) {
  await authorize(actor, "stock", "read");
  const page = pageOf(requested);
  const rows = await getDb().stockMovement.findMany({
    where: { batch: { itemId }, store: storeWhere(actor, "read") },
    include: { batch: { select: { batchNumber: true } }, store: { select: { name: true, branch: { select: { timezone: true } } } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE, take: PAGE + 1,
  });
  const people = await namesOf(rows.map((r) => r.createdById));
  return { page, more: rows.length > PAGE, rows: rows.slice(0, PAGE).map((r) => ({ ...r, by: people.get(r.createdById ?? "") ?? "—" })) };
}

export async function itemPurchases(actor: Actor, itemId: string) {
  await authorize(actor, "stock", permits(actor, "stock", "approve") ? "approve" : "create");
  return getDb().goodsReceiptLine.findMany({
    where: { itemId, receipt: { cancelledAt: null, store: storeWhere(actor, "read") } },
    include: { batch: { select: { batchNumber: true, unitCost: true } }, receipt: { select: { id: true, number: true, invoiceDate: true, vendor: { select: { name: true } } } } }, orderBy: { receipt: { createdAt: "desc" } }, take: 20,
  });
}

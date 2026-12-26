/**
 * Batches and movements. Every change of stock is one permanent movement; the database keeps the
 * balance from them, and refuses to go below zero or to sell an expired or recalled batch. These
 * functions check no permission: the module doing the work has checked its own.
 */
import "server-only";

import type { MovementKind, Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { announce } from "@/modules/events/service";
import { getDb } from "@/server/db/client";
import { lock, refusedBy } from "@/server/db/lock";

type Tx = Prisma.TransactionClient;

export interface Movement {
  storeId: string;
  batchId: string;
  kind: MovementKind;
  /** Always positive: the kind says whether it goes in or out. */
  quantity: Prisma.Decimal | number;
  source: { type: string; id: string };
  reason?: string | null;
}

const OUT: MovementKind[] = ["RECEIPT_REVERSAL", "ISSUE_OUT", "SALE", "CONSUMPTION", "VENDOR_RETURN", "COUNT_LOSS"];

/** Locks the batches in one order, so two people at two counters wait for each other and never deadlock. */
export async function moveStock(tx: Tx, actorId: string, movements: Movement[]): Promise<void> {
  const keys = [...new Set(movements.map((m) => `stock:${m.storeId}:${m.batchId}`))].sort();
  for (const key of keys) await lock(tx, key);
  const stores = new Set<string>();
  for (const m of movements) {
    const quantity = Number(m.quantity);
    if (!(quantity > 0)) throw new Invalid("Quantity must be more than nothing.");
    try {
      await tx.stockMovement.create({ data: {
        storeId: m.storeId, batchId: m.batchId, kind: m.kind, quantity: OUT.includes(m.kind) ? -quantity : quantity,
        sourceType: m.source.type, sourceId: m.source.id, reason: m.reason, createdById: actorId,
      } });
    } catch (error) {
      if (refusedBy(error, "expired or recalled")) throw new Invalid("That batch is expired or recalled. Choose another.");
      if (refusedBy(error, "stock_balance_not_negative")) throw new Invalid("There is not enough of that batch in the store.");
      throw error;
    }
    stores.add(m.storeId);
  }
  for (const store of await tx.store.findMany({ where: { id: { in: [...stores] } }, select: { id: true, branchId: true } })) {
    await announce(tx, "stock", store.branchId, store.id);
  }
}

/** Batches of an item that can be given out, the soonest to expire first. */
export async function usableBatches(storeId: string, itemId: string, db: Tx = getDb()) {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const rows = await db.stockBalance.findMany({
    where: { storeId, quantity: { gt: 0 }, batch: { itemId, recalledAt: null, OR: [{ expiry: null }, { expiry: { gte: today } }] } },
    include: { batch: true }, orderBy: [{ batch: { expiry: { sort: "asc", nulls: "last" } } }, { batch: { createdAt: "asc" } }],
  });
  return rows.map((r) => ({ batchId: r.batchId, batchNumber: r.batch.batchNumber, expiry: r.batch.expiry, mrp: r.batch.mrp, unitCost: r.batch.unitCost, quantity: r.quantity }));
}

/** Splits a quantity over batches, soonest expiry first; refuses when the store does not hold enough. */
export async function pickBatches(tx: Tx, storeId: string, itemId: string, quantity: Prisma.Decimal) {
  let left = quantity;
  const picked: { batchId: string; quantity: Prisma.Decimal; mrp: Prisma.Decimal }[] = [];
  for (const batch of await usableBatches(storeId, itemId, tx)) {
    if (left.lte(0)) break;
    const take = batch.quantity.lt(left) ? batch.quantity : left;
    picked.push({ batchId: batch.batchId, quantity: take, mrp: batch.mrp });
    left = left.minus(take);
  }
  if (left.gt(0)) throw new Invalid("There is not enough usable stock in the store.");
  return picked;
}

/** The batch with this number, made when it is new. The same number must have the same expiry. */
export async function batchFor(
  tx: Tx, actorId: string, input: { itemId: string; batchNumber: string; expiry: Date | null; mrp: Prisma.Decimal | number; unitCost: Prisma.Decimal | number },
) {
  const batchNumber = input.batchNumber.trim().toUpperCase().slice(0, 40);
  if (!batchNumber) throw new Invalid("Enter the batch number.");
  const item = await tx.item.findUnique({ where: { id: input.itemId }, select: { hasExpiry: true, name: true } });
  if (!item) throw new Invalid("No such item.");
  if (item.hasExpiry && !input.expiry) throw new Invalid(`${item.name} needs an expiry date.`);
  await lock(tx, `batch:${input.itemId}:${batchNumber}`);
  const existing = await tx.itemBatch.findUnique({ where: { itemId_batchNumber: { itemId: input.itemId, batchNumber } } });
  if (existing) {
    if (existing.expiry?.getTime() !== input.expiry?.getTime()) throw new Invalid(`Batch ${batchNumber} of ${item.name} is already recorded with another expiry date.`);
    if (!existing.mrp.eq(input.mrp)) throw new Invalid(`Batch ${batchNumber} of ${item.name} is already recorded with MRP ₹${existing.mrp}.`);
    return existing;
  }
  return tx.itemBatch.create({ data: { ...input, batchNumber, createdById: actorId } });
}

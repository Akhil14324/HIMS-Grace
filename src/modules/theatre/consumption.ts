/**
 * Items used on a patient outside the pharmacy counter: taken from a store, soonest expiry first,
 * and charged at the batch's MRP. The one place theatre does this, so that the pharmacy's own
 * `consumeItems` can replace it. The caller has checked the permission.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { postCharge } from "@/modules/billing/accounts";
import { D } from "@/modules/billing/money";
import { moveStock, pickBatches } from "@/modules/stock/service";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

export interface Consumption {
  storeId: string;
  accountId: string;
  patientId: string;
  departmentId?: string | null;
  doctorId?: string | null;
  /** One per press; the same key uses the items once. */
  requestKey: string;
  items: { itemId: string; quantity: Prisma.Decimal | number | string }[];
}

export async function consumeItems(tx: Prisma.TransactionClient, actor: Actor, input: Consumption) {
  await lock(tx, `consume:${input.requestKey}`);
  const repeated = await tx.pharmacySale.findUnique({ where: { requestKey: input.requestKey }, select: { id: true, number: true } });
  if (repeated) return repeated;
  const store = await tx.store.findFirst({ where: { id: input.storeId, isActive: true }, select: { id: true, branchId: true } });
  if (!store) throw new Invalid("Choose a store.");
  if (!input.items.length) throw new Invalid("Choose at least one item.");
  const items = new Map((await tx.item.findMany({ where: { id: { in: input.items.map((i) => i.itemId) }, isActive: true } })).map((i) => [i.id, i]));
  if (items.size !== input.items.length) throw new Invalid("Choose each item once, from the list.");

  const sale = await tx.pharmacySale.create({ data: {
    number: await nextNumber(tx, store.branchId, "CON"), storeId: store.id, branchId: store.branchId, accountId: input.accountId, patientId: input.patientId,
    isConsumption: true, requestKey: input.requestKey, createdById: actor.userId,
  }, select: { id: true, number: true } });
  const picked: { itemId: string; batchId: string; quantity: Prisma.Decimal; mrp: Prisma.Decimal }[] = [];
  for (const { itemId, quantity } of input.items) {
    const wanted = D(quantity);
    if (wanted.lte(0) || wanted.gt(100_000) || wanted.decimalPlaces() > 3) throw new Invalid("Enter a quantity above 0 for each item.");
    try {
      picked.push(...(await pickBatches(tx, store.id, itemId, wanted)).map((b) => ({ ...b, itemId })));
    } catch (error) {
      if (error instanceof Invalid) throw new Invalid(`${items.get(itemId)!.name}: ${error.message}`);
      throw error;
    }
  }
  await moveStock(tx, actor.userId, picked.map((p) => ({ storeId: store.id, batchId: p.batchId, kind: "CONSUMPTION", quantity: p.quantity, source: { type: "pharmacy_sale", id: sale.id } })));
  for (const p of picked) {
    const item = items.get(p.itemId)!;
    const line = await tx.pharmacySaleLine.create({ data: { saleId: sale.id, itemId: p.itemId, batchId: p.batchId, quantity: p.quantity }, select: { id: true } });
    // An item that is not for sale is counted but not billed.
    if (item.isSellable) await postCharge(tx, actor.userId, {
      accountId: input.accountId, kind: "ITEM", heading: item.isMedicine ? "PHARMACY" : "CONSUMABLE", description: item.name, itemId: item.id, batchId: p.batchId,
      quantity: p.quantity, unitPrice: p.mrp, taxPercent: item.taxPercent, taxIncluded: true, payerDiscountAllowed: item.discountAllowed,
      departmentId: input.departmentId, doctorId: input.doctorId, source: { type: "pharmacy_sale_line", id: line.id },
    });
  }
  return sale;
}

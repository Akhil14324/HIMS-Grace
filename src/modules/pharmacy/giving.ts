/**
 * The one way medicines and consumables leave a store for a person: a sale row, stock down and a
 * charge for each line, in the caller's transaction. Counters, ward requests and theatre use it.
 */
import "server-only";

import { randomUUID } from "node:crypto";

import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { postCharge } from "@/modules/billing/accounts";
import type { Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { settingOf } from "@/modules/settings/service";
import { moveStock } from "@/modules/stock/service";
import { itemText } from "@/modules/stores/policy";
import { isId, quantityOf, type Tx } from "@/modules/stores/service";
import { getDb } from "@/server/db/client";
import { nextNumber } from "@/server/db/number";

import { claimLines } from "./prescriptions";

export interface GiveLine {
  batchId: string;
  quantity: string | number | Amount;
  prescriptionLineId?: string | null;
  /** Needed when it is not the medicine that was asked for. */
  substituteReason?: string | null;
  checkedById?: string | null;
  /** The item a ward asked for, when it was not from a prescription. */
  askedItemId?: string;
}

export interface Give {
  store: { id: string; branchId: string; departmentId: string | null };
  accountId: string;
  /** The patient and any records merged into theirs; none for a customer. */
  patientId: string | null;
  patientIds?: string[];
  prescriptionId?: string | null;
  medicineRequestId?: string | null;
  prescriberName?: string | null;
  prescriberAddress?: string | null;
  isConsumption?: boolean;
  requestKey?: string;
  lines: GiveLine[];
}

/** Other active pharmacists of the branch, for the second check. */
export const otherPharmacists = (branchId: string, userId: string) => getDb().user.findMany({
  where: {
    id: { not: userId }, status: "ACTIVE",
    userRoles: { some: { revokedAt: null, pendingApproval: false, role: { code: "PHARMACIST" }, validFrom: { lte: new Date() }, AND: [{ OR: [{ validTo: null }, { validTo: { gt: new Date() } }] }, { OR: [{ branchId }, { department: { branchId } }] }] } },
  },
  select: { id: true, name: true, employeeId: true }, orderBy: { name: "asc" },
});

/** Takes its locks in one order: prescription, stock, account. A caller opens the account before. */
export async function give(tx: Tx, actor: Actor, input: Give) {
  if (!input.lines.length) throw new Invalid("Add at least one item.");
  if (input.lines.length > 100) throw new Invalid("Up to 100 lines at a time.");
  if (!input.lines.every((l) => isId(l.batchId))) throw new Invalid("Choose a batch on every line.");
  const batches = new Map((await tx.itemBatch.findMany({ where: { id: { in: input.lines.map((l) => l.batchId) } }, include: { item: true } })).map((b) => [b.id, b]));
  const lines = input.lines.map((l) => {
    const batch = batches.get(l.batchId);
    if (!batch) throw new Invalid("Choose a batch on every line.");
    return { ...l, id: randomUUID(), batch, item: batch.item, quantity: quantityOf(l.quantity as string, itemText(batch.item)), substituteReason: l.substituteReason?.trim().slice(0, 200) || null, checkedById: l.checkedById || null };
  });

  const wanted = new Map<string, Amount>();
  for (const l of lines) if (l.prescriptionLineId) wanted.set(l.prescriptionLineId, l.quantity.plus(wanted.get(l.prescriptionLineId) ?? 0));
  const prescribed = await claimLines(tx, wanted, { patientIds: input.patientIds ?? (input.patientId ? [input.patientId] : []), branchId: input.store.branchId });
  for (const l of lines) {
    const asked = l.prescriptionLineId ? prescribed.get(l.prescriptionLineId)!.itemId : l.askedItemId;
    if (asked && asked !== l.item.id && !l.substituteReason) throw new Invalid(`Say why ${itemText(l.item)} is given instead of what was asked for.`);
    if ((!asked || asked === l.item.id) && l.substituteReason) l.substituteReason = null;
  }

  if (!input.isConsumption) {
    const unsold = lines.find((l) => !l.item.isSellable);
    if (unsold) throw new Invalid(`${itemText(unsold.item)} is not for sale.`);
    // Prescription-only medicines need a prescription from here, or the name and address of the outside doctor.
    const scheduled = lines.find((l) => l.item.schedule !== "NONE" && !l.prescriptionLineId && !input.medicineRequestId);
    if (scheduled && !(input.prescriberName && input.prescriberAddress)) throw new Invalid(`${itemText(scheduled.item)} is a prescription medicine. Enter the name and address of the doctor who prescribed it.`);
    const risky = lines.filter((l) => l.item.isHighRisk);
    if (risky.length && await settingOf("pharmacy.highRiskSecondCheck", { branchId: input.store.branchId }, tx)) {
      const checkers = await otherPharmacists(input.store.branchId, actor.userId);
      for (const l of risky) if (!checkers.some((c) => c.id === l.checkedById)) throw new Invalid(`${itemText(l.item)} is a high-risk medicine. Another pharmacist has to check it; choose who did.`);
    }
  }
  for (const l of lines) if (!l.item.isHighRisk) l.checkedById = null;

  await moveStock(tx, actor.userId, lines.map((l) => ({ storeId: input.store.id, batchId: l.batchId, kind: input.isConsumption ? "CONSUMPTION" : "SALE", quantity: l.quantity, source: { type: "pharmacy_sale_line", id: l.id } })));
  const sale = await tx.pharmacySale.create({ data: {
    number: await nextNumber(tx, input.store.branchId, input.isConsumption ? "USE" : "PHS"), storeId: input.store.id, branchId: input.store.branchId, accountId: input.accountId, patientId: input.patientId,
    prescriptionId: input.prescriptionId, medicineRequestId: input.medicineRequestId, prescriberName: input.prescriberName, prescriberAddress: input.prescriberAddress,
    isConsumption: input.isConsumption ?? false, requestKey: input.requestKey, createdById: actor.userId,
    pharmacySaleLines: { create: lines.map((l) => ({ id: l.id, itemId: l.item.id, batchId: l.batchId, prescriptionLineId: l.prescriptionLineId || null, quantity: l.quantity, substituteReason: l.substituteReason, checkedById: l.checkedById })) },
  } });
  const charges = [];
  for (const l of lines) {
    // Things a hospital uses but does not sell are stock, not money.
    if (!l.item.isSellable) continue;
    charges.push(await postCharge(tx, actor.userId, {
      accountId: input.accountId, kind: "ITEM", heading: l.item.isMedicine ? "PHARMACY" : "CONSUMABLE", description: itemText(l.item), itemId: l.item.id, batchId: l.batchId,
      quantity: l.quantity, unitPrice: l.batch.mrp, taxPercent: l.item.taxPercent, taxIncluded: true, payerDiscountAllowed: l.item.discountAllowed, departmentId: input.store.departmentId,
      source: { type: "pharmacy_sale_line", id: l.id },
    }));
  }
  await announce(tx, "pharmacy", input.store.branchId, sale.id);
  return { sale, charges };
}

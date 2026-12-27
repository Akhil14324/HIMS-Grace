/**
 * What nursing and discharge need from the pharmacy, which is built at the same time. Each function works
 * on the existing tables with the name and arguments of the one in pharmacy/service.ts that takes over.
 */
import "server-only";
import { randomUUID } from "node:crypto";

import type { Prisma, Priority } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { postCharge, reverseCharge } from "@/modules/billing/accounts";
import { D, sum, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { moveStock, pickBatches } from "@/modules/stock/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

export type Tx = Prisma.TransactionClient;
export const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
export const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const ids = (row: { patientId: string; branchId: string }) => ({ patientId: row.patientId, branchId: row.branchId });

// ───── Patients ─────

/** To be moved to patients/service.ts: a death, or its undoing, on the patient's own record. */
export async function markDeceased(tx: Tx, actor: Actor, patient: { patientId: string; branchId: string }, at: Date | null) {
  const { count } = await tx.patient.updateMany({
    where: { id: patient.patientId, status: at ? { in: ["ACTIVE", "TEMPORARY"] } : "DECEASED" },
    data: { status: at ? "DECEASED" : "ACTIVE", deceasedAt: at, version: { increment: 1 }, updatedById: actor.userId },
  });
  if (count) await recordAudit({ ...by(actor), action: at ? "patient.deceased" : "patient.deceased_undone", outcome: "SUCCESS", entityType: "patient", entityId: patient.patientId, ...ids(patient) }, tx);
}

// ───── Pharmacy: the functions of the same names and arguments in pharmacy/service.ts ─────

const quantityOf = (value: string, name = "Quantity"): Amount => {
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(value.trim()) || !Number(value)) throw new Invalid(`${name}: enter a number more than nothing.`);
  return D(value.trim());
};
const key = (value: string) => { if (!uuid(value)) throw new Invalid("Reload the page and try again."); return value; };

export async function pharmaciesOf(actor: Actor, branchId: string) {
  await requireAtBranch(actor, "admission", "read", branchId);
  return getDb().store.findMany({ where: { branchId, kind: "PHARMACY", isActive: true }, select: { id: true, name: true }, orderBy: { code: "asc" } });
}

export async function requestMedicines(actor: Actor, input: {
  storeId?: string; visitId: string; departmentId: string; priority?: Priority; requestKey: string; lines: { itemId: string; quantity: string; prescriptionLineId?: string | null }[];
}) {
  const visit = await getDb().visit.findUniqueOrThrow({ where: { id: input.visitId }, select: { id: true, patientId: true, branchId: true, admission: { select: { id: true, status: true } } } });
  await requireAtBranch(actor, "admission", "update", visit.branchId, visit.patientId);
  if (visit.admission?.status !== "ADMITTED") throw new Invalid("This stay has ended.");
  if (!input.lines.length) throw new Invalid("Add at least one medicine.");
  const lines = input.lines.map((l) => ({ itemId: l.itemId, quantity: quantityOf(l.quantity), prescriptionLineId: l.prescriptionLineId || null }));
  return getDb().$transaction(async (tx) => {
    await lock(tx, `request:${key(input.requestKey)}`);
    const repeated = await tx.medicineRequest.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
    const store = await tx.store.findFirst({ where: { id: input.storeId || undefined, branchId: visit.branchId, kind: "PHARMACY", isActive: true }, orderBy: { code: "asc" } });
    if (!store) throw new Invalid("Choose a pharmacy of this branch.");
    const made = await tx.medicineRequest.create({ data: {
      number: await nextNumber(tx, visit.branchId, "MRQ"), storeId: store.id, patientId: visit.patientId, visitId: visit.id, admissionId: visit.admission!.id, departmentId: input.departmentId,
      priority: input.priority ?? "ROUTINE", requestKey: input.requestKey, createdById: actor.userId, medicineRequestLines: { create: lines },
    } });
    await recordAudit({ ...by(actor), action: "medicine_request.created", outcome: "SUCCESS", entityType: "medicine_request", entityId: made.id, ...ids(visit) }, tx);
    await announce(tx, "pharmacy", visit.branchId, made.id);
    return made;
  });
}

async function wardRequest(actor: Actor, id: string) {
  const request = uuid(id) ? await getDb().medicineRequest.findUnique({ where: { id }, select: { id: true, status: true, patientId: true, store: { select: { branchId: true } } } }) : null;
  if (!request) throw new Invalid("No such request.");
  await requireAtBranch(actor, "admission", "update", request.store.branchId, request.patientId);
  return { ...request, branchId: request.store.branchId };
}

export async function receiveMedicines(actor: Actor, id: string, input: { version: number; lines: { lineId: string; quantity: string }[] }) {
  const request = await wardRequest(actor, id);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.medicineRequest.updateMany({ where: { id, version: input.version, status: { in: ["PART_ISSUED", "ISSUED"] } }, data: { updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    const lines = await tx.medicineRequestLine.findMany({ where: { requestId: id } });
    for (const typed of input.lines.filter((l) => Number(l.quantity) !== 0)) {
      const line = lines.find((l) => l.id === typed.lineId);
      if (!line) throw new Invalid("That line is not on this request.");
      line.receivedQuantity = line.receivedQuantity.plus(quantityOf(typed.quantity));
      if (line.receivedQuantity.gt(line.issuedQuantity)) throw new Invalid("That is more than the pharmacy sent.");
      await tx.medicineRequestLine.update({ where: { id: line.id }, data: { receivedQuantity: line.receivedQuantity } });
    }
    if (request.status === "ISSUED" && lines.every((l) => l.receivedQuantity.gte(l.issuedQuantity))) await tx.medicineRequest.update({ where: { id }, data: { status: "RECEIVED" } });
    await recordAudit({ ...by(actor), action: "medicine_request.received", outcome: "SUCCESS", entityType: "medicine_request", entityId: id, ...ids(request) }, tx);
    await announce(tx, "pharmacy", request.branchId, id);
  });
}

export async function closeMedicineRequest(actor: Actor, id: string, input: { reason: string; version: number }) {
  const request = await wardRequest(actor, id);
  const cancelReason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const lines = await tx.medicineRequestLine.findMany({ where: { requestId: id } });
    const { count } = await tx.medicineRequest.updateMany({
      where: { id, version: input.version, status: { in: ["REQUESTED", "PART_ISSUED"] } },
      data: {
        status: !lines.some((l) => l.issuedQuantity.gt(0)) ? "CANCELLED" : lines.every((l) => l.receivedQuantity.gte(l.issuedQuantity)) ? "RECEIVED" : "ISSUED",
        cancelReason, version: { increment: 1 }, updatedById: actor.userId,
      },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    await recordAudit({ ...by(actor), action: "medicine_request.closed", outcome: "SUCCESS", entityType: "medicine_request", entityId: id, ...ids(request) }, tx);
    await announce(tx, "pharmacy", request.branchId, id);
  });
}

/** Unused medicines of one issue go back, to wait for the pharmacy's check, and the running bill goes down. */
export async function returnFromWard(actor: Actor, saleId: string, input: { reason: string; requestKey: string; lines: { saleLineId: string; quantity: string }[] }) {
  const sale = uuid(saleId) ? await getDb().pharmacySale.findUnique({ where: { id: saleId }, include: { pharmacySaleLines: { include: { item: true } } } }) : null;
  if (!sale?.patientId || !sale.medicineRequestId) throw new Invalid("No such issue to a ward.");
  await requireAtBranch(actor, "admission", "update", sale.branchId, sale.patientId);
  const reason = text(input.reason, "Reason", 300);
  const typed = input.lines.filter((l) => Number(l.quantity) !== 0);
  if (!typed.length) throw new Invalid("Enter how much goes back.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `sale-return:${saleId}`);
    const repeated = await tx.saleReturn.findUnique({ where: { requestKey: key(input.requestKey) } });
    if (repeated) return repeated;
    const hold = await tx.store.findFirst({ where: { branchId: sale.branchId, kind: "QUARANTINE", isActive: true } });
    if (!hold) throw new Invalid("This branch has no store for returned items. An administrator has to add one.");
    const earlier = await tx.saleReturnLine.findMany({ where: { saleLine: { saleId } } });
    const back = typed.map((t) => {
      const line = sale.pharmacySaleLines.find((l) => l.id === t.saleLineId);
      if (!line) throw new Invalid("That line is not on this issue.");
      const quantity = quantityOf(t.quantity, line.item.name);
      if (quantity.gt(line.quantity.minus(sum(earlier.filter((e) => e.saleLineId === line.id).map((e) => e.quantity))))) throw new Invalid(`${line.item.name}: that is more than the ward has.`);
      if (line.item.keepCold || /inject|infusion|vial|ampoule/i.test(line.item.form ?? "")) throw new Invalid(`${line.item.name}: injections and refrigerated medicines are not taken back.`);
      return { id: randomUUID(), line, quantity };
    });
    await moveStock(tx, actor.userId, back.map((b) => ({ storeId: hold.id, batchId: b.line.batchId, kind: "SALE_RETURN", quantity: b.quantity, source: { type: "sale_return_line", id: b.id }, reason })));
    const made = await tx.saleReturn.create({ data: {
      number: await nextNumber(tx, sale.branchId, "RET"), saleId, reason, requestKey: input.requestKey, createdById: actor.userId,
      saleReturnLines: { create: back.map((b) => ({ id: b.id, saleLineId: b.line.id, quantity: b.quantity, restocked: false })) },
    } });
    for (const b of back) {
      const charge = await tx.charge.findFirst({ where: { sourceType: "pharmacy_sale_line", sourceId: b.line.id, reversesId: null }, select: { id: true } });
      if (charge) await reverseCharge(tx, actor.userId, charge.id, { quantity: b.quantity, reason, source: { type: "sale_return_line", id: b.id } });
    }
    await recordAudit({ ...by(actor), action: "medicines.returned", outcome: "SUCCESS", entityType: "sale_return", entityId: made.id, patientId: sale.patientId, branchId: sale.branchId }, tx);
    await announce(tx, "pharmacy", sale.branchId, made.id);
    return made;
  });
}

/** Consumables used for a patient: stock down and a charge for each, in the caller's transaction. */
export async function consumeItems(tx: Tx, actor: Actor, input: { storeId: string; accountId: string; patientId: string; items: { itemId: string; quantity: string }[]; requestKey: string }) {
  const store = uuid(input.storeId) ? await tx.store.findFirst({ where: { id: input.storeId, isActive: true, kind: { not: "QUARANTINE" } } }) : null;
  if (!store) throw new Invalid("Choose the store it was taken from.");
  await requireAtBranch(actor, "admission", "update", store.branchId, input.patientId);
  await lock(tx, `request:${key(input.requestKey)}`);
  const repeated = await tx.pharmacySale.findUnique({ where: { requestKey: input.requestKey } });
  if (repeated) return repeated;
  const lines = [];
  for (const i of input.items) {
    const item = uuid(i.itemId) ? await tx.item.findUnique({ where: { id: i.itemId } }) : null;
    if (!item) throw new Invalid("Choose items from the list.");
    await lock(tx, `use:${store.id}:${item.id}`);
    for (const b of await pickBatches(tx, store.id, item.id, quantityOf(i.quantity, item.name))) lines.push({ ...b, id: randomUUID(), item });
  }
  await moveStock(tx, actor.userId, lines.map((l) => ({ storeId: store.id, batchId: l.batchId, kind: "CONSUMPTION", quantity: l.quantity, source: { type: "pharmacy_sale_line", id: l.id } })));
  const sale = await tx.pharmacySale.create({ data: {
    number: await nextNumber(tx, store.branchId, "USE"), storeId: store.id, branchId: store.branchId, accountId: input.accountId, patientId: input.patientId, isConsumption: true, requestKey: input.requestKey, createdById: actor.userId,
    pharmacySaleLines: { create: lines.map((l) => ({ id: l.id, itemId: l.item.id, batchId: l.batchId, quantity: l.quantity })) },
  } });
  for (const l of lines) {
    if (!l.item.isSellable) continue;
    await postCharge(tx, actor.userId, {
      accountId: input.accountId, kind: "ITEM", heading: l.item.isMedicine ? "PHARMACY" : "CONSUMABLE", description: [l.item.name, l.item.strength].filter(Boolean).join(" "), itemId: l.item.id, batchId: l.batchId,
      quantity: l.quantity, unitPrice: l.mrp, taxPercent: l.item.taxPercent, taxIncluded: true, payerDiscountAllowed: l.item.discountAllowed, departmentId: store.departmentId, source: { type: "pharmacy_sale_line", id: l.id },
    });
  }
  await recordAudit({ ...by(actor), action: "items.consumed", outcome: "SUCCESS", entityType: "pharmacy_sale", entityId: sale.id, patientId: input.patientId, branchId: store.branchId }, tx);
  return sale;
}

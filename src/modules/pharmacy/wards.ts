/**
 * Between the wards or theatre and the pharmacy. A nurse or doctor caring for the patient asks,
 * receives and sends back; the pharmacy issues and checks what came back. Medicines and consumables
 * go on the patient's running bill.
 */
import "server-only";

import type { Priority } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { AccessDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { openAccount } from "@/modules/billing/accounts";
import { sum } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { moveStock, usableBatches } from "@/modules/stock/service";
import { itemText, today } from "@/modules/stores/policy";
import { isId, namesOf, once, quantityOf, saving, type Tx } from "@/modules/stores/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { requireCounter, requireDispenser } from "./access";
import { give, type GiveLine } from "./giving";
import { neverReturned } from "./policy";
import { audit, holdStore, nameOf, personOf, saleById, takeBack } from "./sales";

/** The pharmacy stores a ward may ask, for a choice on its screen. */
export async function pharmaciesOf(actor: Actor, branchId: string) {
  await requireAtBranch(actor, "admission", "read", branchId);
  return getDb().store.findMany({ where: { branchId, kind: "PHARMACY", isActive: true }, select: { id: true, name: true }, orderBy: { code: "asc" } });
}

export interface MedicineRequestInput {
  /** The pharmacy; the branch's first one when left out. */
  storeId?: string;
  visitId: string;
  /** The ward's department. */
  departmentId: string;
  priority?: Priority;
  requestKey: string;
  lines: { itemId: string; quantity: string | number; prescriptionLineId?: string | null }[];
}

/** A ward asks for a patient's medicines. */
export async function requestMedicines(actor: Actor, input: MedicineRequestInput) {
  const visit = isId(input.visitId) ? await getDb().visit.findUnique({ where: { id: input.visitId }, select: { id: true, patientId: true, branchId: true, status: true, type: true } }) : null;
  if (!visit) throw new Invalid("No such visit.");
  await requireAtBranch(actor, "admission", "update", visit.branchId, visit.patientId);
  const db = getDb();
  const [department, store, admission] = await Promise.all([
    isId(input.departmentId) ? db.department.findFirst({ where: { id: input.departmentId, branchId: visit.branchId }, select: { id: true } }) : null,
    db.store.findFirst({ where: { id: input.storeId || undefined, branchId: visit.branchId, kind: "PHARMACY", isActive: true }, orderBy: { code: "asc" }, select: { id: true } }),
    db.admission.findUnique({ where: { visitId: visit.id }, select: { id: true, status: true } }),
  ]);
  if (visit.status !== "OPEN" || (admission && admission.status !== "ADMITTED")) throw new Invalid("This stay has ended.");
  if (!department) throw new Invalid("Choose the ward's department.");
  if (!store) throw new Invalid("Choose a pharmacy of this branch.");
  if (!input.lines.length || input.lines.length > 60) throw new Invalid("Add from 1 to 60 medicines.");
  const lines = input.lines.map((l) => ({ itemId: l.itemId, quantity: quantityOf(l.quantity), prescriptionLineId: l.prescriptionLineId || null }));
  const ids = [...new Set(lines.map((l) => l.itemId))];
  if (!ids.every(isId) || (await db.item.count({ where: { id: { in: ids }, isActive: true } })) !== ids.length) throw new Invalid("Choose items from the list.");
  const rx = lines.flatMap((l) => (l.prescriptionLineId ? [l.prescriptionLineId] : []));
  const { ids: person } = await personOf(visit.patientId);
  if (rx.length && (!rx.every(isId) || (await db.prescriptionLine.count({ where: { id: { in: rx }, stoppedAt: null, prescription: { patientId: { in: person }, status: "ISSUED" } } })) !== new Set(rx).size)) {
    throw new Invalid("A medicine on this request was stopped or is not prescribed to this patient. Reload.");
  }
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.medicineRequest.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const request = await tx.medicineRequest.create({ data: {
      number: await nextNumber(tx, visit.branchId, "MRQ"), storeId: store.id, patientId: visit.patientId, visitId: visit.id, admissionId: admission?.id ?? null, departmentId: department.id,
      priority: input.priority ?? "ROUTINE", requestKey: input.requestKey, createdById: actor.userId, medicineRequestLines: { create: lines },
    } });
    await audit(tx, actor, "medicine_request.created", "medicine_request", request.id, { branchId: visit.branchId, patientId: visit.patientId });
    await announce(tx, "pharmacy", visit.branchId, request.id);
    return request;
  });
}

const requestRow = (id: string) => (isId(id) ? getDb().medicineRequest.findUnique({ where: { id }, include: { store: true, visit: { select: { id: true, patientId: true, branchId: true } }, admission: { select: { accountId: true, status: true } } } }) : Promise.resolve(null));

export interface IssueLine { lineId: string; batchId: string; quantity: string | number; substituteReason?: string; checkedById?: string }

/** Gives all or part of what a ward asked for, onto the running bill. */
export async function issueMedicines(actor: Actor, id: string, input: { requestKey: string; version: number; lines: IssueLine[] }) {
  const request = await requestRow(id);
  if (!request) throw new Invalid("No such request.");
  const store = await requireCounter(actor, request.storeId, "create", request.patientId);
  const person = await personOf(request.patientId);
  const typed = input.lines.filter((l) => Number(l.quantity) !== 0);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.pharmacySale.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    await lock(tx, `medicine-request:${id}`);
    const wanted = await tx.medicineRequestLine.findMany({ where: { requestId: id }, include: { item: true } });
    if (typed.some((l) => !wanted.some((w) => w.id === l.lineId))) throw new Invalid("That line is not on this request.");
    for (const want of wanted) {
      const now = sum(typed.filter((l) => l.lineId === want.id).map((l) => quantityOf(l.quantity, itemText(want.item))));
      if (now.eq(0)) continue;
      const left = want.quantity.minus(want.issuedQuantity);
      if (now.gt(left)) throw new Invalid(`${itemText(want.item)}: only ${left} is still to be given.`);
      want.issuedQuantity = want.issuedQuantity.plus(now);
      await tx.medicineRequestLine.update({ where: { id: want.id }, data: { issuedQuantity: want.issuedQuantity } });
    }
    const { count } = await tx.medicineRequest.updateMany({
      where: { id, version: input.version, status: { in: ["REQUESTED", "PART_ISSUED"] } },
      data: { status: wanted.every((w) => w.issuedQuantity.gte(w.quantity)) ? "ISSUED" : "PART_ISSUED", updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    if (request.admission && request.admission.status !== "ADMITTED") throw new Invalid("The patient has been discharged. Nothing more goes on the running bill.");
    const accountId = request.admission?.accountId ?? (await openAccount(tx, actor.userId, request.visit)).id;
    const { sale } = await give(tx, actor, {
      store, accountId, patientId: person.id, patientIds: person.ids, medicineRequestId: id, requestKey: input.requestKey,
      lines: typed.map((l): GiveLine => {
        const want = wanted.find((w) => w.id === l.lineId)!;
        return { batchId: l.batchId, quantity: l.quantity, prescriptionLineId: want.prescriptionLineId, askedItemId: want.itemId, substituteReason: l.substituteReason, checkedById: l.checkedById };
      }),
    });
    await audit(tx, actor, "medicine_request.issued", "medicine_request", id, { branchId: store.branchId, patientId: request.patientId });
    return sale;
  });
}

/** The ward confirms what reached it. What is still missing keeps showing. */
export async function receiveMedicines(actor: Actor, id: string, input: { version: number; lines: { lineId: string; quantity: string | number }[] }) {
  const request = await requestRow(id);
  if (!request) throw new Invalid("No such request.");
  await requireAtBranch(actor, "admission", "update", request.store.branchId, request.patientId);
  return saving(async (tx) => {
    const { count } = await tx.medicineRequest.updateMany({ where: { id, version: input.version, status: { in: ["PART_ISSUED", "ISSUED"] } }, data: { updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    const lines = await tx.medicineRequestLine.findMany({ where: { requestId: id }, include: { item: true } });
    const typed = input.lines.filter((l) => Number(l.quantity) !== 0);
    if (!typed.length) throw new Invalid("Enter what you received.");
    if (new Set(typed.map((l) => l.lineId)).size !== typed.length) throw new Invalid("A line is there twice.");
    for (const t of typed) {
      const line = lines.find((l) => l.id === t.lineId);
      if (!line) throw new Invalid("That line is not on this request.");
      const quantity = quantityOf(t.quantity, itemText(line.item)), left = line.issuedQuantity.minus(line.receivedQuantity);
      if (quantity.gt(left)) throw new Invalid(`${itemText(line.item)}: the pharmacy sent ${left} that is not received yet.`);
      line.receivedQuantity = line.receivedQuantity.plus(quantity);
      await tx.medicineRequestLine.update({ where: { id: line.id }, data: { receivedQuantity: line.receivedQuantity } });
    }
    if (request.status === "ISSUED" && lines.every((l) => l.receivedQuantity.gte(l.issuedQuantity))) await tx.medicineRequest.update({ where: { id }, data: { status: "RECEIVED" } });
    await audit(tx, actor, "medicine_request.received", "medicine_request", id, { branchId: request.store.branchId, patientId: request.patientId });
    await announce(tx, "pharmacy", request.store.branchId, id);
    return tx.medicineRequest.findUniqueOrThrow({ where: { id } });
  });
}

/** Withdraws a request, or closes one of which no more will be given. The ward or the pharmacy may. */
export async function closeMedicineRequest(actor: Actor, id: string, input: { reason: string; version: number }) {
  const request = await requestRow(id);
  if (!request) throw new Invalid("No such request.");
  const cancelReason = text(input.reason, "Reason", 300);
  if (permits(actor, "dispensing", "update")) await requireCounter(actor, request.storeId, "update", request.patientId);
  else await requireAtBranch(actor, "admission", "update", request.store.branchId, request.patientId);
  await saving(async (tx) => {
    await lock(tx, `medicine-request:${id}`);
    const lines = await tx.medicineRequestLine.findMany({ where: { requestId: id } });
    const issued = lines.some((l) => l.issuedQuantity.gt(0)), received = lines.every((l) => l.receivedQuantity.gte(l.issuedQuantity));
    const { count } = await tx.medicineRequest.updateMany({
      where: { id, version: input.version, status: { in: ["REQUESTED", "PART_ISSUED"] } },
      data: { status: !issued ? "CANCELLED" : received ? "RECEIVED" : "ISSUED", cancelReason, updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    await audit(tx, actor, "medicine_request.closed", "medicine_request", id, { branchId: request.store.branchId, patientId: request.patientId });
    await announce(tx, "pharmacy", request.store.branchId, id);
  });
}

/**
 * The ward sends medicines back, or corrects consumables recorded by mistake. The running bill goes
 * down at once. Medicines wait in the store that sells nothing until the pharmacy has checked them;
 * consumables never left the ward's own store, so they are simply back in it.
 */
export async function returnFromWard(actor: Actor, saleId: string, input: { reason: string; requestKey: string; lines: { saleLineId: string; quantity: string | number }[] }) {
  const sale = await saleById(saleId);
  if (!sale || !sale.patientId || !(sale.isConsumption || sale.medicineRequestId)) throw new Invalid("No such issue to a ward.");
  await requireAtBranch(actor, "admission", "update", sale.branchId, sale.patientId);
  const reason = text(input.reason, "Reason", 300);
  if (!sale.isConsumption) for (const l of input.lines.filter((l) => Number(l.quantity) !== 0)) {
    const item = sale.pharmacySaleLines.find((s) => s.id === l.saleLineId)?.item, never = item && neverReturned(item);
    if (never) throw new Invalid(`${itemText(item)}: ${never}`);
  }
  const hold = sale.isConsumption ? null : await holdStore(sale.branchId);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.saleReturn.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    return (await takeBack(tx, actor, saleId, { ...input, reason }, () => (hold ? { storeId: hold, kind: "SALE_RETURN", restocked: false } : { storeId: sale.storeId, kind: "CONSUMPTION_REVERSAL", restocked: true }))).back;
  });
}

/** Ward returns the pharmacy has not looked at yet, oldest first. */
export async function wardReturns(actor: Actor, branchId: string) {
  await requireDispenser(actor);
  await requirePharmacyAt(actor, branchId);
  const waiting = await getDb().$queryRaw<{ id: string }[]>`
    SELECT l."id" FROM sale_return_line l JOIN sale_return r ON r."id" = l."returnId" JOIN pharmacy_sale s ON s."id" = r."saleId"
    WHERE s."branchId" = ${branchId}::uuid AND s."medicineRequestId" IS NOT NULL AND NOT l."restocked"
      AND NOT EXISTS (SELECT 1 FROM stock_movement m WHERE m."sourceType" = 'ward_return_check' AND m."sourceId" = l."id")
    ORDER BY r."createdAt" LIMIT 50`;
  const rows = await getDb().saleReturnLine.findMany({
    where: { id: { in: waiting.map((w) => w.id) } }, orderBy: { return: { createdAt: "asc" } },
    include: { return: { select: { number: true, reason: true, createdAt: true } }, saleLine: { include: { item: true, batch: true, sale: { include: { patient: { select: { givenName: true, familyName: true, uhid: true } }, medicineRequest: { select: { department: { select: { name: true } } } } } } } } },
  });
  return rows.map(({ return: back, saleLine: { item, batch, sale }, ...l }) => ({
    id: l.id, number: back.number, at: back.createdAt, reason: back.reason, quantity: l.quantity, item, batch, from: sale.medicineRequest?.department.name ?? "Ward",
    patient: sale.patient ? `${nameOf(sale.patient)} · ${sale.patient.uhid}` : "", usable: !batch.recalledAt && (!batch.expiry || batch.expiry >= today()),
  }));
}

export async function requirePharmacyAt(actor: Actor, branchId: string) {
  if (!(await authorize(actor, "dispensing", "create")).grants.some((g) => g.scope === "INSTALLATION" || g.branchId === branchId)) throw new AccessDenied();
}

/** The pharmacist has looked at a ward's return: back on the shelf, or destroyed. */
export async function checkWardReturn(actor: Actor, returnLineId: string, good: boolean) {
  const line = isId(returnLineId) ? await getDb().saleReturnLine.findUnique({ where: { id: returnLineId }, include: { saleLine: { include: { sale: true, batch: true } } } }) : null;
  if (!line || line.restocked || !line.saleLine.sale.medicineRequestId) throw new Invalid("No such return.");
  const { sale, batch } = line.saleLine;
  await requireCounter(actor, sale.storeId, "update");
  if (good && (batch.recalledAt || (batch.expiry && batch.expiry < today()))) throw new Invalid("This batch is expired or recalled, so it cannot go back on the shelf.");
  const hold = await holdStore(sale.branchId), source = { type: "ward_return_check", id: line.id };
  await saving(async (tx) => {
    await lock(tx, `ward-return:${line.id}`);
    if (await tx.stockMovement.findFirst({ where: { sourceType: source.type, sourceId: line.id }, select: { id: true } })) throw new Invalid("This return was already checked.");
    const move = { batchId: line.saleLine.batchId, quantity: line.quantity, source };
    await moveStock(tx, actor.userId, good
      ? [{ ...move, storeId: hold, kind: "ISSUE_OUT", reason: "Ward return checked" }, { ...move, storeId: sale.storeId, kind: "ISSUE_IN", reason: "Ward return checked" }]
      : [{ ...move, storeId: hold, kind: "COUNT_LOSS", reason: "Ward return destroyed" }]);
    await audit(tx, actor, good ? "pharmacy.return_restocked" : "pharmacy.return_destroyed", "sale_return_line", line.id, { branchId: sale.branchId, patientId: sale.patientId });
    await announce(tx, "pharmacy", sale.branchId, line.id);
  });
}

// ───── Consumables ─────

export interface Consumption {
  /** The ward's or theatre's own store. */
  storeId: string;
  accountId: string;
  patientId: string;
  /** Without a batch, the soonest to expire is taken. */
  items: { itemId: string; quantity: string | number; batchId?: string }[];
  requestKey: string;
  /** What it was for, such as "theatre:<booking>": kept before the key, so that the module can find its own again. */
  origin?: string;
}

/**
 * Records what was used for a patient: stock down and charged, in the caller's transaction. The
 * person must be caring for the patient. Call it before taking other locks on stock or accounts.
 */
export async function consumeItems(tx: Tx, actor: Actor, input: Consumption) {
  const [store, account, person] = await Promise.all([
    isId(input.storeId) ? getDb().store.findFirst({ where: { id: input.storeId, isActive: true } }) : null,
    isId(input.accountId) ? getDb().patientAccount.findUnique({ where: { id: input.accountId } }) : null, personOf(input.patientId),
  ]);
  if (!store || store.kind === "QUARANTINE") throw new Invalid("Choose the store it was taken from.");
  if (!account || account.branchId !== store.branchId || !account.patientId || !person.ids.includes(account.patientId)) throw new Invalid("That account is not this patient's.");
  await requireAtBranch(actor, "admission", "update", store.branchId, input.patientId);
  const requestKey = input.origin ? `${input.origin}:${input.requestKey}` : input.requestKey;
  const repeated = await once(tx, input.requestKey, () => tx.pharmacySale.findUnique({ where: { requestKey } }));
  if (repeated) return repeated;
  // One at a time for each item, so that two nurses are never offered the same last piece.
  for (const itemId of [...new Set(input.items.map((i) => i.itemId))].sort()) await lock(tx, `use:${store.id}:${itemId}`);
  const lines: GiveLine[] = [], taken = new Map<string, number>();
  for (const i of input.items) {
    if (!isId(i.itemId)) throw new Invalid("Choose items from the list.");
    const batches = await usableBatches(store.id, i.itemId, tx);
    let left = quantityOf(i.quantity);
    for (const b of i.batchId ? batches.filter((b) => b.batchId === i.batchId) : batches) {
      const free = b.quantity.minus(taken.get(b.batchId) ?? 0), take = free.lt(left) ? free : left;
      if (take.lte(0)) continue;
      lines.push({ batchId: b.batchId, quantity: take });
      taken.set(b.batchId, (taken.get(b.batchId) ?? 0) + Number(take));
      left = left.minus(take);
    }
    if (left.gt(0)) {
      const item = await tx.item.findUnique({ where: { id: i.itemId } });
      throw new Invalid(`${item ? itemText(item) : "That item"}: there is not enough usable stock in ${store.name}.`);
    }
  }
  const { sale } = await give(tx, actor, { store, accountId: account.id, patientId: person.id, patientIds: person.ids, isConsumption: true, requestKey, lines });
  await audit(tx, actor, "items.consumed", "pharmacy_sale", sale.id, { branchId: store.branchId, patientId: person.id });
  return sale;
}

// ───── Reading ─────

/** Requests waiting at the pharmacy, urgent ones first. */
export async function waitingRequests(actor: Actor, branchId: string) {
  await requireDispenser(actor);
  await requirePharmacyAt(actor, branchId);
  return getDb().medicineRequest.findMany({
    where: { store: { branchId }, status: { in: ["REQUESTED", "PART_ISSUED"] } },
    include: { patient: { select: { givenName: true, familyName: true, uhid: true } }, department: { select: { name: true } }, _count: { select: { medicineRequestLines: true } } },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }], take: 50,
  });
}

/** For the pharmacy, and for those caring for the patient. */
export async function getMedicineRequest(actor: Actor, id: string) {
  const request = await requestRow(id);
  if (!request) return null;
  const dispenses = permits(actor, "dispensing", "create");
  await requireAtBranch(actor, "dispensing", "read", request.store.branchId, request.patientId);
  if (!dispenses) await requireAtBranch(actor, "admission", "update", request.store.branchId, request.patientId);
  const [row, people] = await Promise.all([
    getDb().medicineRequest.findUniqueOrThrow({ where: { id }, include: {
      store: { include: { branch: { select: { name: true, timezone: true } } } }, patient: { select: { id: true, givenName: true, familyName: true, uhid: true } }, department: { select: { name: true } }, admission: { select: { number: true, status: true } },
      medicineRequestLines: { include: { item: true, prescriptionLine: { include: { prescription: { select: { number: true, status: true } } } } }, orderBy: { id: "asc" } },
      pharmacySales: { include: { pharmacySaleLines: { include: { item: true, batch: true, saleReturnLines: { select: { quantity: true } } } } }, orderBy: { createdAt: "asc" } },
    } }),
    namesOf([request.createdById]),
  ]);
  return { ...row, dispenses, by: people.get(request.createdById ?? ""), lines: row.medicineRequestLines.map((l) => ({ ...l, left: l.quantity.minus(l.issuedQuantity), toReceive: l.issuedQuantity.minus(l.receivedQuantity) })) };
}

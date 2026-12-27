/**
 * What nursing and discharge need from vitals, prescribing and pharmacy, which are built at the same
 * time. Each part works on the existing tables; its comment names what takes over once they are joined.
 */
import "server-only";
import { randomUUID } from "node:crypto";

import type { Prisma, Priority } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { authorize, requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { postCharge, reverseCharge } from "@/modules/billing/accounts";
import { D, sum, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { admissionInReach, writableAdmission } from "@/modules/inpatient/service";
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

// ───── Records: records/service.ts `takeDraft` ─────

/** Gives an unfinished draft to whoever goes on with it. The caller has checked that they may. */
export const takeDraft = (tx: Tx, actorId: string, recordId: string) =>
  tx.clinicalRecordVersion.updateMany({ where: { recordId, status: "DRAFT", authorId: { not: actorId } }, data: { authorId: actorId } });

// ───── Vital signs: vitals/service.ts `recordVitals(actor, { admissionId }, typed)`, `vitalsOf`, `withdrawVitals`, and its policy.ts ─────

export const VITALS = {
  systolic: { label: "BP upper", unit: "mmHg", min: 1, max: 350, decimals: 0 }, diastolic: { label: "BP lower", unit: "mmHg", min: 1, max: 250, decimals: 0 },
  pulse: { label: "Pulse", unit: "/min", min: 0, max: 350, decimals: 0 }, spo2: { label: "SpO2", unit: "%", min: 0, max: 100, decimals: 0 },
  temperatureC: { label: "Temperature", unit: "°C", min: 20, max: 46, decimals: 1 }, respiratoryRate: { label: "Breathing", unit: "/min", min: 0, max: 150, decimals: 0 },
  painScore: { label: "Pain", unit: "0 to 10", min: 0, max: 10, decimals: 0 },
} as const;
export type VitalKey = keyof typeof VITALS;
export const VITAL_KEYS = Object.keys(VITALS) as VitalKey[];

export async function recordVitals(actor: Actor, place: { admissionId: string }, typed: Partial<Record<VitalKey | "note", string>>) {
  const a = await writableAdmission(actor, place.admissionId);
  await authorize(actor, "clinical-history", "update");
  const values: Partial<Record<VitalKey, number>> = {};
  for (const key of VITAL_KEYS) {
    const { label, min, max, decimals } = VITALS[key];
    const value = typed[key]?.trim();
    if (!value) continue;
    const n = Number(value);
    if (!(decimals ? /^\d+(\.\d)?$/ : /^\d+$/).test(value) || n < min || n > max) throw new Invalid(`${label} must be from ${min} to ${max}.`);
    values[key] = n;
  }
  if (!Object.keys(values).length) throw new Invalid("Enter at least one measurement.");
  if ((values.systolic === undefined) !== (values.diastolic === undefined)) throw new Invalid("Enter both blood pressure numbers.");
  if (values.systolic !== undefined && values.diastolic! >= values.systolic) throw new Invalid("The upper blood pressure must be higher than the lower one.");
  const data = { ...values, note: typed.note?.trim().slice(0, 300) || null, admissionId: a.id, patientId: a.patientId, visitId: a.visitId, recordedById: actor.userId };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `vitals:${a.visitId}`);
    const again = await tx.vitalReading.findFirst({ where: { ...data, recordedAt: { gt: new Date(Date.now() - 60_000) }, status: "ACTIVE" }, select: { id: true } });
    if (again) return again;
    const made = await tx.vitalReading.create({ data, select: { id: true } });
    await recordAudit({ ...by(actor), action: "vitals.recorded", outcome: "SUCCESS", entityType: "vital_reading", entityId: made.id, ...ids(a) }, tx);
    await announce(tx, "ward", a.branchId, a.id);
    return made;
  });
}

export async function vitalsOf(actor: Actor, q: { admissionId: string; take?: number }) {
  await authorize(actor, "clinical-history", "read");
  await admissionInReach(actor, q.admissionId);
  return getDb().vitalReading.findMany({ where: { admissionId: q.admissionId }, include: { recordedBy: { select: { name: true } } }, orderBy: { recordedAt: "desc" }, take: q.take ?? 20 });
}

export async function withdrawVitals(actor: Actor, id: string, reason: string) {
  const found = uuid(id) ? await getDb().vitalReading.findUnique({ where: { id }, select: { admissionId: true } }) : null;
  if (!found?.admissionId) throw new Invalid("No such reading.");
  const a = await writableAdmission(actor, found.admissionId);
  await authorize(actor, "clinical-history", "update");
  const why = text(reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.vitalReading.updateMany({ where: { id, status: "ACTIVE" }, data: { status: "ENTERED_IN_ERROR", errorReason: why } });
    if (!count) throw new Invalid("This reading is already marked as an error.");
    await recordAudit({ ...by(actor), action: "vitals.entered_in_error", outcome: "SUCCESS", entityType: "vital_reading", entityId: id, ...ids(a) }, tx);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

// ───── Prescribing: prescribing/service.ts ─────

/** One medicine to take home, as typed. The names are those of prescribing/policy.ts `MedicineLine`. */
export interface HomeLine {
  itemId: string;
  medicineName: string;
  genericName: string;
  dose: string;
  doseUnit: string;
  route: string;
  morning: string;
  afternoon: string;
  evening: string;
  night: string;
  everyHours: string;
  days: string;
  food: "BEFORE" | "AFTER" | "WITH" | "ANY";
  instructions: string;
  overrideReason: string;
}
const FOODS = ["BEFORE", "AFTER", "WITH", "ANY"] as const;

function homeData(line: HomeLine, rank: number) {
  const medicineName = text(line.medicineName, "Medicine name", 120);
  const amount = (value: string, label: string) => {
    if (!value.trim()) return null;
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(value.trim()) || !Number(value)) throw new Invalid(`${medicineName}: ${label} is not a number.`);
    return Number(value);
  };
  const doseQuantity = amount(line.dose, "the dose");
  const days = amount(line.days, "the number of days");
  const everyHours = amount(line.everyHours, "the hours between doses");
  if (!doseQuantity) throw new Invalid(`${medicineName}: enter the dose.`);
  if (!line.doseUnit.trim() || !line.route.trim()) throw new Invalid(`${medicineName}: enter the dose unit and the route.`);
  if (!days || !Number.isInteger(days) || days > 365) throw new Invalid(`${medicineName}: enter the number of days, 1 to 365.`);
  if (everyHours && !Number.isInteger(everyHours)) throw new Invalid(`${medicineName}: hours must be a whole number.`);
  const times = { morning: amount(line.morning, "the morning amount"), afternoon: amount(line.afternoon, "the afternoon amount"), evening: amount(line.evening, "the evening amount"), night: amount(line.night, "the night amount") };
  if (!everyHours && !Object.values(times).some(Boolean)) throw new Invalid(`${medicineName}: say when it is taken.`);
  return {
    rank, itemId: line.itemId || null, medicineName, genericName: line.genericName.trim().slice(0, 120) || null, doseQuantity, doseUnit: line.doseUnit.trim().slice(0, 40), route: line.route.trim().slice(0, 60),
    ...(everyHours ? { everyHours } : times), days, foodTiming: FOODS.includes(line.food) ? line.food : "ANY" as const, instructions: line.instructions.trim().slice(0, 200) || null,
    overrideReason: line.overrideReason.trim().slice(0, 300) || null,
  };
}

/**
 * Issues what the patient takes home, or replaces it when the summary is corrected. It belongs to the
 * visit and its encounter but not to the admission, so it never appears on the medicine chart.
 * prescribing/service.ts: `savePrescriptionDraftIn` and `issueDraftIn` with { ..., encounterId, admissionId: null },
 * and `replacePrescription`; they also warn about interactions, doses and restricted medicines.
 */
export async function issueTakeHome(tx: Tx, actor: Actor, a: { id: string; patientId: string; visitId: string; branchId: string; encounterId: string | null }, lines: HomeLine[], reason?: string) {
  await lock(tx, `prescription:take-home:${a.id}`);
  const wanted = lines.map(homeData);
  const itemIds = wanted.flatMap((l) => (l.itemId ? [l.itemId] : []));
  if (!itemIds.every(uuid) || new Set(itemIds).size !== (await tx.item.count({ where: { id: { in: itemIds }, isMedicine: true } }))) throw new Invalid("Choose each medicine once.");
  const allergies = await tx.patientAllergy.findMany({ where: { status: "ACTIVE", patient: { OR: [{ id: a.patientId }, { mergedIntoId: a.patientId }] } }, select: { substance: true, genericName: true } });
  for (const l of wanted) {
    const about = `${l.medicineName} ${l.genericName ?? ""}`.toLowerCase();
    const allergy = allergies.find((x) => [x.substance, x.genericName].some((s) => s && s.trim().length > 2 && about.includes(s.trim().toLowerCase())));
    if (allergy && !l.overrideReason) throw new Invalid(`${l.medicineName}: the patient has a recorded allergy to ${allergy.substance}. Write why you are going on, or remove it.`);
  }
  const current = await tx.prescription.findFirst({ where: { visitId: a.visitId, admissionId: null, status: "ISSUED" }, include: { prescriptionLines: { orderBy: { rank: "asc" } } }, orderBy: { issuedAt: "desc" } });
  const same = (l: (typeof wanted)[number], o: NonNullable<typeof current>["prescriptionLines"][number]) =>
    (Object.keys(l) as (keyof typeof l)[]).every((k) => String(l[k] ?? "") === String(o[k as keyof typeof o] ?? ""));
  if (current && current.prescriptionLines.length === wanted.length && wanted.every((l, i) => same(l, current.prescriptionLines[i]))) return current;
  if (current) await tx.prescription.update({ where: { id: current.id }, data: { status: "REPLACED", version: { increment: 1 }, updatedById: actor.userId } });
  if (!wanted.length) return null;
  const made = await tx.prescription.create({ data: {
    number: await nextNumber(tx, a.branchId, "RX"), patientId: a.patientId, visitId: a.visitId, encounterId: a.encounterId, branchId: a.branchId, doctorId: actor.userId, createdById: actor.userId,
    replacesId: current?.id, reason: current ? reason : null, prescriptionLines: { create: wanted },
  } });
  // The lines are frozen from here on.
  const issued = await tx.prescription.update({ where: { id: made.id }, data: { status: "ISSUED", issuedAt: new Date() } });
  await recordAudit({ ...by(actor), action: "prescription.issued", outcome: "SUCCESS", entityType: "prescription", entityId: made.id, ...ids(a) }, tx);
  await announce(tx, "pharmacy", a.branchId, made.id);
  return issued;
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

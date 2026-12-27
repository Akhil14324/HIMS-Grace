/**
 * Everything nursing and discharge need from modules built at the same time, in one place. Each part
 * works on the existing tables; its comment names the function that takes over once both are merged.
 */
import "server-only";
import { randomUUID } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { grantsFor, visitWhere, type Access } from "@/modules/access/policy";
import { auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { payerAt, postCharge, reverseCharge } from "@/modules/billing/accounts";
import { D, sum, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { pricesOf } from "@/modules/pricing/service";
import { moveStock, pickBatches } from "@/modules/stock/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

export type Tx = Prisma.TransactionClient;
export const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
export const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const ids = (row: { patientId: string; branchId: string }) => ({ patientId: row.patientId, branchId: row.branchId });

// ───── Admissions: replaced by the functions of the same names in inpatient/service.ts ─────

export const STALE = "Someone else changed this admission. Reload and try again.";
export const admissionWhere = (access: Access): Prisma.AdmissionWhereInput => ({ visit: visitWhere(access) });

const row = {
  id: true, number: true, patientId: true, visitId: true, branchId: true, accountId: true, departmentId: true, encounterId: true, kind: true, status: true, mainDoctorId: true,
  secondDoctorId: true, admittedAt: true, dischargedAt: true, dischargeDecidedAt: true, version: true, branch: { select: { hospitalId: true, timezone: true } },
} satisfies Prisma.AdmissionSelect;
export type AdmissionRow = Prisma.AdmissionGetPayload<{ select: typeof row }>;

export async function admissionInReach(actor: Actor, id: string): Promise<AdmissionRow> {
  const access = await authorize(actor, "admission", "read");
  const found = uuid(id) ? await getDb().admission.findFirst({ where: { AND: [{ id }, admissionWhere(access)] }, select: row }) : null;
  if (!found) {
    await auditDenied(actor, "admission", "read");
    throw new Invalid("No such admission.");
  }
  return found;
}

export async function writableAdmission(actor: Actor, id: string): Promise<AdmissionRow> {
  await authorize(actor, "admission", "update");
  const found = await admissionInReach(actor, id);
  await requirePermission(actor, "admission", "update", { hospitalId: found.branch.hospitalId, branchId: found.branchId, patientId: found.patientId });
  if (found.status !== "ADMITTED") throw new Invalid("This admission has ended.");
  return found;
}

export const lockAdmission = (tx: Tx, id: string) => lock(tx, `admission:${id}`);

export async function touchAdmission(tx: Tx, actor: Actor, id: string, version: number, data: Prisma.AdmissionUncheckedUpdateManyInput = {}) {
  const { count } = await tx.admission.updateMany({ where: { id, version, status: "ADMITTED" }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
  if (!count) throw new Invalid(STALE);
}

export const addEvent = (tx: Tx, actor: Actor, admissionId: string, type: string, details: Record<string, string | null> = {}, note: string | null = null) =>
  tx.admissionEvent.create({ data: { admissionId, type, details, note, createdById: actor.userId } });

/** inpatient/charges.ts `chargeBedDays`, which also knows the fixed-time rule and earlier rules. Same sources, so no day is charged twice. */
export async function chargeBedDays(tx: Tx, admissionId: string, upTo = new Date(), actorId: string | null = null) {
  const a = await tx.admission.findUniqueOrThrow({ where: { id: admissionId }, select: {
    admittedAt: true, accountId: true, branchId: true, branch: { select: { hospitalId: true } },
    bedStays: { orderBy: { fromAt: "asc" }, select: { id: true, fromAt: true, toAt: true, bed: { select: {
      location: { select: { departmentId: true } }, bedType: { select: { bedTypeCharges: { where: { isActive: true }, select: { service: true } } } },
    } } } },
  } });
  const unpriced = new Set<string>();
  let posted = 0;
  const charged = new Set((await tx.charge.findMany({ where: { sourceType: "bed_stay", sourceId: { in: a.bedStays.map((s) => s.id) }, reversesId: null }, select: { sourceLine: true } })).map((c) => c.sourceLine));
  for (let day = 1, at = a.admittedAt.getTime(); day === 1 || at < upTo.getTime(); day++, at += 86_400_000) {
    const start = new Date(at);
    const stay = a.bedStays.find((s) => s.fromAt <= start && (!s.toAt || s.toAt > start));
    const services = stay?.bed.bedType.bedTypeCharges.map((c) => c.service).filter((s) => !charged.has(`${s.id}:${day}`)) ?? [];
    if (!stay || !services.length) continue;
    const payer = await payerAt(a.accountId, start, tx);
    const prices = await pricesOf({ serviceIds: services.map((s) => s.id) }, { hospitalId: a.branch.hospitalId, branchId: a.branchId, payerId: payer?.payerId, at: start }, tx);
    for (const service of services) {
      const unitPrice = prices.get(service.id);
      if (!unitPrice) { unpriced.add(service.name); continue; }
      await postCharge(tx, actorId!, {
        accountId: a.accountId, kind: "BED", heading: "BED", description: `${service.name}, day ${day}`, serviceId: service.id, unitPrice, taxPercent: service.taxPercent,
        departmentId: stay.bed.location.departmentId, at: start, source: { type: "bed_stay", id: stay.id, line: `${service.id}:${day}` },
      });
      posted += 1;
    }
  }
  return { posted, unpriced: [...unpriced] };
}

/** inpatient/beds.ts `lockBed`. */
export const lockBed = (tx: Tx, id: string) => lock(tx, `bed:${id}`);

/** inpatient/beds.ts `vacateBed`. */
export async function vacateBed(tx: Tx, actor: Actor, admissionId: string, at: Date) {
  const stay = await tx.bedStay.findFirst({ where: { admissionId, toAt: null }, select: { id: true, bedId: true } });
  if (!stay) return null;
  await tx.bedStay.update({ where: { id: stay.id }, data: { toAt: at } });
  await tx.bed.update({ where: { id: stay.bedId }, data: { state: "CLEANING", version: { increment: 1 }, updatedById: actor.userId } });
  return stay;
}

/** inpatient/beds.ts `occupyBed`. */
export async function occupyBed(tx: Tx, actor: Actor, input: { admissionId: string; patientId: string; bedId: string; branchId: string; at: Date; reason?: string | null }) {
  const bed = await tx.bed.findFirst({ where: { id: input.bedId, branchId: input.branchId, isActive: true }, include: { bedStays: { where: { toAt: null }, select: { id: true } } } });
  if (!bed) throw new Invalid("Choose a bed of this branch.");
  if (bed.bedStays.length) throw new Invalid("Someone else has just taken that bed. Choose another one.");
  if (bed.state !== "READY") throw new Invalid(`Bed ${bed.code} is not ready.`);
  if (bed.reservedForId && bed.reservedForId !== input.patientId && (!bed.reservedUntil || bed.reservedUntil > input.at)) throw new Invalid(`Bed ${bed.code} is reserved for someone else.`);
  await tx.bedStay.create({ data: { admissionId: input.admissionId, bedId: bed.id, fromAt: input.at, reason: input.reason, createdById: actor.userId } });
  return bed;
}

/** inpatient/beds.ts `vacantBeds`. The caller has checked. */
export async function vacantBeds(branchId: string) {
  const now = new Date();
  const beds = await getDb().bed.findMany({
    where: { branchId, isActive: true, state: "READY", bedStays: { none: { toAt: null } }, OR: [{ reservedForId: null }, { reservedUntil: { lte: now } }] },
    select: { id: true, code: true, location: { select: { name: true } } }, orderBy: [{ location: { name: "asc" } }, { code: "asc" }],
  });
  return beds.map((b) => ({ id: b.id, code: b.code, ward: b.location.name }));
}

/** care/service.ts `joinDepartment`: the department's encounter under way in the visit, or a new one. */
export async function joinDepartment(tx: Tx, actor: Actor, visit: { id: string; patientId: string; branchId: string }, departmentId: string, providerId: string | null) {
  const current = await tx.encounter.findFirst({ where: { visitId: visit.id, departmentId, status: "IN_PROGRESS" }, select: { id: true } });
  if (current) return current;
  const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('encounter_number_seq') AS n`;
  const made = await tx.encounter.create({
    data: {
      encounterNumber: `E${String(new Date().getUTCFullYear()).slice(2)}-${String(n).padStart(7, "0")}`, visitId: visit.id, patientId: visit.patientId, branchId: visit.branchId,
      departmentId, providerId, status: "IN_PROGRESS", createdById: actor.userId,
    }, select: { id: true },
  });
  await tx.encounterEvent.create({ data: { encounterId: made.id, actorId: actor.userId, toStatus: "IN_PROGRESS" } });
  await recordAudit({ ...by(actor), action: "encounter.in_progress", outcome: "SUCCESS", entityType: "encounter", entityId: made.id, ...ids(visit) }, tx);
  return made;
}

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
export async function issueTakeHome(tx: Tx, actor: Actor, a: Pick<AdmissionRow, "id" | "patientId" | "visitId" | "branchId" | "encounterId">, lines: HomeLine[], reason?: string) {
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

// ───── Pharmacy: pharmacy/service.ts `requestMedicines`, `receiveMedicines`, `returnFromWard`, `consumeItems` ─────

const quantityOf = (value: string, name: string): Amount => {
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(value.trim()) || !Number(value)) throw new Invalid(`${name}: enter a quantity more than nothing.`);
  return D(value.trim());
};
const key = (value: string) => { if (!uuid(value)) throw new Invalid("Reload the page and try again."); return value; };

export async function requestMedicines(actor: Actor, input: { admissionId: string; storeId: string; priority: string; lines: { prescriptionLineId: string; quantity: string }[]; requestKey: string }) {
  const a = await writableAdmission(actor, input.admissionId);
  const wanted = input.lines.filter((l) => l.quantity.trim());
  if (!wanted.length) throw new Invalid("Enter how much of at least one medicine.");
  if (!wanted.every((l) => uuid(l.prescriptionLineId)) || !uuid(input.storeId)) throw new Invalid("Reload the page and try again.");
  const priority = input.priority === "URGENT" || input.priority === "EMERGENCY" ? input.priority : "ROUTINE";
  return getDb().$transaction(async (tx) => {
    await lock(tx, `medicine-request:${a.id}`);
    const repeated = await tx.medicineRequest.findUnique({ where: { requestKey: key(input.requestKey) } });
    if (repeated) return repeated;
    const store = await tx.store.findFirst({ where: { id: input.storeId, branchId: a.branchId, kind: "PHARMACY", isActive: true } });
    if (!store) throw new Invalid("Choose a pharmacy of this branch.");
    const lines = await tx.prescriptionLine.findMany({ where: { id: { in: wanted.map((l) => l.prescriptionLineId) }, itemId: { not: null }, stoppedAt: null, prescription: { admissionId: a.id, status: "ISSUED" } } });
    if (lines.length !== wanted.length) throw new Invalid("One of these medicines was stopped or replaced. Reload.");
    const made = await tx.medicineRequest.create({ data: {
      number: await nextNumber(tx, a.branchId, "MR"), storeId: store.id, patientId: a.patientId, visitId: a.visitId, admissionId: a.id, departmentId: a.departmentId, priority,
      requestKey: input.requestKey, createdById: actor.userId,
      medicineRequestLines: { create: lines.map((l) => ({ itemId: l.itemId!, prescriptionLineId: l.id, quantity: quantityOf(wanted.find((w) => w.prescriptionLineId === l.id)!.quantity, l.medicineName) })) },
    } });
    await recordAudit({ ...by(actor), action: "medicine_request.made", outcome: "SUCCESS", entityType: "medicine_request", entityId: made.id, ...ids(a) }, tx);
    await announce(tx, "pharmacy", a.branchId, made.id);
    return made;
  });
}

async function wardRequest(actor: Actor, id: string) {
  const request = uuid(id) ? await getDb().medicineRequest.findUnique({ where: { id }, select: { admissionId: true } }) : null;
  if (!request?.admissionId) throw new Invalid("No such request.");
  return writableAdmission(actor, request.admissionId);
}

/** What the pharmacy sent has arrived on the ward. The request ends when nothing more is to come. */
export async function receiveMedicines(actor: Actor, id: string, version: number) {
  const a = await wardRequest(actor, id);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `medicine-request:${a.id}`);
    const request = await tx.medicineRequest.findUniqueOrThrow({ where: { id }, include: { medicineRequestLines: true } });
    const arrived = request.medicineRequestLines.filter((l) => l.issuedQuantity.gt(l.receivedQuantity));
    if (request.version !== version || !arrived.length) throw new Invalid("This was already received, or changed since you opened it. Reload.");
    for (const l of arrived) await tx.medicineRequestLine.update({ where: { id: l.id }, data: { receivedQuantity: l.issuedQuantity } });
    await tx.medicineRequest.update({ where: { id }, data: { status: request.status === "ISSUED" ? "RECEIVED" : request.status, version: { increment: 1 }, updatedById: actor.userId } });
    await recordAudit({ ...by(actor), action: "medicine_request.received", outcome: "SUCCESS", entityType: "medicine_request", entityId: id, ...ids(a) }, tx);
    await announce(tx, "pharmacy", a.branchId, id);
  });
}

/** The ward no longer wants what has not been sent. */
export async function cancelMedicineRequest(actor: Actor, id: string, input: { reason: string; version: number }) {
  const a = await wardRequest(actor, id);
  const cancelReason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `medicine-request:${a.id}`);
    const lines = await tx.medicineRequestLine.findMany({ where: { requestId: id } });
    if (lines.some((l) => l.issuedQuantity.gt(l.receivedQuantity))) throw new Invalid("Receive what the pharmacy has sent first.");
    const { count } = await tx.medicineRequest.updateMany({
      where: { id, version: input.version, status: { in: ["REQUESTED", "PART_ISSUED"] } },
      data: { status: lines.some((l) => l.issuedQuantity.gt(0)) ? "RECEIVED" : "CANCELLED", cancelReason, version: { increment: 1 }, updatedById: actor.userId },
    });
    if (!count) throw new Invalid("The pharmacy has just changed this request. Reload.");
    await recordAudit({ ...by(actor), action: "medicine_request.cancelled", outcome: "SUCCESS", entityType: "medicine_request", entityId: id, ...ids(a) }, tx);
    await announce(tx, "pharmacy", a.branchId, id);
  });
}

/** Unused medicines go back to the pharmacy that sent them, and their charge is taken back. */
export async function returnFromWard(actor: Actor, input: { admissionId: string; reason: string; lines: { saleLineId: string; quantity: string }[]; requestKey: string }) {
  const a = await writableAdmission(actor, input.admissionId);
  const reason = text(input.reason, "Reason", 300);
  const wanted = input.lines.filter((l) => l.quantity.trim());
  if (!wanted.length || !wanted.every((l) => uuid(l.saleLineId))) throw new Invalid("Enter how much of at least one medicine goes back.");
  key(input.requestKey);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `medicine-request:${a.id}`);
    if (await tx.saleReturn.count({ where: { requestKey: { startsWith: `${input.requestKey}:` } } })) return;
    const lines = await tx.pharmacySaleLine.findMany({
      where: { id: { in: wanted.map((l) => l.saleLineId) }, sale: { accountId: a.accountId, isConsumption: false } }, include: { item: true, sale: true, saleReturnLines: true },
    });
    if (lines.length !== wanted.length) throw new Invalid("Reload the page and try again.");
    const back = lines.map((l) => {
      const quantity = quantityOf(wanted.find((w) => w.saleLineId === l.id)!.quantity, l.item.name);
      if (quantity.gt(l.quantity.minus(sum(l.saleReturnLines.map((r) => r.quantity))))) throw new Invalid(`${l.item.name}: that is more than the ward received.`);
      if (l.item.keepCold || /inject|infusion|vial|ampoule/i.test(l.item.form ?? "")) throw new Invalid(`${l.item.name}: injections and refrigerated medicines are not taken back.`);
      return { ...l, back: quantity, returnLineId: randomUUID() };
    });
    for (const saleId of new Set(back.map((l) => l.saleId))) {
      const own = back.filter((l) => l.saleId === saleId);
      await moveStock(tx, actor.userId, own.map((l) => ({ storeId: l.sale.storeId, batchId: l.batchId, kind: "SALE_RETURN", quantity: l.back, source: { type: "sale_return_line", id: l.returnLineId }, reason })));
      const made = await tx.saleReturn.create({ data: {
        number: await nextNumber(tx, a.branchId, "RET"), saleId, reason, requestKey: `${input.requestKey}:${saleId}`, createdById: actor.userId,
        saleReturnLines: { create: own.map((l) => ({ id: l.returnLineId, saleLineId: l.id, quantity: l.back, restocked: true })) },
      } });
      for (const l of own) {
        const charge = await tx.charge.findFirst({ where: { sourceType: "pharmacy_sale_line", sourceId: l.id, reversesId: null }, select: { id: true } });
        if (charge) await reverseCharge(tx, actor.userId, charge.id, { quantity: l.back, reason, source: { type: "sale_return_line", id: l.returnLineId } });
      }
      await recordAudit({ ...by(actor), action: "medicines.returned", outcome: "SUCCESS", entityType: "sale_return", entityId: made.id, ...ids(a) }, tx);
    }
    await announce(tx, "pharmacy", a.branchId, a.id);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

/** Stores a ward may use things from: those of the person's own departments. stores/service.ts has the like. */
export const wardStores = (actor: Actor, branchId: string) => getDb().store.findMany({
  where: { branchId, kind: "DEPARTMENT", isActive: true, departmentId: { in: grantsFor(actor.grants, "stock", "read").flatMap((g) => (g.departmentId ? [g.departmentId] : [])) } },
  select: { id: true, name: true }, orderBy: { name: "asc" },
});

/** Consumables used for a patient: stock down and a charge for each. */
export async function consumeItems(actor: Actor, input: { admissionId: string; storeId: string; lines: { itemId: string; quantity: string }[]; requestKey: string }) {
  const a = await writableAdmission(actor, input.admissionId);
  const stores = await wardStores(actor, a.branchId);
  if (!stores.some((s) => s.id === input.storeId)) throw new Invalid("Choose a store of your own ward.");
  const wanted = input.lines.filter((l) => l.itemId && l.quantity.trim());
  if (!wanted.length || !wanted.every((l) => uuid(l.itemId))) throw new Invalid("Choose an item and how many.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `consume:${a.id}`);
    const repeated = await tx.pharmacySale.findUnique({ where: { requestKey: key(input.requestKey) } });
    if (repeated) return repeated;
    const items = new Map((await tx.item.findMany({ where: { id: { in: wanted.map((l) => l.itemId) } } })).map((i) => [i.id, i]));
    const lines = [];
    for (const l of wanted) {
      const item = items.get(l.itemId);
      if (!item) throw new Invalid("Choose an item.");
      for (const b of await pickBatches(tx, input.storeId, item.id, quantityOf(l.quantity, item.name))) lines.push({ id: randomUUID(), item, ...b });
    }
    await moveStock(tx, actor.userId, lines.map((l) => ({ storeId: input.storeId, batchId: l.batchId, kind: "CONSUMPTION", quantity: l.quantity, source: { type: "pharmacy_sale_line", id: l.id } })));
    const sale = await tx.pharmacySale.create({ data: {
      number: await nextNumber(tx, a.branchId, "USE"), storeId: input.storeId, branchId: a.branchId, accountId: a.accountId, patientId: a.patientId, isConsumption: true, requestKey: input.requestKey, createdById: actor.userId,
      pharmacySaleLines: { create: lines.map((l) => ({ id: l.id, itemId: l.item.id, batchId: l.batchId, quantity: l.quantity })) },
    } });
    for (const l of lines) {
      if (!l.item.isSellable) continue;
      await postCharge(tx, actor.userId, {
        accountId: a.accountId, kind: "ITEM", heading: l.item.isMedicine ? "PHARMACY" : "CONSUMABLE", description: [l.item.name, l.item.strength].filter(Boolean).join(" "), itemId: l.item.id, batchId: l.batchId,
        quantity: l.quantity, unitPrice: l.mrp, taxPercent: l.item.taxPercent, taxIncluded: true, payerDiscountAllowed: l.item.discountAllowed, departmentId: a.departmentId, source: { type: "pharmacy_sale_line", id: l.id },
      });
    }
    await recordAudit({ ...by(actor), action: "consumables.used", outcome: "SUCCESS", entityType: "pharmacy_sale", entityId: sale.id, ...ids(a) }, tx);
    await announce(tx, "ward", a.branchId, a.id);
    return sale;
  });
}

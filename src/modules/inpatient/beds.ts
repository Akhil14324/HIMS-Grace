/** Beds: the board, one bed's panel, and what can be done with an empty bed. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { authorize, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { D, ZERO, type Amount } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { attendingPatient, patientLabels } from "@/modules/patients/service";
import { pricesOf } from "@/modules/pricing/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { isReserved, standingOf, STANDINGS, type Standing } from "./policy";
import { by, mayManageBeds, requireBeds, uuid, type Tx } from "./reach";

const bedRow = {
  id: true, code: true, state: true, version: true, branchId: true, reservedForId: true, reservedUntil: true, bedTypeId: true,
  bedType: { select: { id: true, name: true, isCritical: true } },
  location: { select: { id: true, name: true, departmentId: true } },
  branch: { select: { hospitalId: true, timezone: true } },
} satisfies Prisma.BedSelect;
const inUse = { isActive: true, location: { isActive: true } } satisfies Prisma.BedWhereInput;

/** Reading beds at a branch, for any role that reads admissions there. No patient is shown by it. */
async function requireBranch(actor: Actor, branchId: string) {
  const access = await authorize(actor, "admission", "read");
  const branch = await getDb().branch.findFirst({
    where: { id: branchId, OR: [
      { id: { in: access.grants.flatMap((g) => (g.scope !== "HOSPITAL" && g.branchId ? [g.branchId] : [])) } },
      { hospitalId: { in: access.grants.flatMap((g) => (g.scope === "HOSPITAL" && g.hospitalId ? [g.hospitalId] : [])) } },
    ] },
    select: { id: true, hospitalId: true, timezone: true },
  });
  if (!branch) throw new Invalid("Choose one of your branches.");
  return branch;
}

/**
 * The bed board of a branch, whole or one ward or intensive care only. Two queries for beds and stays
 * and one for names, whatever the number of beds. A patient whom the role does not open is not named.
 */
export async function bedBoard(actor: Actor, input: { branchId: string; wardId?: string; critical?: boolean }) {
  const branch = await requireBranch(actor, input.branchId);
  const now = new Date();
  const [beds, stays] = await Promise.all([
    getDb().bed.findMany({ where: { branchId: branch.id, ...inUse, ...(input.critical ? { bedType: { isCritical: true } } : {}) }, select: bedRow }),
    getDb().bedStay.findMany({
      where: { toAt: null, bed: { branchId: branch.id } },
      select: { bedId: true, admission: { select: { id: true, patientId: true, admittedAt: true, expectedDischargeOn: true, dischargeDecidedAt: true, mainDoctor: { select: { name: true } } } } },
    }),
  ]);
  const stayOf = new Map(stays.map((s) => [s.bedId, s.admission]));
  const labels = await patientLabels(actor, stays.map((s) => s.admission.patientId));
  const all = beds.map((bed) => {
    const stay = stayOf.get(bed.id) ?? null;
    const patient = stay ? labels.get(stay.patientId) ?? null : null;
    return {
      id: bed.id, code: bed.code, bedType: bed.bedType, ward: bed.location, standing: standingOf(bed, stay, now), occupied: !!stay,
      // Without the name there is nothing to say about whoever is in the bed.
      stay: stay && patient ? { admissionId: stay.id, patient, doctor: stay.mainDoctor.name, admittedAt: stay.admittedAt, expectedDischargeOn: stay.expectedDischargeOn } : null,
    };
  }).sort((a, b) => a.ward.name.localeCompare(b.ward.name) || a.code.localeCompare(b.code, "en", { numeric: true }));
  const wards = [...new Map(all.map((b) => [b.ward.id, { id: b.ward.id, name: b.ward.name }])).values()];
  const shown = input.wardId ? all.filter((b) => b.ward.id === input.wardId) : all;
  const counts = Object.fromEntries(STANDINGS.map((s) => [s, shown.filter((b) => b.standing === s).length])) as Record<Standing, number>;
  return { branch, wards, beds: shown, counts, now };
}
export type BoardBed = Awaited<ReturnType<typeof bedBoard>>["beds"][number];

/** One bed: what may be done with it, and who has been in it lately. */
export async function getBed(actor: Actor, id: string) {
  const found = uuid(id) ? await getDb().bed.findUnique({ where: { id }, select: bedRow }) : null;
  if (!found) return null;
  await requireBranch(actor, found.branchId);
  const stays = await getDb().bedStay.findMany({
    where: { bedId: id }, orderBy: { fromAt: "desc" }, take: 8,
    select: { id: true, fromAt: true, toAt: true, admission: { select: { id: true, patientId: true, admittedAt: true, expectedDischargeOn: true, dischargeDecidedAt: true, mainDoctor: { select: { name: true } } } } },
  });
  const labels = await patientLabels(actor, [...stays.map((s) => s.admission.patientId), ...(found.reservedForId ? [found.reservedForId] : [])]);
  const now = new Date();
  const open = stays.find((s) => !s.toAt) ?? null;
  const ward = { branchId: found.branchId, hospitalId: found.branch.hospitalId, departmentId: found.location.departmentId };
  return {
    ...found, standing: standingOf(found, open?.admission ?? null, now),
    reservedFor: isReserved(found, now) ? { patient: labels.get(found.reservedForId!) ?? null, until: found.reservedUntil } : null,
    stays: stays.map((s) => ({ ...s, patient: labels.get(s.admission.patientId) ?? null })),
    mayManage: mayManageBeds(actor, ward), mayReserve: mayManageBeds(actor, ward, true),
  };
}

/** Beds a patient can be put in now, by ward: vacant ones, and those reserved for this patient. */
export async function vacantBeds(actor: Actor, branchId: string, patientId = "") {
  const branch = await requireBranch(actor, branchId);
  const now = new Date();
  const beds = await getDb().bed.findMany({ where: { branchId: branch.id, ...inUse, state: "READY", bedStays: { none: { toAt: null } } }, select: bedRow });
  const rates = await bedTypeRates(branch);
  return beds.filter((b) => !isReserved(b, now) || b.reservedForId === patientId)
    .map((b) => ({ id: b.id, code: b.code, ward: b.location.name, typeId: b.bedType.id, type: b.bedType.name, rate: rates.get(b.bedTypeId)?.toNumber() ?? null, reserved: isReserved(b, now) }))
    .sort((a, b) => a.ward.localeCompare(b.ward) || a.code.localeCompare(b.code, "en", { numeric: true }));
}

/** What one day in each bed type costs at the standard price. A dearer type than the payer allows gives a warning. */
export async function bedTypeRates(branch: { id: string; hospitalId: string }, db: Tx = getDb()): Promise<Map<string, Amount>> {
  const charges = await db.bedTypeCharge.findMany({ where: { isActive: true, bedType: { hospitalId: branch.hospitalId } }, select: { bedTypeId: true, serviceId: true } });
  const prices = await pricesOf({ serviceIds: charges.map((c) => c.serviceId) }, { hospitalId: branch.hospitalId, branchId: branch.id }, db);
  const rates = new Map<string, Amount>();
  for (const c of charges) rates.set(c.bedTypeId, (rates.get(c.bedTypeId) ?? ZERO).plus(prices.get(c.serviceId) ?? ZERO));
  return rates;
}

/** Whether a bed type costs more than the one the payer agreed to. */
export async function aboveEntitlement(tx: Tx, branch: { id: string; hospitalId: string }, bedTypeId: string, allowedTypeId: string | null) {
  if (!allowedTypeId || allowedTypeId === bedTypeId) return false;
  const rates = await bedTypeRates(branch, tx);
  return (rates.get(bedTypeId) ?? D(0)).gt(rates.get(allowedTypeId) ?? D(0));
}

export const lockBed = (tx: Tx, id: string) => lock(tx, `bed:${id}`);
export const TAKEN = "Someone else has just taken that bed. Choose another one.";

/** Puts a patient in a bed from a moment on. The caller holds the bed's lock and turns a lost race into `TAKEN`. */
export async function occupyBed(tx: Tx, actor: Actor, input: { admissionId: string; patientId: string; bedId: string; branchId: string; at: Date; reason?: string | null }) {
  const bed = await tx.bed.findFirst({ where: { id: input.bedId, branchId: input.branchId, ...inUse }, select: { ...bedRow, bedStays: { where: { toAt: null }, select: { id: true } } } });
  if (!bed) throw new Invalid("Choose a bed of this branch.");
  if (bed.bedStays.length) throw new Invalid(TAKEN);
  if (bed.state !== "READY") throw new Invalid(`Bed ${bed.code} is ${bed.state === "CLEANING" ? "still being cleaned" : "out of use"}.`);
  if (isReserved(bed, input.at) && bed.reservedForId !== input.patientId) throw new Invalid(`Bed ${bed.code} is reserved for someone else.`);
  await tx.bedStay.create({ data: { admissionId: input.admissionId, bedId: bed.id, fromAt: input.at, reason: input.reason, createdById: actor.userId } });
  await tx.bed.update({ where: { id: bed.id }, data: { reservedForId: null, reservedUntil: null, version: { increment: 1 }, updatedById: actor.userId } });
  return bed;
}

/** Ends whatever stay an admission has, and leaves the bed to be cleaned. For moving and for discharge. */
export async function vacateBed(tx: Tx, actor: Actor, admissionId: string, at: Date) {
  const stay = await tx.bedStay.findFirst({ where: { admissionId, toAt: null }, select: { id: true, bedId: true, fromAt: true, bed: { select: { code: true } } } });
  if (!stay) return null;
  await tx.bedStay.update({ where: { id: stay.id }, data: { toAt: at } });
  await tx.bed.update({ where: { id: stay.bedId }, data: { state: "CLEANING", version: { increment: 1 }, updatedById: actor.userId } });
  return stay;
}

/** Changes an empty bed the person looks after. */
async function changeBed(actor: Actor, id: string, version: number, action: string, reserving: boolean, data: Prisma.BedUncheckedUpdateManyInput, patientId?: string) {
  const bed = uuid(id) ? await getDb().bed.findUnique({ where: { id }, select: bedRow }) : null;
  if (!bed) throw new Invalid("No such bed.");
  await requireBeds(actor, { branchId: bed.branchId, hospitalId: bed.branch.hospitalId, departmentId: bed.location.departmentId }, reserving);
  await getDb().$transaction(async (tx) => {
    await lockBed(tx, id);
    if (await tx.bedStay.count({ where: { bedId: id, toAt: null } })) throw new Invalid(`Bed ${bed.code} has a patient in it.`);
    if (patientId && (await tx.bed.findUniqueOrThrow({ where: { id } })).state !== "READY") throw new Invalid(`Bed ${bed.code} is not ready.`);
    const { count } = await tx.bed.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("Someone else changed this bed. Reload and try again.");
    await recordAudit({ ...by(actor), action, outcome: "SUCCESS", entityType: "bed", entityId: id, patientId, branchId: bed.branchId }, tx);
    await announce(tx, "bed", bed.branchId, id);
  });
}

export async function setBedState(actor: Actor, id: string, state: string, version: number) {
  if (state !== "READY" && state !== "CLEANING" && state !== "OUT_OF_USE") throw new Invalid("Choose what the bed is now.");
  await changeBed(actor, id, version, `bed.${state.toLowerCase()}`, false, { state, ...(state === "OUT_OF_USE" ? { reservedForId: null, reservedUntil: null } : {}) });
}

/** Keeps a vacant bed for a patient, for a number of hours. */
export async function reserveBed(actor: Actor, id: string, input: { patientId: string; hours: number; version: number }) {
  const bed = uuid(id) ? await getDb().bed.findUnique({ where: { id }, select: { branchId: true, reservedForId: true, reservedUntil: true } }) : null;
  if (!bed) throw new Invalid("No such bed.");
  if (!uuid(input.patientId)) throw new Invalid("Choose the patient.");
  if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > 168) throw new Invalid("Reserve a bed for 1 to 168 hours.");
  const patient = await attendingPatient(actor, input.patientId);
  const now = new Date();
  if (isReserved(bed, now) && bed.reservedForId !== patient.id) throw new Invalid("This bed is already reserved.");
  await changeBed(actor, id, input.version, "bed.reserved", true, { reservedForId: patient.id, reservedUntil: new Date(now.getTime() + input.hours * 3_600_000) }, patient.id);
}

export const liftReservation = (actor: Actor, id: string, version: number) =>
  changeBed(actor, id, version, "bed.reservation_lifted", true, { reservedForId: null, reservedUntil: null });

/** True for roles that may put patients in beds at a branch, for showing the button. */
export const mayAdmit = (actor: Actor, branchId: string) => grantsFor(actor.grants, "admission", "create").some((g) => g.branchId === branchId);

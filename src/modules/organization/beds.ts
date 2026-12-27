/** Bed types, what each costs a day, and the beds themselves. */
import "server-only";

import { code, Invalid, text } from "@/modules/access/errors";
import { requireHospital, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

export async function listBedTypes(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "organisation", "create", hospitalId);
  return getDb().bedType.findMany({
    where: { hospitalId }, orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: { bedTypeCharges: { where: { isActive: true }, include: { service: { select: { code: true, name: true } } } }, _count: { select: { beds: { where: { isActive: true } } } } },
  });
}

export async function createBedType(actor: Actor, input: { hospitalId: string; code: string; name: string; isCritical: boolean }) {
  await requireHospital(actor, "organisation", "create", input.hospitalId);
  const data = { hospitalId: input.hospitalId, code: code(input.code), name: text(input.name, "Name"), isCritical: input.isCritical, createdById: actor.userId };
  return auditedChange(actor, { action: "bed_type.created", entityType: "bed_type" }, (tx) => tx.bedType.create({ data }));
}

async function changeableType(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().bedType.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("Choose a bed type.");
  await requireHospital(actor, "organisation", "update", row.hospitalId);
  return row;
}

export async function updateBedType(actor: Actor, id: string, input: { name: string; isCritical: boolean; isActive: boolean; version: number }) {
  await changeableType(actor, id);
  if (!input.isActive && await getDb().bed.count({ where: { bedTypeId: id, isActive: true } })) throw new Invalid("Beds of this type are still in use. Change or switch them off first.");
  const data = { name: text(input.name, "Name"), isCritical: input.isCritical, isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "bed_type.updated", entityType: "bed_type", fields: ["name", "isCritical", "isActive"] }, async (tx) => {
    const { count } = await tx.bedType.updateMany({ where: { id, version: input.version }, data });
    if (!count) throw new Invalid("Someone else changed this. Reload and try again.");
    return { id };
  });
}

/** A service charged for every day in a bed of this type. Days already charged stay as they were. */
export async function setBedCharge(actor: Actor, bedTypeId: string, serviceCode: string, isActive: boolean) {
  await changeableType(actor, bedTypeId);
  const service = await getDb().service.findUnique({ where: { code: serviceCode.trim().toUpperCase() }, select: { id: true, isActive: true } });
  if (!service || (isActive && !service.isActive)) throw new Invalid("No service in use has that code.");
  const key = { bedTypeId, serviceId: service.id };
  return auditedChange(actor, { action: isActive ? "bed_type.charge_added" : "bed_type.charge_removed", entityType: "bed_type_charge" }, (tx) => tx.bedTypeCharge.upsert({
    where: { bedTypeId_serviceId: key }, update: { isActive }, create: { ...key, isActive, createdById: actor.userId },
  }));
}

async function placeOfBeds(actor: Actor, branchId: string, action: "create" | "update") {
  const branch = uuid(branchId) ? await getDb().branch.findUnique({ where: { id: branchId }, select: { id: true, hospitalId: true } }) : null;
  if (!branch) throw new Invalid("Choose a branch.");
  await requireHospital(actor, "organisation", action, branch.hospitalId);
  return branch;
}

export async function listBeds(actor: Actor, branchId: string) {
  await placeOfBeds(actor, branchId, "create");
  const [beds, wards] = await Promise.all([
    getDb().bed.findMany({
      where: { branchId }, orderBy: [{ isActive: "desc" }, { location: { name: "asc" } }, { code: "asc" }], take: 1000,
      include: { location: { select: { name: true } }, bedType: { select: { name: true } }, _count: { select: { bedStays: { where: { toAt: null } } } } },
    }),
    getDb().location.findMany({ where: { branchId, isActive: true, type: { in: ["WARD", "ROOM"] } }, select: { id: true, name: true, type: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
  ]);
  return { beds: beds.map(({ _count, ...b }) => ({ ...b, occupied: _count.bedStays > 0 })), wards };
}

async function bedPlace(hospitalId: string, branchId: string, input: { locationId: string; bedTypeId: string }) {
  const [location, type] = await Promise.all([
    uuid(input.locationId) ? getDb().location.findFirst({ where: { id: input.locationId, branchId, isActive: true, type: { in: ["WARD", "ROOM"] } }, select: { id: true } }) : null,
    uuid(input.bedTypeId) ? getDb().bedType.findFirst({ where: { id: input.bedTypeId, hospitalId, isActive: true }, select: { id: true } }) : null,
  ]);
  if (!location) throw new Invalid("Choose a ward or room of this branch.");
  if (!type) throw new Invalid("Choose a bed type of this hospital.");
  return { locationId: location.id, bedTypeId: type.id };
}

export async function createBed(actor: Actor, input: { branchId: string; code: string; locationId: string; bedTypeId: string }) {
  const { hospitalId } = await placeOfBeds(actor, input.branchId, "create");
  const data = { ...await bedPlace(hospitalId, input.branchId, input), branchId: input.branchId, code: code(input.code), createdById: actor.userId };
  return auditedChange(actor, { action: "bed.created", entityType: "bed", branchId: input.branchId }, async (tx) => {
    const row = await tx.bed.create({ data });
    await announce(tx, "bed", input.branchId, row.id);
    return row;
  });
}

/** Moves a bed, changes its type, or switches it off. Never while someone is in it or it is kept for them. */
export async function updateBed(actor: Actor, id: string, input: { locationId: string; bedTypeId: string; isActive: boolean; version: number }) {
  const bed = uuid(id) ? await getDb().bed.findUnique({ where: { id } }) : null;
  if (!bed) throw new Invalid("No such bed.");
  const { hospitalId } = await placeOfBeds(actor, bed.branchId, "update");
  const place = await bedPlace(hospitalId, bed.branchId, input);
  return auditedChange(actor, { action: "bed.updated", entityType: "bed", branchId: bed.branchId, fields: ["locationId", "bedTypeId", "isActive"] }, async (tx) => {
    await lock(tx, `bed:${id}`);
    if (await tx.bedStay.count({ where: { bedId: id, toAt: null } })) throw new Invalid("A patient is in this bed. Move them first.");
    if (bed.reservedForId && (!bed.reservedUntil || bed.reservedUntil > new Date())) throw new Invalid("This bed is kept for a patient. Release it first.");
    const { count } = await tx.bed.updateMany({ where: { id, version: input.version }, data: { ...place, isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("Someone else changed this bed. Reload and try again.");
    await announce(tx, "bed", bed.branchId, id);
    return { id };
  });
}

/** For choosing a bed type on another screen. Names only; the caller has checked the hospital. */
export const bedTypeNames = (hospitalId: string) =>
  getDb().bedType.findMany({ where: { hospitalId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });

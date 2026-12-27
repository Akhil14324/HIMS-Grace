/** Diagnosis codes, medicines that clash, and who may prescribe restricted ones. */
import "server-only";

import type { InteractionLevel } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { authorize, hospitalsWith, requireHospital, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const PAGE = 50;

// ───── Diagnosis codes: one list for the installation ─────

export async function browseCodes(actor: Actor, q = "", requested = 1) {
  await authorize(actor, "catalogue", "create");
  const typed = q.trim().slice(0, 80);
  const where = typed ? { OR: [{ code: { startsWith: typed.toUpperCase() } }, { description: { contains: typed, mode: "insensitive" as const } }] } : {};
  const page = Math.max(1, Math.trunc(requested) || 1);
  const [total, rows] = await Promise.all([
    getDb().diagnosisCode.count({ where }), getDb().diagnosisCode.findMany({ where, orderBy: { code: "asc" }, skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
}

export async function addCode(actor: Actor, input: { code: string; description: string }) {
  await requirePermission(actor, "catalogue", "create", {});
  const value = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-/]{1,14}$/.test(value)) throw new Invalid("Code: 2 to 15 letters, digits, dots or dashes.");
  return auditedChange(actor, { action: "diagnosis_code.created", entityType: "diagnosis_code" }, (tx) =>
    tx.diagnosisCode.create({ data: { code: value, description: text(input.description, "Description", 200) } }));
}

export async function updateCode(actor: Actor, id: string, input: { description: string; isActive: boolean }) {
  await requirePermission(actor, "catalogue", "update", {});
  return auditedChange(actor, { action: "diagnosis_code.updated", entityType: "diagnosis_code", fields: ["description", "isActive"] }, (tx) =>
    tx.diagnosisCode.update({ where: { id }, data: { description: text(input.description, "Description", 200), isActive: input.isActive } }));
}

// ───── Medicines that clash: one list for the installation ─────

export const INTERACTION_LEVELS: Record<InteractionLevel, string> = {
  CONTRAINDICATED: "Must not be given together", MAJOR: "Serious", MODERATE: "Moderate", MINOR: "Minor",
};

export async function browseInteractions(actor: Actor, q = "", requested = 1) {
  await authorize(actor, "catalogue", "create");
  const typed = q.trim().toLowerCase().slice(0, 80);
  const where = typed ? { OR: [{ genericA: { contains: typed } }, { genericB: { contains: typed } }] } : {};
  const page = Math.max(1, Math.trunc(requested) || 1);
  const [total, rows] = await Promise.all([
    getDb().medicineInteraction.count({ where }), getDb().medicineInteraction.findMany({ where, orderBy: [{ genericA: "asc" }, { genericB: "asc" }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
}

const levelOf = (value: string) => {
  const level = (Object.keys(INTERACTION_LEVELS) as InteractionLevel[]).find((l) => l === value);
  if (!level) throw new Invalid("Choose how serious it is.");
  return level;
};

/** Stored in lower case and alphabetical order, so a pair is found whichever way it is asked. */
export async function addInteraction(actor: Actor, input: { a: string; b: string; level: string; note: string }) {
  await requirePermission(actor, "catalogue", "create", {});
  const [genericA, genericB] = [input.a, input.b].map((g) => text(g, "Generic name").toLowerCase().replace(/\s+/g, " ")).sort();
  if (genericA === genericB) throw new Invalid("Enter two different medicines.");
  const data = { genericA, genericB, level: levelOf(input.level), note: text(input.note, "What happens", 300), createdById: actor.userId };
  if (await getDb().medicineInteraction.count({ where: { genericA, genericB } })) throw new Invalid("That pair is already on the list. Change it there.");
  return auditedChange(actor, { action: "interaction.created", entityType: "medicine_interaction" }, (tx) => tx.medicineInteraction.create({ data }));
}

export async function updateInteraction(actor: Actor, id: string, input: { level: string; note: string; isActive: boolean; version: number }) {
  await requirePermission(actor, "catalogue", "update", {});
  const data = { level: levelOf(input.level), note: text(input.note, "What happens", 300), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "interaction.updated", entityType: "medicine_interaction", fields: ["level", "note", "isActive"] }, async (tx) => {
    const { count } = await tx.medicineInteraction.updateMany({ where: { id, version: input.version }, data });
    if (!count) throw new Invalid("Someone else changed this. Reload and try again.");
    return { id };
  });
}

// ───── Restricted medicines: each hospital names its own doctors ─────

const doctorsOf = (hospitalIds: string[]) => ({ status: "ACTIVE" as const, userRoles: { some: { revokedAt: null, role: { code: "DOCTOR" }, branch: { hospitalId: { in: hospitalIds } } } } });

export async function restrictedMedicines(actor: Actor) {
  const hospitals = await hospitalsWith(actor, "catalogue", "update");
  await authorize(actor, "catalogue", "update");
  const user = doctorsOf(hospitals.map((h) => h.id));
  const [items, doctors] = await Promise.all([
    getDb().item.findMany({
      where: { isRestricted: true, isActive: true }, orderBy: { name: "asc" }, take: 200,
      select: { id: true, code: true, name: true, restrictedPrescribers: { where: { isActive: true, user }, select: { id: true, user: { select: { id: true, name: true, employeeId: true } } } } },
    }),
    getDb().user.findMany({ where: user, select: { id: true, name: true, employeeId: true }, orderBy: { name: "asc" }, take: 500 }),
  ]);
  return { items, doctors };
}

export async function setPrescriber(actor: Actor, input: { itemId: string; userId: string; allowed: boolean }) {
  const place = uuid(input.userId) ? await getDb().userRole.findFirst({
    where: { userId: input.userId, revokedAt: null, role: { code: "DOCTOR" }, branch: { hospitalId: { in: (await hospitalsWith(actor, "catalogue", "update")).map((h) => h.id) } } },
    select: { branch: { select: { hospitalId: true } } },
  }) : null;
  await requireHospital(actor, "catalogue", "update", place?.branch?.hospitalId ?? "");
  if (!uuid(input.itemId) || !(await getDb().item.count({ where: { id: input.itemId, isRestricted: true } }))) throw new Invalid("That medicine is not restricted.");
  const key = { itemId: input.itemId, userId: input.userId };
  return auditedChange(actor, { action: input.allowed ? "prescriber.allowed" : "prescriber.removed", entityType: "restricted_prescriber" }, (tx) => tx.restrictedPrescriber.upsert({
    where: { itemId_userId: key }, update: { isActive: input.allowed }, create: { ...key, isActive: input.allowed, createdById: actor.userId },
  }));
}

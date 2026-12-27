/**
 * Visits and encounters. A Visit ID is one attendance; an Encounter ID is one clinical
 * interaction within it. What was found and prescribed there belongs to the consultation,
 * prescribing and vitals modules.
 */
import "server-only";

import type { ConsultationKind, EncounterStatus, Prisma, VisitType } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { encounterWhere, placeWhere, visitWhere } from "@/modules/access/policy";
import { auditDenied, authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { patientLabels } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

import * as repository from "./repository";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

const viewed = (actor: Actor, entityType: string, patientId: string, results: number) =>
  recordAudit({
    action: `${entityType}.list`, outcome: "SUCCESS", entityType, patientId,
    ...by(actor), metadata: { results, emergency: actor.emergencyPatientIds.includes(patientId) },
  });

/** For rules that must not act while a patient is being seen. Returns no patient data. */
export const hasOpenVisit = (patientId: string) => repository.hasOpenVisit(patientId);

export async function listVisits(actor: Actor, patientId: string) {
  const visits = await repository.visitsScoped(await authorize(actor, "visit", "read"), patientId);
  await viewed(actor, "visit", patientId, visits.length);
  return visits;
}

export async function listEncounters(actor: Actor, patientId: string) {
  const encounters = await repository.encountersScoped(await authorize(actor, "encounter", "read"), patientId);
  await viewed(actor, "encounter", patientId, encounters.length);
  return encounters;
}

/** The visit and, for those who may read them, its encounters. Null when out of reach. */
export async function getVisit(actor: Actor, id: string) {
  const access = await authorize(actor, "visit", "read");
  const visit = uuid(id)
    ? await getDb().visit.findFirst({ where: { AND: [{ id }, visitWhere(access)] }, select: repository.visitDetail })
    : null;
  if (!visit) {
    if (uuid(id) && await getDb().visit.count({ where: { id } })) await auditDenied(actor, "visit", "read");
    return null;
  }
  const encounters = permits(actor, "encounter", "read")
    ? await getDb().encounter.findMany({
      where: { AND: [{ visitId: id }, encounterWhere(await authorize(actor, "encounter", "read"))] },
      select: repository.encounterDetail, orderBy: { createdAt: "asc" },
    })
    : null;
  await recordAudit({ ...by(actor), action: "visit.view", outcome: "SUCCESS", entityType: "visit", entityId: id, patientId: visit.patientId });
  const patient = (await patientLabels(actor, [visit.patientId])).get(visit.patientId) ?? null;
  return { ...visit, patient, encounters };
}

export async function getEncounter(actor: Actor, id: string) {
  const access = await authorize(actor, "encounter", "read");
  const encounter = uuid(id)
    ? await getDb().encounter.findFirst({ where: { AND: [{ id }, encounterWhere(access)] }, select: repository.encounterDetail })
    : null;
  if (!encounter) {
    if (uuid(id) && await getDb().encounter.count({ where: { id } })) await auditDenied(actor, "encounter", "read");
    return null;
  }
  const events = await getDb().encounterEvent.findMany({ where: { encounterId: id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
  const actors = await getDb().user.findMany({ where: { id: { in: events.map((e) => e.actorId) } }, select: { id: true, name: true } });
  await recordAudit({ ...by(actor), action: "encounter.view", outcome: "SUCCESS", entityType: "encounter", entityId: id, patientId: encounter.patientId });
  const patient = (await patientLabels(actor, [encounter.patientId])).get(encounter.patientId) ?? null;
  return { ...encounter, patient, events: events.map((e) => ({ ...e, by: actors.find((a) => a.id === e.actorId)?.name ?? "—" })) };
}

/** A department's work for a period: what arrived then, and anything still unfinished. */
export async function listDepartmentEncounters(actor: Actor, input: { branchId: string; from: Date; to: Date; mine?: boolean }) {
  const access = await authorize(actor, "encounter", "read");
  const rows = await getDb().encounter.findMany({
    where: { AND: [
      encounterWhere(access), placeWhere(access) as Prisma.EncounterWhereInput,
      { branchId: input.branchId },
      { OR: [{ createdAt: { gte: input.from, lt: input.to } }, { status: "IN_PROGRESS" }] },
      input.mine ? { providerId: actor.userId } : {},
    ] },
    select: repository.encounterDetail, orderBy: { createdAt: "asc" }, take: 200,
  });
  await recordAudit({ ...by(actor), action: "encounter.list", outcome: "SUCCESS", entityType: "encounter", metadata: { results: rows.length } });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null }));
}

/** How many of the caller's outpatient visits started in a period, for the dashboard. */
export async function countVisits(actor: Actor, branchId: string, type: VisitType, from: Date, to: Date) {
  const access = await authorize(actor, "visit", "read");
  return getDb().visit.count({ where: { AND: [
    visitWhere(access), { branchId, type, status: { not: "CANCELLED" }, startedAt: { gte: from, lt: to } },
  ] } });
}

// ───── Changes. The caller supplies the transaction so that queue and appointment move with them. ─────

async function nextNumber(tx: Prisma.TransactionClient, prefix: "V" | "E", at: Date) {
  const [{ n }] = prefix === "V"
    ? await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('visit_number_seq') AS n`
    : await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('encounter_number_seq') AS n`;
  return `${prefix}${String(at.getUTCFullYear()).slice(2)}-${String(n).padStart(7, "0")}`;
}

async function createEncounter(
  tx: Prisma.TransactionClient, actorId: string,
  input: { visitId: string; patientId: string; branchId: string; departmentId: string; providerId: string | null; startedAt?: Date; consultationKind?: ConsultationKind | null },
  status: "PLANNED" | "IN_PROGRESS" = "PLANNED",
  note?: string,
) {
  const encounter = await tx.encounter.create({
    data: { ...input, encounterNumber: await nextNumber(tx, "E", new Date()), status, createdById: actorId },
    select: { id: true, encounterNumber: true },
  });
  await tx.encounterEvent.create({ data: { encounterId: encounter.id, actorId, toStatus: status, note } });
  return encounter;
}

// ───── Encounters another module plans ahead, such as a surgery. `note` in the history says whose they are. ─────

export interface PlannedAhead {
  visitId: string;
  patientId: string;
  branchId: string;
  departmentId: string;
  providerId: string | null;
  /** When it will happen. The department keeps the patient under its care until then. */
  startedAt: Date;
}

/** The department's planned encounter of this kind in the visit, moved to the given time, or a new one. */
export async function planAhead(tx: Prisma.TransactionClient, actor: Actor, input: PlannedAhead, note: string) {
  const planned = await tx.encounter.findFirst({
    where: { visitId: input.visitId, departmentId: input.departmentId, status: "PLANNED", events: { some: { note } } }, select: { id: true },
  });
  if (planned) return tx.encounter.update({ where: { id: planned.id }, data: { startedAt: input.startedAt, updatedById: actor.userId, version: { increment: 1 } }, select: { id: true } });
  const encounter = await createEncounter(tx, actor.userId, input, "PLANNED", note);
  await recordAudit({
    ...by(actor), action: "encounter.planned", outcome: "SUCCESS", entityType: "encounter", entityId: encounter.id,
    patientId: input.patientId, branchId: input.branchId,
  }, tx);
  return encounter;
}

/**
 * Starts, or ends, every open encounter of this kind in the visit. One that never started is
 * cancelled; while the patient is admitted, one that did stays open until the discharge.
 */
export async function moveEncounters(tx: Prisma.TransactionClient, actor: Actor, visitId: string, note: string, to: "start" | "end") {
  const admitted = await tx.admission.count({ where: { visitId, status: "ADMITTED" } }) > 0;
  const open = await tx.encounter.findMany({ where: { visitId, status: { in: to === "start" || admitted ? ["PLANNED"] : ["PLANNED", "IN_PROGRESS"] }, events: { some: { note } } } });
  for (const encounter of open) {
    await changeEncounter(tx, actor, encounter, to === "start" ? "IN_PROGRESS" : encounter.status === "PLANNED" ? "CANCELLED" : "COMPLETED");
  }
}

export interface Arrival {
  patientId: string;
  branchId: string;
  departmentId: string;
  providerId: string | null;
  type: VisitType;
  appointmentId: string | null;
  /** The start of today where the branch is. */
  since: Date;
  consultationKind?: ConsultationKind | null;
  /** What the counter asked. A visit already open today takes over what is given here. */
  about?: VisitDetails;
}

export interface VisitDetails {
  caseType?: string;
  reason?: string | null;
  origin?: string | null;
  referrerId?: string | null;
  isConfidential?: boolean;
}

/**
 * Today's open visit of this kind, or a new one, with a planned encounter for the department.
 * The planned encounter is what opens the patient to that department's clinicians. The caller
 * has checked the permission to create a visit and holds the patient's lock.
 */
export async function recordArrival(tx: Prisma.TransactionClient, actor: Actor, input: Arrival) {
  const { since, appointmentId, type, consultationKind, about = {}, ...place } = input;
  // Only what was filled in, so that a second arrival does not empty the first one's answers.
  const details = Object.fromEntries(Object.entries(about).filter(([, value]) => value));
  const open = await tx.visit.findFirst({
    where: { patientId: place.patientId, branchId: place.branchId, type, status: "OPEN", startedAt: { gte: since } },
    select: { id: true, visitNumber: true }, orderBy: { startedAt: "desc" },
  });
  if (open && Object.keys(details).length) {
    await tx.visit.update({ where: { id: open.id }, data: { ...details, version: { increment: 1 }, updatedById: actor.userId } });
  }
  const visit = open ?? await tx.visit.create({
    data: {
      ...place, ...details, type, appointmentId, walkIn: !appointmentId,
      visitNumber: await nextNumber(tx, "V", new Date()), createdById: actor.userId,
    },
    select: { id: true, visitNumber: true },
  });
  if (!open) {
    await recordAudit({
      ...by(actor), action: "visit.created", outcome: "SUCCESS", entityType: "visit", entityId: visit.id,
      patientId: place.patientId, branchId: place.branchId,
    }, tx);
  }
  const encounter = await createEncounter(tx, actor.userId, { visitId: visit.id, ...place, consultationKind });
  await recordAudit({
    ...by(actor), action: "encounter.planned", outcome: "SUCCESS", entityType: "encounter", entityId: encounter.id,
    patientId: place.patientId, branchId: place.branchId,
  }, tx);
  return { visit, encounter };
}

// ───── In-patients. The inpatient module has checked the permission and holds the admission's lock. ─────

interface InpatientVisit { id: string; patientId: string; branchId: string }

/**
 * The department's encounter under way in an in-patient visit, or a new one. While it lasts, the
 * department's doctors and nurses, and the doctor named, may open the patient.
 */
export async function joinDepartment(tx: Prisma.TransactionClient, actor: Actor, visit: InpatientVisit, departmentId: string, providerId: string | null) {
  const current = await tx.encounter.findFirst({
    where: { visitId: visit.id, departmentId, status: "IN_PROGRESS" }, select: { id: true, encounterNumber: true, providerId: true }, orderBy: { startedAt: "asc" },
  });
  if (current) return current;
  const encounter = await createEncounter(tx, actor.userId, { visitId: visit.id, patientId: visit.patientId, branchId: visit.branchId, departmentId, providerId }, "IN_PROGRESS");
  await recordAudit({
    ...by(actor), action: "encounter.in_progress", outcome: "SUCCESS", entityType: "encounter", entityId: encounter.id, patientId: visit.patientId, branchId: visit.branchId,
  }, tx);
  return { ...encounter, providerId };
}

/** A visit for an admission, under way from the start with its main doctor. */
export async function openInpatientVisit(
  tx: Prisma.TransactionClient, actor: Actor, input: { patientId: string; branchId: string; departmentId: string; providerId: string },
) {
  const visit = await tx.visit.create({
    data: { ...input, type: "INPATIENT", walkIn: true, visitNumber: await nextNumber(tx, "V", new Date()), createdById: actor.userId },
    select: { id: true, visitNumber: true, patientId: true, branchId: true },
  });
  await recordAudit({
    ...by(actor), action: "visit.created", outcome: "SUCCESS", entityType: "visit", entityId: visit.id, patientId: input.patientId, branchId: input.branchId,
  }, tx);
  return { visit, encounter: await joinDepartment(tx, actor, visit, input.departmentId, input.providerId) };
}

/** Puts an in-patient visit under another doctor. Departments already caring for the patient go on doing so. */
export async function changeInpatientDoctor(
  tx: Prisma.TransactionClient, actor: Actor, visit: InpatientVisit, to: { departmentId: string; providerId: string }, note: string,
) {
  const encounter = await joinDepartment(tx, actor, visit, to.departmentId, to.providerId);
  if (encounter.providerId !== to.providerId) {
    await tx.encounter.update({ where: { id: encounter.id }, data: { providerId: to.providerId, version: { increment: 1 }, updatedById: actor.userId } });
    await tx.encounterEvent.create({ data: { encounterId: encounter.id, actorId: actor.userId, fromStatus: "IN_PROGRESS", toStatus: "IN_PROGRESS", note } });
  }
  await tx.visit.update({ where: { id: visit.id }, data: { ...to, version: { increment: 1 }, updatedById: actor.userId } });
  return encounter;
}

export const setCaseType = (tx: Prisma.TransactionClient, actor: Actor, visitId: string, caseType: "GENERAL" | "MEDICO_LEGAL") =>
  tx.visit.update({ where: { id: visitId }, data: { caseType, version: { increment: 1 }, updatedById: actor.userId } });

/** An admitted patient's care ends by discharge, and changes doctor on the admission, never from the encounter. */
async function refuseWhileAdmitted(tx: Prisma.TransactionClient, encounterId: string, message: string) {
  if (await tx.encounter.count({ where: { id: encounterId, visit: { admission: { status: "ADMITTED" } } } })) throw new Invalid(message);
}

/** An encounter the caller may change this way, in their own department or assigned to them. */
export async function writableEncounter(actor: Actor, id: string, action: "update" | "approve") {
  const access = await authorize(actor, "encounter", action);
  const encounter = uuid(id)
    ? await getDb().encounter.findFirst({
      where: { AND: [{ id }, placeWhere(access) as Prisma.EncounterWhereInput] }, select: repository.encounterDetail,
    })
    : null;
  if (!encounter) {
    await auditDenied(actor, "encounter", action);
    throw new Invalid("No such encounter in your department.");
  }
  await requirePermission(actor, "encounter", action, {
    branchId: encounter.branchId, departmentId: encounter.departmentId, patientId: encounter.patientId,
  });
  return encounter;
}

const ALLOWED: Record<EncounterStatus, EncounterStatus[]> = {
  PLANNED: ["IN_PROGRESS", "CANCELLED"], IN_PROGRESS: ["COMPLETED"], COMPLETED: [], CANCELLED: [],
};

export async function changeEncounter(
  tx: Prisma.TransactionClient, actor: Actor,
  current: { id: string; status: EncounterStatus; version: number; patientId: string; branchId: string; providerId: string | null },
  to: EncounterStatus,
  note?: string,
) {
  if (!ALLOWED[current.status].includes(to)) {
    throw new Invalid(current.status === "COMPLETED" || current.status === "CANCELLED"
      ? "This encounter is closed and cannot be changed."
      : "That step is not possible for this encounter.");
  }
  if (to === "COMPLETED") await refuseWhileAdmitted(tx, current.id, "This patient is admitted. The encounter ends with the discharge.");
  const now = new Date();
  const { count } = await tx.encounter.updateMany({
    where: { id: current.id, version: current.version },
    data: {
      status: to, version: { increment: 1 }, updatedById: actor.userId,
      // While planned, the start time is when the patient arrived; the history keeps it.
      ...(to === "IN_PROGRESS" ? { startedAt: now, providerId: current.providerId ?? actor.userId } : { endedAt: now }),
    },
  });
  if (!count) throw new Invalid("Someone else changed this encounter. Reload and try again.");
  await tx.encounterEvent.create({ data: { encounterId: current.id, actorId: actor.userId, fromStatus: current.status, toStatus: to, note } });
  await recordAudit({
    ...by(actor), action: `encounter.${to.toLowerCase()}`, outcome: "SUCCESS", entityType: "encounter",
    entityId: current.id, patientId: current.patientId, branchId: current.branchId,
  }, tx);
}

/** Makes the caller the encounter's doctor. The caller has checked that they may run it. */
export async function reassignEncounter(
  tx: Prisma.TransactionClient, actor: Actor,
  current: { id: string; status: EncounterStatus; version: number; patientId: string; branchId: string },
  note: string,
) {
  if (current.status === "COMPLETED" || current.status === "CANCELLED") throw new Invalid("This encounter is closed and cannot be changed.");
  await refuseWhileAdmitted(tx, current.id, "This patient is admitted. Change the doctor on the admission.");
  const { count } = await tx.encounter.updateMany({
    where: { id: current.id, version: current.version },
    data: { providerId: actor.userId, version: { increment: 1 }, updatedById: actor.userId },
  });
  if (!count) throw new Invalid("Someone else changed this encounter. Reload and try again.");
  await tx.encounterEvent.create({ data: {
    encounterId: current.id, actorId: actor.userId, fromStatus: current.status, toStatus: current.status, note,
  } });
  await recordAudit({
    ...by(actor), action: "encounter.taken_over", outcome: "SUCCESS", entityType: "encounter",
    entityId: current.id, patientId: current.patientId, branchId: current.branchId,
  }, tx);
}

/** Plans an encounter in an open visit. The caller has checked that this person may, and holds the patient's lock. */
export async function planEncounter(
  tx: Prisma.TransactionClient, actor: Actor,
  input: { visitId: string; patientId: string; branchId: string; departmentId: string; providerId: string | null },
) {
  const created = await createEncounter(tx, actor.userId, input);
  await recordAudit({
    ...by(actor), action: "encounter.planned", outcome: "SUCCESS", entityType: "encounter", entityId: created.id,
    patientId: input.patientId, branchId: input.branchId,
  }, tx);
  return created;
}

/** A further interaction within an open visit, in one of the caller's own departments. */
export async function addEncounter(actor: Actor, visitId: string, departmentId: string) {
  const access = await authorize(actor, "encounter", "create");
  const own = [...new Set(access.grants.flatMap((g) => (g.departmentId ? [g.departmentId] : [])))];
  const visit = uuid(visitId)
    ? await getDb().visit.findFirst({
      where: { AND: [{ id: visitId }, visitWhere(await authorize(actor, "visit", "read"))] },
      select: { id: true, patientId: true, branchId: true, status: true },
    })
    : null;
  if (!visit) throw new Invalid("No such visit.");
  if (visit.status !== "OPEN") throw new Invalid("This visit has ended.");
  // Sending a patient to another department is a referral (modules/referrals).
  const department = own.includes(departmentId)
    ? await getDb().department.findFirst({ where: { id: departmentId, branchId: visit.branchId, isActive: true }, select: { id: true } })
    : null;
  if (!department) throw new Invalid("Choose one of your own departments in this branch.");
  await requirePermission(actor, "encounter", "create", { branchId: visit.branchId, departmentId, patientId: visit.patientId });
  const doctor = access.grants.some((g) => g.role === "DOCTOR");
  return getDb().$transaction((tx) => planEncounter(tx, actor, {
    visitId: visit.id, patientId: visit.patientId, branchId: visit.branchId, departmentId, providerId: doctor ? actor.userId : null,
  }));
}

/** Ends a visit when nothing in it is still waiting or under way. */
export async function endVisit(tx: Prisma.TransactionClient, actor: Actor, visitId: string): Promise<boolean> {
  const encounters = await tx.encounter.findMany({ where: { visitId }, select: { status: true } });
  if (encounters.some((e) => e.status === "PLANNED" || e.status === "IN_PROGRESS")) return false;
  if (await tx.admission.count({ where: { visitId, status: "ADMITTED" } })) return false;
  const status = encounters.some((e) => e.status === "COMPLETED") ? "CLOSED" : "CANCELLED";
  const visit = await tx.visit.findUniqueOrThrow({ where: { id: visitId }, select: { status: true, patientId: true, branchId: true } });
  if (visit.status !== "OPEN") return false;
  await tx.visit.update({ where: { id: visitId }, data: { status, endedAt: new Date(), version: { increment: 1 }, updatedById: actor.userId } });
  await recordAudit({
    ...by(actor), action: status === "CLOSED" ? "visit.completed" : "visit.cancelled", outcome: "SUCCESS", entityType: "visit",
    entityId: visitId, patientId: visit.patientId, branchId: visit.branchId,
  }, tx);
  return true;
}

/** Opens an ended in-patient visit again, when its discharge is undone. A completed encounter stays closed; `joinDepartment` starts a new one. */
export async function reopenVisit(tx: Prisma.TransactionClient, actor: Actor, visit: InpatientVisit) {
  await tx.visit.update({ where: { id: visit.id }, data: { status: "OPEN", endedAt: null, version: { increment: 1 }, updatedById: actor.userId } });
  await recordAudit({ ...by(actor), action: "visit.reopened", outcome: "SUCCESS", entityType: "visit", entityId: visit.id, patientId: visit.patientId, branchId: visit.branchId }, tx);
}

export async function completeVisit(actor: Actor, id: string, reason?: string) {
  const access = await authorize(actor, "visit", "update");
  const visit = uuid(id)
    ? await getDb().visit.findFirst({ where: { AND: [{ id }, visitWhere(access)] }, select: { id: true, patientId: true, branchId: true, status: true } })
    : null;
  if (!visit) throw new Invalid("No such visit.");
  await requirePermission(actor, "visit", "update", { branchId: visit.branchId, patientId: visit.patientId });
  if (visit.status !== "OPEN") throw new Invalid("This visit has already ended.");
  await getDb().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attend:" + visit.patientId}))`;
    if (!(await endVisit(tx, actor, visit.id))) throw new Invalid("An encounter in this visit is still waiting or under way.");
    if (reason) await tx.visit.update({ where: { id: visit.id }, data: { closeReason: reason } });
  });
}

/**
 * Visits whose notes, readings and medicines the caller may read. It needs both permissions: a
 * radiologist opens the encounter that asked for a scan, but not the note.
 */
export async function clinicalVisits(actor: Actor): Promise<Prisma.VisitWhereInput> {
  await authorize(actor, "clinical-history", "read");
  return visitWhere(await authorize(actor, "encounter", "read"));
}

/** For another module acting from an encounter: only where it is, and only if the caller may read it. */
export async function encounterInReach(actor: Actor, id: string) {
  const access = await authorize(actor, "encounter", "read");
  if (!uuid(id)) return null;
  return getDb().encounter.findFirst({
    where: { AND: [{ id }, encounterWhere(access)] },
    select: { id: true, visitId: true, patientId: true, branchId: true, departmentId: true, status: true, visit: { select: { type: true } } },
  });
}

/** For a counter: a visit in the caller's reach, and its latest encounter that was not cancelled. */
export async function visitInReach(actor: Actor, id: string) {
  const access = await authorize(actor, "visit", "read");
  if (!uuid(id)) return null;
  const visit = await getDb().visit.findFirst({
    where: { AND: [{ id }, visitWhere(access)] },
    select: {
      id: true, patientId: true, branchId: true, type: true, status: true,
      encounters: { where: { status: { not: "CANCELLED" } }, select: { id: true, departmentId: true, providerId: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  return visit && { ...visit, encounter: visit.encounters[0] ?? null };
}

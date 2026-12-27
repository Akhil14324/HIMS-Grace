/**
 * Arrival and the department queues. It also moves a consultation along, because the encounter,
 * the queue place and the appointment have to change together.
 */
import "server-only";

import type { ConsultationKind, Prisma, Priority } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { placeWhere } from "@/modules/access/policy";
import { auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { departmentAt, requireDoctor } from "@/modules/appointments/availability";
import { localParts, UPCOMING, zonedTime } from "@/modules/appointments/policy";
import { moveAppointment, writableAppointment } from "@/modules/appointments/service";
import { recordAudit } from "@/modules/audit/service";
import { openAccount } from "@/modules/billing/accounts";
import { chargeConsultation, unchargeConsultation } from "@/modules/billing/consultation";
import { consultationPaid, consultationsPaid } from "@/modules/billing/gates";
import { setPayer } from "@/modules/billing/service";
import { changeEncounter, endVisit, reassignEncounter, recordArrival, writableEncounter, type Arrival, type VisitDetails } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { attendingPatient, patientLabels } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

import { ACTIVE, step, token } from "./policy";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const lock = (tx: Prisma.TransactionClient, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

/** Today where the branch is. The queue date is that calendar day. */
function todayIn(timeZone: string) {
  const { date } = localParts(new Date(), timeZone);
  return { date, queueDate: new Date(`${date}T00:00:00Z`), since: zonedTime(date, 0, timeZone) };
}

const entryRow = {
  id: true, visitId: true, patientId: true, branchId: true, departmentId: true, providerId: true, appointmentId: true,
  encounterId: true, queueDate: true, tokenNumber: true, tokenPrefix: true, status: true, priority: true,
  createdAt: true, calledAt: true, completedAt: true, version: true,
  department: { select: { name: true, branch: { select: { name: true, timezone: true } } } },
  provider: { select: { name: true } },
  visit: { select: { visitNumber: true } },
} satisfies Prisma.QueueEntrySelect;
type Entry = Prisma.QueueEntryGetPayload<{ select: typeof entryRow }>;

export interface Ticket {
  entryId: string;
  visitId: string;
  encounterId: string | null;
  token: string;
  visitNumber: string;
  /** True when the patient was already in the queue: nothing new was made. */
  already: boolean;
}

const ticket = (e: Entry, already: boolean): Ticket =>
  ({ entryId: e.id, visitId: e.visitId, encounterId: e.encounterId, token: token(e), visitNumber: e.visit.visitNumber, already });

async function issue(
  tx: Prisma.TransactionClient, actor: Actor,
  input: {
    visitId: string; encounterId: string; patientId: string; branchId: string; departmentId: string;
    providerId: string | null; appointmentId: string | null; queueDate: Date;
  },
) {
  await lock(tx, `token:${input.departmentId}:${input.queueDate.toISOString()}`);
  const setting = await tx.queueSetting.findUnique({ where: { departmentId: input.departmentId } });
  const department = await tx.department.findUniqueOrThrow({ where: { id: input.departmentId }, select: { code: true } });
  const last = await tx.queueEntry.aggregate({
    where: { branchId: input.branchId, departmentId: input.departmentId, queueDate: input.queueDate },
    _max: { tokenNumber: true },
  });
  const entry = await tx.queueEntry.create({
    data: {
      ...input,
      tokenPrefix: setting?.tokenPrefix ?? (department.code.replace(/[^A-Z0-9]/g, "").slice(0, 4) || "T"),
      tokenNumber: Math.max((last._max.tokenNumber ?? 0) + 1, setting?.startNumber ?? 1),
      createdById: actor.userId,
    },
    select: entryRow,
  });
  await recordAudit({
    ...by(actor), action: "queue.token_issued", outcome: "SUCCESS", entityType: "queue_entry", entityId: entry.id,
    patientId: input.patientId, branchId: input.branchId,
  }, tx);
  await announce(tx, "queue", input.branchId, entry.id);
  return entry;
}

/** What a counter records with the arrival. Without it, the visit is a plain one that the patient pays for. */
export interface ArrivalExtras {
  about?: VisitDetails;
  /** Chosen at the counter; otherwise worked out from earlier visits. */
  consultationKind?: ConsultationKind | null;
  /** An empty payerId means the patient pays. */
  payer?: { payerId: string; coverageId?: string | null };
}

/** The visit, its consultation charge and a token. */
async function arrive(tx: Prisma.TransactionClient, actor: Actor, input: Arrival & { queueDate: Date }, extras: ArrivalExtras) {
  const { queueDate, ...arrival } = input;
  const { patientId, branchId, departmentId, providerId, appointmentId } = arrival;
  const place = { patientId, branchId, departmentId, providerId, appointmentId };
  const about = { ...extras.about, caseType: extras.about?.caseType === "GENERAL" ? undefined : extras.about?.caseType };
  const { visit, encounter } = await recordArrival(tx, actor, { ...arrival, consultationKind: extras.consultationKind, about });
  if (extras.payer) {
    const account = await openAccount(tx, actor.userId, { ...visit, ...place });
    await setPayer(tx, actor, account.id, extras.payer);
  }
  if (place.providerId) await chargeConsultation(tx, actor.userId, encounter.id);
  return issue(tx, actor, { ...place, visitId: visit.id, encounterId: encounter.id, queueDate });
}

/** Arrival work whose permissions are checked, waiting for a transaction to run in. */
export type PlannedArrival = (tx: Prisma.TransactionClient) => Promise<Ticket>;

const activeToday = (tx: Prisma.TransactionClient, patientId: string, departmentId: string, queueDate: Date) =>
  tx.queueEntry.findFirst({ where: { patientId, departmentId, queueDate, status: { in: ACTIVE } }, select: entryRow });

/** Marks a booked patient as arrived: visit, planned encounter and token. Safe to repeat. */
export async function checkIn(actor: Actor, appointmentId: string): Promise<Ticket> {
  return getDb().$transaction(await planCheckIn(actor, appointmentId));
}

export async function planCheckIn(actor: Actor, appointmentId: string, extras: ArrivalExtras = {}): Promise<PlannedArrival> {
  const appointment = await writableAppointment(actor, appointmentId);
  await requirePermission(actor, "visit", "create", { branchId: appointment.branchId, patientId: appointment.patientId });
  const patient = await attendingPatient(actor, appointment.patientId);
  const { date, queueDate, since } = todayIn(appointment.department.branch.timezone);

  return async (tx) => {
    await lock(tx, "attend:" + patient.id);
    const current = await tx.appointment.findUniqueOrThrow({
      where: { id: appointment.id }, select: { id: true, status: true, version: true, scheduledStart: true },
    });
    const existing = await tx.queueEntry.findFirst({
      where: { appointmentId: current.id, status: { not: "CANCELLED" } }, select: entryRow,
    });
    if (existing) return ticket(existing, true);
    if (!UPCOMING.includes(current.status)) throw new Invalid("This appointment cannot be checked in.");
    if (localParts(current.scheduledStart, appointment.department.branch.timezone).date !== date) {
      throw new Invalid("Check in on the day of the appointment. Reschedule it if the patient came on another day.");
    }

    // Someone already queued as a walk-in keeps that token.
    let entry = await activeToday(tx, patient.id, appointment.departmentId, queueDate);
    const already = !!entry;
    // A patient holds one place per department, so an earlier booking has to leave the queue first.
    if (entry?.appointmentId) {
      throw new Invalid(`This patient is still in the queue with token ${token(entry)}. Check in this appointment after that one is completed or cancelled.`);
    }
    if (entry) {
      entry = await tx.queueEntry.update({
        where: { id: entry.id }, data: { appointmentId: current.id, updatedById: actor.userId }, select: entryRow,
      });
    } else if (!entry) {
      entry = await arrive(tx, actor, {
        patientId: patient.id, branchId: appointment.branchId, departmentId: appointment.departmentId,
        providerId: appointment.providerId, type: "OUTPATIENT", appointmentId: current.id, since, queueDate,
      }, extras);
    }
    await moveAppointment(tx, actor.userId, current, { status: "CHECKED_IN" });
    await recordAudit({
      ...by(actor), action: "appointment.checked_in", outcome: "SUCCESS", entityType: "appointment", entityId: current.id,
      patientId: patient.id, branchId: appointment.branchId,
    }, tx);
    return ticket(entry, already);
  };
}

export interface WalkIn {
  patientId: string;
  departmentId: string;
  providerId: string;
  type: string;
}

/** An arrival with no booking. Repeating it returns the same token. */
export async function walkIn(actor: Actor, input: WalkIn): Promise<Ticket> {
  return getDb().$transaction(await planWalkIn(actor, input));
}

export async function planWalkIn(actor: Actor, input: WalkIn, extras: ArrivalExtras = {}): Promise<PlannedArrival> {
  const department = await departmentAt(input.departmentId);
  await requirePermission(actor, "visit", "create", { branchId: department.branchId, patientId: input.patientId });
  const patient = await attendingPatient(actor, input.patientId);
  if (input.providerId) await requireDoctor(department.id, input.providerId);
  const type = input.type === "EMERGENCY" ? "EMERGENCY" : "OUTPATIENT";
  const { queueDate, since } = todayIn(department.branch.timezone);

  return async (tx) => {
    await lock(tx, "attend:" + patient.id);
    const existing = await activeToday(tx, patient.id, department.id, queueDate);
    if (existing) return ticket(existing, true);
    const booked = await tx.appointment.findFirst({
      where: {
        patientId: patient.id, departmentId: department.id, status: { in: UPCOMING },
        scheduledStart: { gte: since, lt: new Date(since.getTime() + 86_400_000) },
      },
      select: { number: true },
    });
    if (booked) throw new Invalid(`This patient has appointment ${booked.number} today. Check that in instead.`);
    return ticket(await arrive(tx, actor, {
      patientId: patient.id, branchId: department.branchId, departmentId: department.id, providerId: input.providerId || null, type,
      appointmentId: null, since, queueDate,
    }, extras), false);
  };
}

export interface QueueFilters {
  branchId: string;
  timeZone: string;
  departmentId?: string;
  providerId?: string;
  /** Include completed and cancelled places. */
  closed?: boolean;
}

/** Today's queue of a branch, most urgent and longest waiting first. */
export async function listQueue(actor: Actor, filters: QueueFilters) {
  const access = await authorize(actor, "visit", "read");
  const { queueDate } = todayIn(filters.timeZone);
  const rows = await getDb().queueEntry.findMany({
    where: { AND: [
      placeWhere(access) as Prisma.QueueEntryWhereInput,
      { branchId: filters.branchId, queueDate },
      filters.departmentId && uuid(filters.departmentId) ? { departmentId: filters.departmentId } : {},
      filters.providerId && uuid(filters.providerId) ? { providerId: filters.providerId } : {},
      filters.closed ? {} : { status: { in: ACTIVE } },
    ] },
    select: entryRow,
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: 300,
  });
  await recordAudit({ ...by(actor), action: "queue.list", outcome: "SUCCESS", entityType: "queue_entry", branchId: filters.branchId, metadata: { results: rows.length } });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  const paid = await consultationsPaid(rows.flatMap((r) => (r.encounterId && ["WAITING", "CALLED", "ON_HOLD"].includes(r.status) ? [r.encounterId] : [])));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null, paymentDue: paid.get(r.encounterId ?? "")?.paid === false }));
}

/** For a waiting-room screen: tokens only, nothing that identifies anyone. */
export async function waitingBoard(actor: Actor, departmentId: string) {
  const access = await authorize(actor, "visit", "read");
  const department = await departmentAt(departmentId);
  const rows = await getDb().queueEntry.findMany({
    where: { AND: [
      placeWhere(access) as Prisma.QueueEntryWhereInput,
      { departmentId, queueDate: todayIn(department.branch.timezone).queueDate, status: { in: ["WAITING", "CALLED", "IN_SERVICE"] } },
    ] },
    select: { tokenNumber: true, tokenPrefix: true, status: true },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  });
  const of = (status: string) => rows.filter((r) => r.status === status).map(token);
  return { department: department.name, called: of("CALLED"), inService: of("IN_SERVICE"), waiting: of("WAITING") };
}

export async function countWaiting(actor: Actor, branchId: string, timeZone: string) {
  const access = await authorize(actor, "visit", "read");
  return getDb().queueEntry.count({ where: { AND: [
    placeWhere(access) as Prisma.QueueEntryWhereInput,
    { branchId, queueDate: todayIn(timeZone).queueDate, status: { in: ["WAITING", "CALLED", "ON_HOLD"] } },
  ] } });
}

/** A queue place in the caller's reach that they may change this way. */
async function writableEntry(actor: Actor, id: string, resource: "queue" | "encounter") {
  const access = await authorize(actor, resource, "update");
  const entry = uuid(id)
    ? await getDb().queueEntry.findFirst({ where: { AND: [{ id }, placeWhere(access) as Prisma.QueueEntryWhereInput] }, select: entryRow })
    : null;
  if (!entry) {
    await auditDenied(actor, resource, "update");
    throw new Invalid("No such place in your queue.");
  }
  await requirePermission(actor, resource, "update", { branchId: entry.branchId, departmentId: entry.departmentId, patientId: entry.patientId });
  return entry;
}

async function updateEntry(
  tx: Prisma.TransactionClient, actor: Actor, entry: { id: string; version: number; patientId: string; branchId: string },
  data: Prisma.QueueEntryUncheckedUpdateManyInput, action: string,
) {
  const { count } = await tx.queueEntry.updateMany({
    where: { id: entry.id, version: entry.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId },
  });
  if (!count) throw new Invalid("Someone else changed this queue place. Reload and try again.");
  await recordAudit({
    ...by(actor), action, outcome: "SUCCESS", entityType: "queue_entry", entityId: entry.id,
    patientId: entry.patientId, branchId: entry.branchId,
  }, tx);
  await announce(tx, "queue", entry.branchId, entry.id);
}

export async function queueAction(actor: Actor, id: string, action: string, version: number, reason = "") {
  const chosen = step(action);
  if (!chosen) throw new Invalid("Unknown queue step.");
  const entry = await writableEntry(actor, id, "queue");
  if (!chosen.from.includes(entry.status)) throw new Invalid("That step is not possible now.");
  const why = chosen.to === "CANCELLED" ? text(reason, "Reason for cancelling", 300) : null;

  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + entry.patientId);
    await updateEntry(tx, actor, { ...entry, version }, {
      status: chosen.to,
      ...(chosen.to === "CALLED" ? { calledAt: new Date() } : {}),
      ...(why ? { completedAt: new Date(), cancelReason: why } : {}),
    }, `queue.${action}`);
    if (!why) return;
    // Leaving before being seen closes what arrival opened.
    if (entry.encounterId) {
      const encounter = await tx.encounter.findUniqueOrThrow({
        where: { id: entry.encounterId },
        select: { id: true, status: true, version: true, patientId: true, branchId: true, providerId: true },
      });
      if (encounter.status === "PLANNED") {
        await changeEncounter(tx, actor, encounter, "CANCELLED", why);
        await unchargeConsultation(tx, actor.userId, encounter.id);
      }
    }
    if (entry.appointmentId) {
      const appointment = await tx.appointment.findUniqueOrThrow({
        where: { id: entry.appointmentId }, select: { id: true, status: true, version: true, scheduledStart: true },
      });
      if (appointment.status === "CHECKED_IN") {
        await moveAppointment(tx, actor.userId, appointment, { status: "CANCELLED", note: why, data: { cancelReason: why } });
      }
    }
    await endVisit(tx, actor, entry.visitId);
  });
}

/** Calls the next patient of a department: by priority, then by arrival. */
export async function callNext(actor: Actor, departmentId: string, providerId = "") {
  const access = await authorize(actor, "queue", "update");
  const department = await departmentAt(departmentId);
  const { queueDate } = todayIn(department.branch.timezone);
  const waiting = await getDb().queueEntry.findMany({
    where: { AND: [
      placeWhere(access) as Prisma.QueueEntryWhereInput,
      { departmentId: department.id, queueDate, status: "WAITING" },
      providerId && uuid(providerId) ? { OR: [{ providerId }, { providerId: null }] } : {},
    ] },
    select: { id: true, version: true },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: 5,
  });
  for (const next of waiting) {
    try {
      await queueAction(actor, next.id, "call", next.version);
      const called = await getDb().queueEntry.findUniqueOrThrow({ where: { id: next.id }, select: { tokenNumber: true, tokenPrefix: true } });
      return token(called);
    } catch (error) {
      // Someone else called that one first: take the next.
      if (!(error instanceof Invalid)) throw error;
    }
  }
  throw new Invalid("Nobody is waiting.");
}

/** Only clinical staff: reception records arrival, not how urgent someone is. */
export async function setPriority(actor: Actor, id: string, priority: string, version: number) {
  if (!["ROUTINE", "URGENT", "EMERGENCY"].includes(priority)) throw new Invalid("Choose a priority.");
  const entry = await writableEntry(actor, id, "encounter");
  if (!ACTIVE.includes(entry.status)) throw new Invalid("This place has left the queue.");
  await getDb().$transaction((tx) =>
    updateEntry(tx, actor, { ...entry, version }, { priority: priority as Priority, prioritySetById: actor.userId }, "queue.priority_set"));
}

const consultationParts = async (tx: Prisma.TransactionClient, encounterId: string) => {
  const entry = await tx.queueEntry.findFirst({
    where: { encounterId, status: { in: ACTIVE } }, select: { id: true, version: true, patientId: true, branchId: true, appointmentId: true },
  });
  const appointment = entry?.appointmentId
    ? await tx.appointment.findUnique({ where: { id: entry.appointmentId }, select: { id: true, status: true, version: true, scheduledStart: true } })
    : null;
  return { entry, appointment };
};

/** Another doctor's encounter is run only after taking it over, so that the record names who saw the patient. */
export function mustBeMine(actor: Actor, encounter: { providerId: string | null; provider: { name: string } | null }) {
  if (encounter.providerId && encounter.providerId !== actor.userId) {
    throw new Invalid(`This encounter is assigned to ${encounter.provider?.name}. Take it over first.`);
  }
}

export async function takeOverEncounter(actor: Actor, encounterId: string, reason: string) {
  const encounter = await writableEncounter(actor, encounterId, "approve");
  if (!encounter.providerId || encounter.providerId === actor.userId) throw new Invalid("There is nothing to take over.");
  const why = text(reason, "Reason for taking over", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + encounter.patientId);
    await reassignEncounter(tx, actor, encounter, `Taken over from ${encounter.provider?.name}: ${why}`);
    const { entry } = await consultationParts(tx, encounter.id);
    if (entry) await updateEntry(tx, actor, entry, { providerId: actor.userId }, "queue.doctor_changed");
  });
}

export async function startConsultation(actor: Actor, encounterId: string) {
  const encounter = await writableEncounter(actor, encounterId, "approve");
  mustBeMine(actor, encounter);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + encounter.patientId);
    if (!(await consultationPaid(tx, encounter.id)).paid) {
      throw new Invalid("Payment due: the consultation fee is not paid. Send the patient to the billing counter, or ask for a due to be approved.");
    }
    await changeEncounter(tx, actor, encounter, "IN_PROGRESS");
    const { entry, appointment } = await consultationParts(tx, encounter.id);
    if (entry) {
      // The patient came for any doctor of the department, so the fee is known only now.
      if (!encounter.providerId) await chargeConsultation(tx, actor.userId, encounter.id);
      await updateEntry(tx, actor, entry, { status: "IN_SERVICE", providerId: encounter.providerId ?? actor.userId }, "queue.in_service");
    }
    if (appointment?.status === "CHECKED_IN") await moveAppointment(tx, actor.userId, appointment, { status: "IN_PROGRESS" });
  });
}

/**
 * Ends an encounter with its queue place, appointment and visit. The doctor's screen calls it through
 * the consultation module, which signs the note and issues the prescription in `first`, before the
 * encounter is frozen. Without `first` it only closes one left open from an earlier day.
 */
export async function completeConsultation(
  actor: Actor, encounterId: string, finishVisit: boolean, note?: string,
  first?: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const encounter = await writableEncounter(actor, encounterId, "approve");
  mustBeMine(actor, encounter);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + encounter.patientId);
    if (encounter.status === "IN_PROGRESS") await first?.(tx);
    await changeEncounter(tx, actor, encounter, "COMPLETED", note);
    const { entry, appointment } = await consultationParts(tx, encounter.id);
    if (entry) await updateEntry(tx, actor, entry, { status: "DONE", completedAt: new Date() }, "queue.completed");
    if (appointment?.status === "IN_PROGRESS") await moveAppointment(tx, actor.userId, appointment, { status: "COMPLETED" });
    if (finishVisit) await endVisit(tx, actor, encounter.visitId);
  });
}

/** Cancels an encounter that never started, with its queue place. */
export async function cancelEncounter(actor: Actor, encounterId: string, reason: string) {
  const encounter = await writableEncounter(actor, encounterId, "update");
  const why = text(reason, "Reason for cancelling", 300);
  const entry = await getDb().queueEntry.findFirst({
    where: { encounterId: encounter.id, status: { in: ACTIVE } }, select: { id: true, version: true },
  });
  if (entry) return queueAction(actor, entry.id, "cancel", entry.version, why);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + encounter.patientId);
    await changeEncounter(tx, actor, encounter, "CANCELLED", why);
    await unchargeConsultation(tx, actor.userId, encounter.id);
    await endVisit(tx, actor, encounter.visitId);
  });
}

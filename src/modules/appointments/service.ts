/** Booking, moving, confirming and cancelling appointments, and reading them. */
import "server-only";

import type { AppointmentStatus, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { placeWhere } from "@/modules/access/policy";
import { auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { attendingPatient, bookedPatientLabels, patientLabels } from "@/modules/patients/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";

import { departmentAt, requireDoctor, slotsFor } from "./availability";
import { addDays, BOOKING_DAYS_AHEAD, isDate, localParts, OCCUPYING, parseClock, UPCOMING, zonedTime } from "./policy";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

const row = {
  id: true, number: true, patientId: true, branchId: true, departmentId: true, providerId: true,
  scheduledStart: true, scheduledEnd: true, status: true, reason: true, cancelReason: true, followUpOfId: true, version: true,
  department: { select: { name: true, branch: { select: { name: true, timezone: true, hospitalId: true } } } },
  provider: { select: { name: true } },
} satisfies Prisma.AppointmentSelect;
export type AppointmentRow = Prisma.AppointmentGetPayload<{ select: typeof row }>;

export interface AppointmentFilters {
  branchId?: string;
  departmentId?: string;
  providerId?: string;
  status?: string;
  patientId?: string;
  from?: Date;
  to?: Date;
  newestFirst?: boolean;
}

/** Booked with this doctor, today or later, and not yet arrived. */
function awaited(actor: Actor, r: AppointmentRow) {
  const zone = r.department.branch.timezone;
  return r.providerId === actor.userId && UPCOMING.includes(r.status)
    && r.scheduledStart >= zonedTime(localParts(new Date(), zone).date, 0, zone);
}

/** `recordClosed` marks a name shown only because of the booking: there is no record to open yet. */
async function named(actor: Actor, rows: AppointmentRow[]) {
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  const booked = await bookedPatientLabels(actor, rows.filter((r) => !labels.has(r.patientId) && awaited(actor, r)).map((r) => r.patientId));
  return rows.map((r) => {
    const open = labels.get(r.patientId);
    const closed = !open && awaited(actor, r) ? booked.get(r.patientId) : undefined;
    return { ...r, patient: open ?? closed ?? null, recordClosed: !!closed };
  });
}

export async function listAppointments(actor: Actor, filters: AppointmentFilters = {}) {
  const access = await authorize(actor, "appointment", "read");
  const where: Prisma.AppointmentWhereInput = { AND: [
    placeWhere(access) as Prisma.AppointmentWhereInput,
    filters.branchId && uuid(filters.branchId) ? { branchId: filters.branchId } : {},
    filters.departmentId && uuid(filters.departmentId) ? { departmentId: filters.departmentId } : {},
    filters.providerId && uuid(filters.providerId) ? { providerId: filters.providerId } : {},
    filters.status && filters.status in STATUSES ? { status: filters.status as AppointmentStatus } : {},
    filters.patientId && uuid(filters.patientId)
      ? { OR: [{ patientId: filters.patientId }, { patient: { mergedIntoId: filters.patientId } }] } : {},
    filters.from ? { scheduledStart: { gte: filters.from } } : {},
    filters.to ? { scheduledStart: { lt: filters.to } } : {},
  ] };
  const rows = await getDb().appointment.findMany({
    where, select: row, orderBy: { scheduledStart: filters.newestFirst ? "desc" : "asc" }, take: 300,
  });
  await recordAudit({
    ...by(actor), action: "appointment.list", outcome: "SUCCESS", entityType: "appointment",
    patientId: filters.patientId && uuid(filters.patientId) ? filters.patientId : null, metadata: { results: rows.length },
  });
  return named(actor, rows);
}
const STATUSES: Record<AppointmentStatus, true> = {
  BOOKED: true, CONFIRMED: true, CHECKED_IN: true, IN_PROGRESS: true, COMPLETED: true, CANCELLED: true, NO_SHOW: true,
};

/** How many of the caller's appointments start in a period, for the dashboard. */
export async function countAppointments(actor: Actor, branchId: string, from: Date, to: Date) {
  const access = await authorize(actor, "appointment", "read");
  return getDb().appointment.count({ where: { AND: [
    placeWhere(access) as Prisma.AppointmentWhereInput,
    { branchId, scheduledStart: { gte: from, lt: to }, status: { not: "CANCELLED" } },
  ] } });
}

/**
 * Patients a doctor asked to see again who have not been booked since: from a week late to a month
 * ahead, soonest first. For Reception.
 */
export async function followUpsToBook(actor: Actor, branchId: string, timeZone: string) {
  await requirePermission(actor, "appointment", "create", { branchId });
  const today = localParts(new Date(), timeZone).date;
  const rows = await getDb().$queryRaw<{ encounterId: string; patientId: string; departmentId: string; department: string; doctorId: string; doctor: string; day: string; appointmentId: string | null }[]>`
    SELECT e."id" AS "encounterId", coalesce(p."mergedIntoId", p."id") AS "patientId", e."departmentId", d."name" AS department, e."providerId" AS "doctorId", u."name" AS doctor,
      to_char(e."followUpOn", 'YYYY-MM-DD') AS day, v."appointmentId"
    FROM "encounter" e JOIN "visit" v ON v."id" = e."visitId" JOIN "patient" p ON p."id" = e."patientId"
      JOIN "department" d ON d."id" = e."departmentId" JOIN "user" u ON u."id" = e."providerId"
    WHERE e."branchId" = ${branchId}::uuid AND e."status" = 'COMPLETED' AND p."status" NOT IN ('DECEASED', 'INACTIVE')
      AND e."followUpOn" BETWEEN ${addDays(today, -7)}::date AND ${addDays(today, 30)}::date
      AND NOT EXISTS (
        SELECT 1 FROM "appointment" a JOIN "patient" ap ON ap."id" = a."patientId"
        WHERE coalesce(ap."mergedIntoId", ap."id") = coalesce(p."mergedIntoId", p."id") AND a."departmentId" = e."departmentId"
          AND a."createdAt" >= e."startedAt" AND a."status" NOT IN ('CANCELLED', 'NO_SHOW'))
      AND NOT EXISTS (
        SELECT 1 FROM "encounter" later WHERE later."patientId" = e."patientId" AND later."departmentId" = e."departmentId"
          AND later."createdAt" > e."endedAt" AND later."status" <> 'CANCELLED')
    ORDER BY e."followUpOn", e."endedAt" LIMIT 50`;
  await recordAudit({ ...by(actor), action: "followup.list", outcome: "SUCCESS", entityType: "encounter", branchId, metadata: { results: rows.length } });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null, late: r.day < today, today }));
}

async function scoped(actor: Actor, id: string) {
  const access = await authorize(actor, "appointment", "read");
  return uuid(id)
    ? getDb().appointment.findFirst({ where: { AND: [{ id }, placeWhere(access) as Prisma.AppointmentWhereInput] }, select: row })
    : null;
}

/** The appointment with its history, or null when there is none or it is out of reach. */
export async function getAppointment(actor: Actor, id: string) {
  const appointment = await scoped(actor, id);
  if (!appointment) {
    if (uuid(id) && await getDb().appointment.count({ where: { id } })) await auditDenied(actor, "appointment", "read");
    return null;
  }
  const events = await getDb().appointmentEvent.findMany({ where: { appointmentId: id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
  const actors = await getDb().user.findMany({ where: { id: { in: events.map((e) => e.actorId) } }, select: { id: true, name: true } });
  await recordAudit({
    ...by(actor), action: "appointment.view", outcome: "SUCCESS", entityType: "appointment", entityId: id,
    patientId: appointment.patientId,
  });
  const [withPatient] = await named(actor, [appointment]);
  return { ...withPatient, events: events.map((e) => ({ ...e, by: actors.find((a) => a.id === e.actorId)?.name ?? "—" })) };
}

/** The appointment the caller may change in this way; refusals are audited. */
export async function writableAppointment(actor: Actor, id: string) {
  const appointment = await scoped(actor, id);
  if (!appointment) throw new Invalid("No such appointment.");
  await requirePermission(actor, "appointment", "update", { branchId: appointment.branchId, patientId: appointment.patientId });
  return appointment;
}

/** Changes an appointment once, if nobody else has since it was read, and keeps the history. */
export async function moveAppointment(
  tx: Prisma.TransactionClient, actorId: string, current: { id: string; status: AppointmentStatus; scheduledStart: Date; version: number },
  change: { status?: AppointmentStatus; data?: Prisma.AppointmentUncheckedUpdateManyInput; start?: Date; note?: string },
) {
  const { count } = await tx.appointment.updateMany({
    where: { id: current.id, version: current.version },
    data: { ...change.data, status: change.status, version: { increment: 1 }, updatedById: actorId },
  });
  if (!count) throw new Invalid("Someone else changed this appointment. Reload and try again.");
  await tx.appointmentEvent.create({ data: {
    appointmentId: current.id, actorId, fromStatus: current.status, toStatus: change.status ?? current.status,
    fromStart: change.start ? current.scheduledStart : null, toStart: change.start ?? current.scheduledStart, note: change.note,
  } });
}

const lock = (tx: Prisma.TransactionClient, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

/** The chosen time, if it is still free. Call with the doctor and patient locks held. */
async function chosenSlot(
  tx: Prisma.TransactionClient,
  input: { departmentId: string; timeZone: string; providerId: string; date: string; time: string; patientId: string; ignoreAppointmentId?: string },
) {
  const today = localParts(new Date(), input.timeZone).date;
  if (!isDate(input.date) || parseClock(input.time) === null) throw new Invalid("Choose a date and time.");
  if (input.date < today || input.date > addDays(today, BOOKING_DAYS_AHEAD)) {
    throw new Invalid(`Book between today and ${BOOKING_DAYS_AHEAD} days ahead.`);
  }
  const slot = (await slotsFor(input, tx)).find((s) => s.time === input.time);
  if (!slot) throw new Invalid("That time is not free. Choose another.");
  const clash = await tx.appointment.findFirst({
    where: {
      patientId: input.patientId, status: { in: OCCUPYING }, scheduledStart: { lt: slot.end }, scheduledEnd: { gt: slot.start },
      ...(input.ignoreAppointmentId ? { id: { not: input.ignoreAppointmentId } } : {}),
    },
    select: { number: true },
  });
  if (clash) throw new Invalid(`This patient already has appointment ${clash.number} at that time.`);
  return slot;
}

export interface Booking {
  patientId: string;
  departmentId: string;
  providerId: string;
  date: string;
  time: string;
  reason: string;
  followUpOfId: string;
  /** Made with the form. The same key books once. */
  requestKey: string;
}

export async function bookAppointment(actor: Actor, input: Booking): Promise<{ id: string; number: string }> {
  const department = await departmentAt(input.departmentId);
  await requirePermission(actor, "appointment", "create", { branchId: department.branchId, patientId: input.patientId });
  const patient = await attendingPatient(actor, input.patientId);
  await requireDoctor(department.id, input.providerId);
  const reason = text(input.reason, "Reason for the appointment", 300);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");

  return getDb().$transaction(async (tx) => {
    await lock(tx, "doctor:" + input.providerId);
    await lock(tx, "attend:" + patient.id);
    const already = await tx.appointment.findUnique({
      where: { requestKey: input.requestKey }, select: { id: true, number: true, createdById: true, patientId: true },
    });
    if (already) {
      if (already.createdById !== actor.userId || already.patientId !== patient.id) throw new Invalid("Reload the page and try again.");
      return { id: already.id, number: already.number };
    }
    let followUpOfId: string | null = null;
    if (input.followUpOfId) {
      const earlier = uuid(input.followUpOfId)
        ? await tx.appointment.findFirst({ where: { id: input.followUpOfId, patientId: patient.id }, select: { id: true } })
        : null;
      if (!earlier) throw new Invalid("A follow-up needs an earlier appointment of the same patient.");
      followUpOfId = earlier.id;
    }
    const slot = await chosenSlot(tx, {
      departmentId: department.id, timeZone: department.branch.timezone, providerId: input.providerId,
      date: input.date, time: input.time, patientId: patient.id,
    });
    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('appointment_number_seq') AS n`;
    const number = `A${input.date.slice(2, 4)}-${String(n).padStart(7, "0")}`;
    const created = await tx.appointment.create({
      data: {
        number, patientId: patient.id, branchId: department.branchId, departmentId: department.id, providerId: input.providerId,
        scheduledStart: slot.start, scheduledEnd: slot.end, reason, followUpOfId, requestKey: input.requestKey,
        createdById: actor.userId,
      },
      select: { id: true, number: true },
    });
    await tx.appointmentEvent.create({ data: { appointmentId: created.id, actorId: actor.userId, toStatus: "BOOKED", toStart: slot.start } });
    await recordAudit({
      ...by(actor), action: "appointment.booked", outcome: "SUCCESS", entityType: "appointment", entityId: created.id,
      patientId: patient.id, branchId: department.branchId,
    }, tx);
    return created;
  });
}

const audit = (actor: Actor, action: string, a: AppointmentRow, tx: Prisma.TransactionClient) => recordAudit({
  ...by(actor), action, outcome: "SUCCESS", entityType: "appointment", entityId: a.id, patientId: a.patientId, branchId: a.branchId,
}, tx);

const stillUpcoming = (a: AppointmentRow) => {
  if (!UPCOMING.includes(a.status)) throw new Invalid("Only an appointment that has not started can be changed this way.");
};

export async function rescheduleAppointment(actor: Actor, id: string, input: { providerId: string; date: string; time: string; version: number }) {
  const current = await writableAppointment(actor, id);
  stillUpcoming(current);
  await requireDoctor(current.departmentId, input.providerId);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "doctor:" + input.providerId);
    await lock(tx, "attend:" + current.patientId);
    const slot = await chosenSlot(tx, {
      departmentId: current.departmentId, timeZone: current.department.branch.timezone, providerId: input.providerId,
      date: input.date, time: input.time, patientId: current.patientId, ignoreAppointmentId: current.id,
    });
    await moveAppointment(tx, actor.userId, { ...current, version: input.version }, {
      // A new time has not been confirmed with the patient yet.
      status: "BOOKED", start: slot.start, note: "Rescheduled",
      data: { providerId: input.providerId, scheduledStart: slot.start, scheduledEnd: slot.end },
    });
    await audit(actor, "appointment.rescheduled", current, tx);
  });
}

export async function confirmAppointment(actor: Actor, id: string) {
  const current = await writableAppointment(actor, id);
  if (current.status !== "BOOKED") throw new Invalid("Only a scheduled appointment can be confirmed.");
  await getDb().$transaction(async (tx) => {
    await moveAppointment(tx, actor.userId, current, { status: "CONFIRMED" });
    await audit(actor, "appointment.confirmed", current, tx);
  });
}

export async function cancelAppointment(actor: Actor, id: string, reason: string) {
  const current = await writableAppointment(actor, id);
  stillUpcoming(current);
  const why = text(reason, "Reason for cancelling", 300);
  await getDb().$transaction(async (tx) => {
    await moveAppointment(tx, actor.userId, current, { status: "CANCELLED", note: why, data: { cancelReason: why } });
    await audit(actor, "appointment.cancelled", current, tx);
  });
}

export async function markNoShow(actor: Actor, id: string, note?: string) {
  const current = await writableAppointment(actor, id);
  stillUpcoming(current);
  if (current.scheduledStart > new Date()) throw new Invalid("The appointment time has not passed yet.");
  await getDb().$transaction(async (tx) => {
    await moveAppointment(tx, actor.userId, current, { status: "NO_SHOW", note });
    await audit(actor, "appointment.no_show", current, tx);
  });
}

/** Doctors of one department, for the rescheduling form. */
export const departmentDoctors = (departmentId: string) => doctorsIn([departmentId]);

/** Doctors' weekly sessions, leave, token rules and the free times that follow from them. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, permits, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { myBranches, openDepartment, openDepartments } from "@/modules/organization/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";

import { addDays, freeSlots, isDate, OCCUPYING, parseClock, weekdayOf, zonedTime, type Slot } from "./policy";

const by = (actor: Actor) => ({ userId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });

/** The caller's branches and their departments and doctors, for filters and forms. */
export async function bookingChoices(actor: Actor) {
  const branches = await myBranches(actor);
  const departments = await openDepartments(branches.map((b) => b.id));
  const doctors = await doctorsIn(departments.map((d) => d.id));
  return { branches, departments, doctors };
}

export async function departmentAt(departmentId: string) {
  const department = /^[0-9a-f-]{36}$/i.test(departmentId) ? await openDepartment(departmentId) : null;
  if (!department) throw new Invalid("Choose an open department.");
  return department;
}

export async function requireDoctor(departmentId: string, providerId: string) {
  if (!(await doctorsIn([departmentId])).some((d) => d.id === providerId)) {
    throw new Invalid("Choose a doctor of that department.");
  }
}

/** Free times with no permission check of its own: callers have already made theirs. */
export async function slotsFor(
  input: { departmentId: string; timeZone: string; providerId: string; date: string; ignoreAppointmentId?: string },
  db: Prisma.TransactionClient = getDb(),
  now = new Date(),
): Promise<Slot[]> {
  const sessions = await db.doctorSchedule.findMany({
    where: { userId: input.providerId, departmentId: input.departmentId, weekday: weekdayOf(input.date), isActive: true },
  });
  if (!sessions.length) return [];
  const from = zonedTime(input.date, 0, input.timeZone);
  const to = zonedTime(addDays(input.date, 1), 0, input.timeZone);
  const leave = await db.doctorLeave.findMany({
    where: { userId: input.providerId, cancelledAt: null, startsAt: { lt: to }, endsAt: { gt: from } },
    select: { startsAt: true, endsAt: true },
  });
  const booked = await db.appointment.findMany({
    where: {
      providerId: input.providerId, status: { in: OCCUPYING }, scheduledStart: { lt: to }, scheduledEnd: { gt: from },
      ...(input.ignoreAppointmentId ? { id: { not: input.ignoreAppointmentId } } : {}),
    },
    select: { scheduledStart: true, scheduledEnd: true },
  });
  const busy = [...leave, ...booked.map((b) => ({ startsAt: b.scheduledStart, endsAt: b.scheduledEnd }))];
  return freeSlots({ date: input.date, timeZone: input.timeZone, sessions, busy, now });
}

/** For the booking and rescheduling screens. */
export async function availableSlots(actor: Actor, input: { departmentId: string; providerId: string; date: string; ignoreAppointmentId?: string }) {
  const department = await departmentAt(input.departmentId);
  const target = { hospitalId: department.branch.hospitalId, branchId: department.branchId };
  if (!permits(actor, "appointment", "create", target) && !permits(actor, "appointment", "update", target)) {
    throw new AccessDenied();
  }
  await requireDoctor(department.id, input.providerId);
  if (!isDate(input.date)) throw new Invalid("Choose a date.");
  return slotsFor({ ...input, timeZone: department.branch.timezone });
}

// ───── Configuration: administrators of the organisation ─────

const mayConfigure = (actor: Actor, branch: { hospitalId: string; branchId: string }) =>
  requirePermission(actor, "organisation", "update", branch);

export const canConfigure = (actor: Actor) => permits(actor, "organisation", "update");

/** The branches whose doctors the caller may configure. */
export async function configurableBranches(actor: Actor) {
  return (await myBranches(actor)).filter((b) => permits(actor, "organisation", "update", { hospitalId: b.hospital.id, branchId: b.id }));
}

export async function branchRota(actor: Actor, branchId: string) {
  const branch = (await configurableBranches(actor)).find((b) => b.id === branchId);
  if (!branch) throw new AccessDenied();
  const departments = await openDepartments([branch.id]);
  const doctors = await doctorsIn(departments.map((d) => d.id));
  const userIds = [...new Set(doctors.map((d) => d.id))];
  const [schedules, leave, settings] = await Promise.all([
    getDb().doctorSchedule.findMany({
      where: { branchId, isActive: true }, orderBy: [{ weekday: "asc" }, { startMinute: "asc" }],
      include: { user: { select: { name: true } }, department: { select: { name: true } } },
    }),
    getDb().doctorLeave.findMany({
      where: { userId: { in: userIds }, cancelledAt: null, endsAt: { gt: new Date() } },
      orderBy: { startsAt: "asc" }, include: { user: { select: { name: true } } },
    }),
    getDb().queueSetting.findMany({ where: { departmentId: { in: departments.map((d) => d.id) } } }),
  ]);
  return { branch, departments, doctors, schedules, leave, settings };
}

/** A doctor's own weekly sessions, for My Work. */
export const ownSessions = (actor: Actor) => getDb().doctorSchedule.findMany({
  where: { userId: actor.userId, isActive: true },
  orderBy: [{ weekday: "asc" }, { startMinute: "asc" }],
  include: { department: { select: { name: true, branch: { select: { name: true } } } } },
});

export interface NewSession {
  departmentId: string;
  providerId: string;
  weekdays: number[];
  start: string;
  end: string;
  breakStart: string;
  breakEnd: string;
  slotMinutes: number;
}

export async function addSchedule(actor: Actor, input: NewSession) {
  const department = await departmentAt(input.departmentId);
  await mayConfigure(actor, { hospitalId: department.branch.hospitalId, branchId: department.branchId });
  await requireDoctor(department.id, input.providerId);

  const startMinute = parseClock(input.start);
  const endMinute = parseClock(input.end);
  const breakStartMinute = input.breakStart ? parseClock(input.breakStart) : null;
  const breakEndMinute = input.breakEnd ? parseClock(input.breakEnd) : null;
  if (startMinute === null || endMinute === null || endMinute <= startMinute) throw new Invalid("Give a start time and a later end time.");
  if ((input.breakStart || input.breakEnd) && (breakStartMinute === null || breakEndMinute === null
    || breakEndMinute <= breakStartMinute || breakStartMinute < startMinute || breakEndMinute > endMinute)) {
    throw new Invalid("A break needs a start and a later end, inside the session.");
  }
  if (!Number.isInteger(input.slotMinutes) || input.slotMinutes < 5 || input.slotMinutes > 240) {
    throw new Invalid("An appointment lasts between 5 and 240 minutes.");
  }
  const weekdays = [...new Set(input.weekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!weekdays.length) throw new Invalid("Choose at least one day.");

  await auditedChange(by(actor), { action: "availability.session_added", entityType: "doctor_schedule", branchId: department.branchId }, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"doctor:" + input.providerId}))`;
    // One person cannot be in two places, so other departments and branches count too.
    const clash = await tx.doctorSchedule.findFirst({
      where: { userId: input.providerId, isActive: true, weekday: { in: weekdays }, startMinute: { lt: endMinute }, endMinute: { gt: startMinute } },
    });
    if (clash) throw new Invalid("That overlaps another session of this doctor.");
    let first: { id: string } | undefined;
    for (const weekday of weekdays) {
      const row = await tx.doctorSchedule.create({
        data: {
          userId: input.providerId, branchId: department.branchId, departmentId: department.id, weekday,
          startMinute, endMinute, breakStartMinute, breakEndMinute, slotMinutes: input.slotMinutes, createdById: actor.userId,
        },
        select: { id: true },
      });
      first ??= row;
    }
    return first!;
  });
}

export async function removeSchedule(actor: Actor, id: string) {
  const row = await getDb().doctorSchedule.findUnique({ where: { id }, include: { department: { select: { branch: { select: { hospitalId: true } } } } } });
  if (!row) throw new Invalid("No such session.");
  await mayConfigure(actor, { hospitalId: row.department.branch.hospitalId, branchId: row.branchId });
  await auditedChange(by(actor), { action: "availability.session_removed", entityType: "doctor_schedule", branchId: row.branchId }, (tx) =>
    tx.doctorSchedule.update({ where: { id }, data: { isActive: false, updatedById: actor.userId }, select: { id: true } }));
}

/** Leave is for the person, so the caller names the branch they administer them in. */
async function managedDoctor(actor: Actor, branchId: string, userId: string) {
  const rota = await branchRota(actor, branchId);
  await mayConfigure(actor, { hospitalId: rota.branch.hospital.id, branchId });
  if (!rota.doctors.some((d) => d.id === userId)) throw new Invalid("Choose a doctor of that branch.");
  return rota.branch;
}

export async function addLeave(actor: Actor, input: { branchId: string; providerId: string; fromDate: string; fromTime: string; toDate: string; toTime: string }) {
  const branch = await managedDoctor(actor, input.branchId, input.providerId);
  const fromMinute = input.fromTime ? parseClock(input.fromTime) : 0;
  const toMinute = input.toTime ? parseClock(input.toTime) : 1440;
  if (!isDate(input.fromDate) || !isDate(input.toDate) || fromMinute === null || toMinute === null) {
    throw new Invalid("Give the first and last day of the absence.");
  }
  const startsAt = zonedTime(input.fromDate, fromMinute, branch.timezone);
  const endsAt = zonedTime(input.toDate, toMinute, branch.timezone);
  if (endsAt <= startsAt) throw new Invalid("The absence has to end after it starts.");

  await auditedChange(by(actor), { action: "availability.leave_added", entityType: "doctor_leave", branchId: branch.id }, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"doctor:" + input.providerId}))`;
    return tx.doctorLeave.create({ data: { userId: input.providerId, startsAt, endsAt, createdById: actor.userId }, select: { id: true } });
  });
  // Existing bookings are not moved on anyone's behalf; the desk is told how many to move.
  return getDb().appointment.count({
    where: { providerId: input.providerId, status: { in: OCCUPYING }, scheduledStart: { lt: endsAt }, scheduledEnd: { gt: startsAt } },
  });
}

export async function cancelLeave(actor: Actor, input: { branchId: string; leaveId: string }) {
  const leave = await getDb().doctorLeave.findUnique({ where: { id: input.leaveId } });
  if (!leave) throw new Invalid("No such absence.");
  const branch = await managedDoctor(actor, input.branchId, leave.userId);
  await auditedChange(by(actor), { action: "availability.leave_cancelled", entityType: "doctor_leave", branchId: branch.id }, (tx) =>
    tx.doctorLeave.update({ where: { id: leave.id }, data: { cancelledAt: new Date(), updatedById: actor.userId }, select: { id: true } }));
}

export async function saveQueueSetting(actor: Actor, input: { departmentId: string; prefix: string; startNumber: number }) {
  const department = await departmentAt(input.departmentId);
  await mayConfigure(actor, { hospitalId: department.branch.hospitalId, branchId: department.branchId });
  const tokenPrefix = input.prefix.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,6}$/.test(tokenPrefix)) throw new Invalid("Token prefix: up to 6 letters or digits.");
  if (!Number.isInteger(input.startNumber) || input.startNumber < 1 || input.startNumber > 100000) {
    throw new Invalid("First token number: 1 to 100000.");
  }
  const data = { tokenPrefix, startNumber: input.startNumber, updatedById: actor.userId };
  await auditedChange(by(actor), { action: "queue.rule_saved", entityType: "department", branchId: department.branchId }, async (tx) => {
    await tx.queueSetting.upsert({ where: { departmentId: department.id }, create: { departmentId: department.id, ...data }, update: data });
    return { id: department.id };
  });
}

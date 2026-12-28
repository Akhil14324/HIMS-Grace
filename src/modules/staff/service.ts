/**
 * People who work here: their records, shifts, roster, attendance, leave and training. HR and the
 * Hospital Admin keep the whole branch, a Department Manager their own department. Everyone with a
 * login sees their own roster, marks their own arrival and asks for leave. Payroll is not here.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { audit, day, dayOf, departmentsHeld, holdsAt, isId, listed, oneOf, optional, optionalDay, saveOnce, STALE, todayAt } from "@/modules/access/input";
import type { Action } from "@/modules/access/catalogue";
import { AccessDenied, auditDenied, requireAtBranch, type Actor } from "@/modules/access/service";
import { addDays, isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { openDepartments } from "@/modules/organization/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock, refusedBy } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { ATTENDANCE_LABEL, EMPLOYMENT_LABEL, runAround } from "./policy";

const HOUR = 3_600_000;
type Branch = Awaited<ReturnType<typeof requireAtBranch>>;

/** The people of a branch whom the person may keep: all, or those of their departments. */
async function reach(actor: Actor, action: Action, branchId: string) {
  const branch = await requireAtBranch(actor, "staff", action, branchId);
  const departments = departmentsHeld(actor, "staff", action, branch);
  const where: Prisma.StaffMemberWhereInput = { branchId, ...(departments ? { departmentId: { in: departments } } : {}) };
  return { branch, departments, where };
}
async function memberFor(actor: Actor, action: Action, id: string) {
  const row = isId(id) ? await getDb().staffMember.findUnique({ where: { id }, include: { branch: { select: { id: true, hospitalId: true, timezone: true } } } }) : null;
  if (!row) throw new Invalid("No such person.");
  const departments = departmentsHeld(actor, "staff", action, row.branch);
  if (!holdsAt(actor, "staff", action, row.branch) || (departments && !departments.includes(row.departmentId ?? ""))) {
    await auditDenied(actor, "staff", action);
    throw new AccessDenied();
  }
  return row;
}

// ───── People ─────

const working = (today: string): Prisma.StaffMemberWhereInput => ({ OR: [{ leftOn: null }, { leftOn: { gte: day(today, "Today") } }] });

export async function listStaff(actor: Actor, branchId: string, filter: { q?: string; department?: string; left?: boolean } = {}) {
  const { branch, where } = await reach(actor, "read", branchId);
  const q = filter.q?.trim().slice(0, 80), has = { contains: q ?? "", mode: "insensitive" as const };
  const today = todayAt(branch.timezone);
  const rows = await getDb().staffMember.findMany({
    where: { AND: [where, filter.left ? { leftOn: { lt: day(today, "Today") } } : working(today), q ? { OR: [{ name: has }, { number: has }, { designation: has }] } : {}, isId(filter.department) ? { departmentId: filter.department } : {}] },
    orderBy: [{ name: "asc" }], take: 300, include: { department: { select: { name: true } } },
  });
  const soon = addDays(today, 60);
  return rows.map((r) => ({ ...r, licence: !r.registrationValidTo ? null : dayOf(r.registrationValidTo) < today ? "expired" as const : dayOf(r.registrationValidTo) <= soon ? "soon" as const : null }));
}

export interface StaffInput {
  number: string; name: string; designation: string; departmentId: string; phone: string; emergencyContact: string; employment: string;
  joinedOn: string; leftOn: string; registrationNumber: string; registrationValidTo: string; employeeId: string;
}

async function staffData(input: StaffInput, branch: { id: string; hospitalId: string }, departments: string[] | null, selfId?: string) {
  const departmentId = input.departmentId || null;
  if (departmentId && !(await openDepartments([branch.id])).some((d) => d.id === departmentId)) throw new Invalid("Choose a department of this branch.");
  if (departments && !departments.includes(departmentId ?? "")) throw new Invalid("Choose your own department.");
  let userId: string | null = null;
  if (input.employeeId.trim()) {
    const user = await getDb().user.findFirst({
      where: { employeeId: { equals: input.employeeId.trim(), mode: "insensitive" }, userRoles: { some: { revokedAt: null, OR: [{ hospitalId: branch.hospitalId }, { branch: { hospitalId: branch.hospitalId } }, { department: { branch: { hospitalId: branch.hospitalId } } }] } } },
      select: { id: true, staffMember: { select: { id: true } } },
    });
    if (!user) throw new Invalid("No login of this hospital has that Employee ID.");
    if (user.staffMember && user.staffMember.id !== selfId) throw new Invalid("That login already belongs to another person.");
    userId = user.id;
  }
  const phone = optional(input.phone, 20);
  if (phone && !/^[+\d][\d\s-]{6,}$/.test(phone)) throw new Invalid("Enter a phone number, digits only.");
  const joinedOn = optionalDay(input.joinedOn, "Joined on"), leftOn = optionalDay(input.leftOn, "Left on");
  if (joinedOn && leftOn && leftOn < joinedOn) throw new Invalid("The day of leaving is before the day of joining.");
  return {
    number: text(input.number, "Staff number", 30).toUpperCase(), name: text(input.name, "Name", 120), designation: text(input.designation, "Designation", 80), departmentId, userId, phone,
    emergencyContact: optional(input.emergencyContact, 120), employment: oneOf(EMPLOYMENT_LABEL, input.employment, "Choose the kind of employment."), joinedOn, leftOn,
    registrationNumber: optional(input.registrationNumber, 60), registrationValidTo: optionalDay(input.registrationValidTo, "Registration valid to"),
  };
}
const taken = (error: unknown) => {
  if (refusedBy(error, "staff_member_hospitalId_number_key")) return new Invalid("Somebody in this hospital already has that staff number.");
  if (refusedBy(error, "staff_member_userId_key")) return new Invalid("That login already belongs to another person.");
  return error;
};

export async function addStaff(actor: Actor, branchId: string, input: StaffInput) {
  const { branch, departments } = await reach(actor, "create", branchId);
  const data = await staffData(input, branch, departments);
  try {
    return await getDb().$transaction(async (tx) => {
      const row = await tx.staffMember.create({ data: { ...data, branchId, hospitalId: branch.hospitalId, createdById: actor.userId } });
      await audit(tx, actor, "staff.added", "staff_member", row.id, { branchId });
      return row;
    });
  } catch (error) { throw taken(error); }
}

export async function updateStaff(actor: Actor, id: string, input: StaffInput & { version: number }) {
  const row = await memberFor(actor, "update", id);
  const data = await staffData(input, row.branch, departmentsHeld(actor, "staff", "update", row.branch), id);
  try {
    await getDb().$transaction(async (tx) => {
      await lock(tx, `roster:${id}`);
      if (data.leftOn && await tx.rosterEntry.count({ where: { staffId: id, cancelledAt: null, day: { gt: data.leftOn } } })) throw new Invalid("There are shifts planned after the day of leaving. Take them off the roster first.");
      const { count } = await tx.staffMember.updateMany({ where: { id, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
      if (!count) throw new Invalid(STALE);
      await audit(tx, actor, "staff.updated", "staff_member", id, row, { fields: Object.keys(data) });
    });
  } catch (error) { throw taken(error); }
}

export async function getStaff(actor: Actor, id: string) {
  await memberFor(actor, "read", id);
  const row = await getDb().staffMember.findUniqueOrThrow({
    where: { id }, include: {
      department: { select: { name: true } }, user: { select: { employeeId: true } }, branch: { select: { id: true, hospitalId: true, name: true, timezone: true } }, staffTrainings: { where: { cancelledAt: null }, orderBy: { heldOn: "desc" }, take: 50 },
      leaveRequests: { orderBy: { fromDay: "desc" }, take: 20 }, attendances: { orderBy: { day: "desc" }, take: 31 },
    },
  });
  const may = (action: Action) => { const d = departmentsHeld(actor, "staff", action, row.branch); return holdsAt(actor, "staff", action, row.branch) && (!d || d.includes(row.departmentId ?? "")); };
  return { ...row, mayUpdate: may("update"), mayDecide: may("approve") };
}

// ───── Training ─────

export async function addTraining(actor: Actor, id: string, input: { title: string; heldOn: string; validTo: string }) {
  const row = await memberFor(actor, "update", id);
  const heldOn = day(input.heldOn, "Held on"), validTo = optionalDay(input.validTo, "Valid to"), title = text(input.title, "Training", 150);
  if (dayOf(heldOn) > todayAt(row.branch.timezone)) throw new Invalid("Record a training once it was held.");
  if (validTo && validTo <= heldOn) throw new Invalid("It must be valid beyond the day it was held.");
  await getDb().$transaction(async (tx) => {
    await lock(tx, `training:${id}`);
    if (await tx.staffTraining.count({ where: { staffId: id, title, heldOn, cancelledAt: null } })) return;
    const made = await tx.staffTraining.create({ data: { staffId: id, title, heldOn, validTo, createdById: actor.userId } });
    await audit(tx, actor, "staff.training_added", "staff_training", made.id, row);
  });
}
export async function removeTraining(actor: Actor, trainingId: string) {
  const training = isId(trainingId) ? await getDb().staffTraining.findUnique({ where: { id: trainingId }, select: { staffId: true } }) : null;
  if (!training) throw new Invalid("No such training.");
  const row = await memberFor(actor, "update", training.staffId);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.staffTraining.updateMany({ where: { id: trainingId, cancelledAt: null }, data: { cancelledAt: new Date(), updatedById: actor.userId } });
    if (count) await audit(tx, actor, "staff.training_removed", "staff_training", trainingId, row);
  });
}

// ───── Shifts ─────

export const shiftsOf = (branchId: string) => getDb().shift.findMany({ where: { branchId }, orderBy: [{ isActive: "desc" }, { startMinute: "asc" }] });

export async function saveShift(actor: Actor, branchId: string, input: { id?: string; code: string; name: string; start: string; hours: string; isActive: boolean; version: number }) {
  const { departments } = await reach(actor, "update", branchId);
  if (departments) throw new Invalid("Shifts are for the whole branch, so HR or the Hospital Admin changes them.");
  const startMinute = parseClock(input.start), hours = Number(input.hours);
  if (startMinute === null) throw new Invalid("Enter the start time.");
  if (!(hours >= 0.5 && hours <= 24) || !Number.isInteger(hours * 60)) throw new Invalid("The length must be from half an hour to 24 hours.");
  const data = { code: text(input.code, "Code", 6).toUpperCase(), name: text(input.name, "Name", 60), startMinute, minutes: hours * 60, isActive: input.isActive };
  await getDb().$transaction(async (tx) => {
    await lock(tx, `shifts:${branchId}`);
    if (await tx.shift.count({ where: { branchId, code: data.code, ...(input.id ? { id: { not: input.id } } : {}) } })) throw new Invalid("Another shift has that code.");
    if (input.id) {
      // Shifts already on the roster keep the times they were planned with.
      const { count } = await tx.shift.updateMany({ where: { id: input.id, branchId, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
      if (!count) throw new Invalid(STALE);
      return audit(tx, actor, "shift.updated", "shift", input.id, { branchId });
    }
    const row = await tx.shift.create({ data: { ...data, branchId, createdById: actor.userId } });
    await audit(tx, actor, "shift.added", "shift", row.id, { branchId });
  });
}

// ───── Roster ─────

/** One week: every person in reach, their shifts and their approved leave. */
export async function roster(actor: Actor, branchId: string, from: string, department = "") {
  const { branch, where } = await reach(actor, "read", branchId);
  const first = isDate(from) ? from : todayAt(branch.timezone), days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const between = { gte: day(days[0], "From"), lte: day(days[6], "To") };
  const people = await getDb().staffMember.findMany({
    where: { AND: [where, working(first), isId(department) ? { departmentId: department } : {}] }, orderBy: [{ department: { name: "asc" } }, { name: "asc" }], take: 300,
    select: {
      id: true, name: true, designation: true, department: { select: { name: true } },
      rosterEntries: { where: { day: between, cancelledAt: null }, orderBy: { startsAt: "asc" }, select: { id: true, day: true, shift: { select: { code: true, name: true } } } },
      leaveRequests: { where: { status: "APPROVED", fromDay: { lte: between.lte }, toDay: { gte: between.gte } }, select: { fromDay: true, toDay: true, type: true } },
    },
  });
  return { days, people: people.map((p) => ({
    ...p, cells: days.map((d) => ({ day: d, shifts: p.rosterEntries.filter((e) => dayOf(e.day) === d), leave: p.leaveRequests.find((l) => dayOf(l.fromDay) <= d && dayOf(l.toDay) >= d)?.type ?? null })),
  })) };
}

/** Puts people on a shift for one or more days: all of them, or none, so that a plan is never half saved. */
export async function assignShifts(actor: Actor, branchId: string, input: { staffIds: string[]; shiftId: string; from: string; to: string }) {
  const { branch, where } = await reach(actor, "update", branchId);
  const shift = isId(input.shiftId) ? await getDb().shift.findFirst({ where: { id: input.shiftId, branchId, isActive: true } }) : null;
  if (!shift) throw new Invalid("Choose a shift.");
  const from = dayOf(day(input.from, "From")), to = dayOf(day(input.to || input.from, "To"));
  if (to < from) throw new Invalid("The last day is before the first.");
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  if (days.length > 31) throw new Invalid("Plan up to 31 days at a time.");
  if (to < todayAt(branch.timezone)) throw new Invalid("Those days have passed. Correct the attendance instead.");
  const ids = [...new Set(input.staffIds.filter(isId))].sort();
  if (!ids.length) throw new Invalid("Choose at least one person.");
  const people = await getDb().staffMember.findMany({ where: { AND: [where, { id: { in: ids } }] }, select: { id: true, name: true, joinedOn: true, leftOn: true } });
  if (people.length !== ids.length) throw new Invalid("Choose people from the list.");
  const place = { branchId, hospitalId: branch.hospitalId };
  const [rest, longest] = await Promise.all([settingOf("staff.minRestHours", place), settingOf("staff.maxDaysInRow", place)]);
  return getDb().$transaction(async (tx) => {
    for (const id of ids) await lock(tx, `roster:${id}`);
    const window = { gte: day(addDays(from, -32), "From"), lte: day(addDays(to, 32), "To") };
    const [planned, leaves] = [
      await tx.rosterEntry.findMany({ where: { staffId: { in: ids }, cancelledAt: null, day: window } }),
      await tx.leaveRequest.findMany({ where: { staffId: { in: ids }, status: "APPROVED", fromDay: { lte: window.lte }, toDay: { gte: window.gte } } }),
    ];
    const made: Prisma.RosterEntryCreateManyInput[] = [];
    for (const p of people) {
      const theirs = planned.filter((e) => e.staffId === p.id).map((e) => ({ day: dayOf(e.day), startsAt: e.startsAt, endsAt: e.endsAt, shiftId: e.shiftId }));
      for (const d of days) {
        if ((p.joinedOn && dayOf(p.joinedOn) > d) || (p.leftOn && dayOf(p.leftOn) < d)) throw new Invalid(`${p.name} does not work here on ${d}. Nothing was saved.`);
        if (leaves.some((l) => l.staffId === p.id && dayOf(l.fromDay) <= d && dayOf(l.toDay) >= d)) throw new Invalid(`${p.name} is on leave on ${d}. Nothing was saved.`);
        // The same shift again is no mistake: it is there already.
        if (theirs.some((e) => e.day === d && e.shiftId === shift.id)) continue;
        const startsAt = zonedTime(d, shift.startMinute, branch.timezone), endsAt = new Date(startsAt.getTime() + shift.minutes * 60_000);
        const near = theirs.find((e) => startsAt.getTime() < e.endsAt.getTime() + rest * HOUR && e.startsAt.getTime() < endsAt.getTime() + rest * HOUR);
        if (near) throw new Invalid(startsAt < near.endsAt && near.startsAt < endsAt ? `${p.name} already works at that time on ${d}. Nothing was saved.` : `${p.name} would rest less than ${rest} hours around ${d}. Nothing was saved.`);
        if (longest && runAround(d, new Set(theirs.map((e) => e.day))) > longest) throw new Invalid(`${p.name} would work more than ${longest} days in a row around ${d}. Nothing was saved.`);
        theirs.push({ day: d, startsAt, endsAt, shiftId: shift.id });
        made.push({ staffId: p.id, shiftId: shift.id, day: day(d, "Day"), startsAt, endsAt, createdById: actor.userId });
      }
    }
    if (made.length) await tx.rosterEntry.createMany({ data: made });
    await audit(tx, actor, "roster.planned", "roster_entry", shift.id, { branchId }, { people: ids.length, shifts: made.length });
    return made.length;
  }, { timeout: 30_000 });
}

export async function removeShift(actor: Actor, entryId: string, reason: string) {
  const entry = isId(entryId) ? await getDb().rosterEntry.findUnique({ where: { id: entryId }, select: { staffId: true } }) : null;
  if (!entry) throw new Invalid("No such shift.");
  const row = await memberFor(actor, "update", entry.staffId);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.rosterEntry.updateMany({ where: { id: entryId, cancelledAt: null }, data: { cancelledAt: new Date(), cancelReason: optional(reason), version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This shift was already taken off.");
    await audit(tx, actor, "roster.removed", "roster_entry", entryId, row);
  });
}

// ───── Attendance ─────

/** Everyone in reach on one day, with what was planned. */
export async function attendanceOn(actor: Actor, branchId: string, date: string, department = "") {
  const { branch, where } = await reach(actor, "read", branchId);
  const on = day(isDate(date) ? date : todayAt(branch.timezone), "Day");
  return getDb().staffMember.findMany({
    where: { AND: [where, working(dayOf(on)), isId(department) ? { departmentId: department } : {}] }, orderBy: [{ department: { name: "asc" } }, { name: "asc" }], take: 300,
    select: {
      id: true, name: true, designation: true, department: { select: { name: true } }, attendances: { where: { day: on } },
      rosterEntries: { where: { day: on, cancelledAt: null }, select: { shift: { select: { code: true, name: true, startMinute: true, minutes: true } } } }, leaveRequests: { where: { status: "APPROVED", fromDay: { lte: on }, toDay: { gte: on } }, select: { type: true } },
    },
  });
}

/** HR or the manager writes or corrects one day. Times are of the branch; an end before the start is the next morning. */
export async function markAttendance(actor: Actor, staffId: string, input: { date: string; status: string; in: string; out: string; note: string; version: number }) {
  const row = await memberFor(actor, "update", staffId);
  const zone = row.branch.timezone, on = day(input.date, "Day"), date = dayOf(on);
  if (date > todayAt(zone)) throw new Invalid("That day has not come yet.");
  const status = oneOf(ATTENDANCE_LABEL, input.status, "Choose present, half day or absent.");
  const clockOf = (value: string, label: string) => { const m = value.trim() ? parseClock(value.trim()) : null; if (value.trim() && m === null) throw new Invalid(`${label}: enter a time.`); return m; };
  const [start, end] = status === "ABSENT" ? [null, null] : [clockOf(input.in, "Came"), clockOf(input.out, "Left")];
  if (end !== null && start === null) throw new Invalid("Enter when they came as well.");
  const inAt = start === null ? null : zonedTime(date, start, zone), outAt = end === null || start === null ? null : zonedTime(end < start ? addDays(date, 1) : date, end, zone);
  if (outAt && outAt.getTime() > Date.now() + 60_000) throw new Invalid("The time of leaving is in the future.");
  const data = { status, inAt, outAt, note: optional(input.note, 200) };
  await getDb().$transaction(async (tx) => {
    await lock(tx, `attendance:${staffId}`);
    const old = await tx.attendance.findUnique({ where: { staffId_day: { staffId, day: on } } });
    if ((old?.version ?? 0) !== input.version) throw new Invalid(STALE);
    const saved = old ? await tx.attendance.update({ where: { id: old.id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } }) : await tx.attendance.create({ data: { ...data, staffId, day: on, createdById: actor.userId } });
    await audit(tx, actor, old ? "attendance.corrected" : "attendance.marked", "attendance", saved.id, row);
  });
}

// ───── One's own ─────

/** The person behind the login, or null when nobody linked it yet. */
export async function myself(actor: Actor) {
  const me = await getDb().staffMember.findUnique({
    where: { userId: actor.userId }, include: { branch: { select: { id: true, name: true, hospitalId: true, timezone: true } }, department: { select: { name: true } }, leaveRequests: { orderBy: { fromDay: "desc" }, take: 20 }, staffTrainings: { where: { cancelledAt: null }, orderBy: { heldOn: "desc" }, take: 20 } },
  });
  if (!me) return null;
  const today = todayAt(me.branch.timezone);
  const [shifts, open, on] = await Promise.all([
    getDb().rosterEntry.findMany({ where: { staffId: me.id, cancelledAt: null, day: { gte: day(addDays(today, -1), "From"), lte: day(addDays(today, 30), "To") } }, orderBy: { startsAt: "asc" }, include: { shift: true } }),
    getDb().attendance.findFirst({ where: { staffId: me.id, inAt: { gte: new Date(Date.now() - 24 * HOUR) }, outAt: null }, orderBy: { inAt: "desc" } }),
    getDb().attendance.findUnique({ where: { staffId_day: { staffId: me.id, day: day(today, "Today") } } }),
  ]);
  return { ...me, today, shifts, open, attendance: on, leaveTypes: await settingOf("staff.leaveTypes", { hospitalId: me.hospitalId }) };
}
async function mustBeStaff(actor: Actor) {
  const me = await getDb().staffMember.findUnique({ where: { userId: actor.userId }, include: { branch: { select: { id: true, timezone: true, hospitalId: true } } } });
  if (!me) throw new Invalid("Your login is not linked to a staff record yet. Ask HR.");
  return me;
}

/** Arrived, or leaving. The time is the server's, never typed. */
export async function clockSelf(actor: Actor, step: "in" | "out") {
  const me = await mustBeStaff(actor), now = new Date();
  const { date } = localParts(now, me.branch.timezone);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `attendance:${me.id}`);
    const open = await tx.attendance.findFirst({ where: { staffId: me.id, inAt: { gte: new Date(now.getTime() - 24 * HOUR) }, outAt: null }, orderBy: { inAt: "desc" } });
    if (step === "out") {
      if (!open) throw new Invalid("You have not marked your arrival. Your manager can add it.");
      await tx.attendance.update({ where: { id: open.id }, data: { outAt: now, version: { increment: 1 }, updatedById: actor.userId } });
      return audit(tx, actor, "attendance.left", "attendance", open.id, me);
    }
    if (open) throw new Invalid("Your arrival is already marked.");
    if (await tx.attendance.count({ where: { staffId: me.id, day: day(date, "Today") } })) throw new Invalid("Today is already marked. Your manager can correct it.");
    const row = await tx.attendance.create({ data: { staffId: me.id, day: day(date, "Today"), inAt: now, createdById: actor.userId } });
    await audit(tx, actor, "attendance.arrived", "attendance", row.id, me);
  });
}

export async function askLeave(actor: Actor, input: { type: string; from: string; to: string; reason: string; requestKey: string }) {
  const me = await mustBeStaff(actor);
  const type = listed(await settingOf("staff.leaveTypes", { hospitalId: me.hospitalId }), input.type, "Choose the kind of leave.");
  const fromDay = day(input.from, "From"), toDay = day(input.to || input.from, "To"), reason = text(input.reason, "Reason", 500);
  if (toDay < fromDay) throw new Invalid("The last day is before the first.");
  if (toDay.getTime() - fromDay.getTime() > 366 * 24 * HOUR) throw new Invalid("Ask for up to a year at a time.");
  if (dayOf(fromDay) < addDays(todayAt(me.branch.timezone), -30)) throw new Invalid("That is more than 30 days ago. Speak to HR.");
  try {
    return await saveOnce(input.requestKey, (tx) => tx.leaveRequest.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
      const row = await tx.leaveRequest.create({ data: { number: await nextNumber(tx, me.branchId, "LV"), staffId: me.id, type, fromDay, toDay, reason, requestKey: input.requestKey, createdById: actor.userId } });
      await audit(tx, actor, "leave.asked", "leave_request", row.id, me);
      return row;
    });
  } catch (error) {
    if (refusedBy(error, "leave_request_no_overlap")) throw new Invalid("You already have leave, or have asked for it, on some of these days.");
    throw error;
  }
}

export async function cancelLeave(actor: Actor, id: string) {
  const me = await mustBeStaff(actor);
  await getDb().$transaction(async (tx) => {
    const row = isId(id) ? await tx.leaveRequest.findFirst({ where: { id, staffId: me.id } }) : null;
    if (!row) throw new Invalid("No such request.");
    if (row.status === "APPROVED" && dayOf(row.fromDay) <= todayAt(me.branch.timezone)) throw new Invalid("This leave has begun. Speak to your manager.");
    const { count } = await tx.leaveRequest.updateMany({ where: { id, version: row.version, status: { in: ["REQUESTED", "APPROVED"] } }, data: { status: "CANCELLED", version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This request was already decided or cancelled.");
    await audit(tx, actor, "leave.cancelled", "leave_request", id, me);
  });
}

// ───── Deciding on leave ─────

const waiting = (branch: Branch, departments: string[] | null, userId: string): Prisma.LeaveRequestWhereInput =>
  ({ status: "REQUESTED", staff: { branchId: branch.id, OR: [{ userId: null }, { userId: { not: userId } }], ...(departments ? { departmentId: { in: departments } } : {}) } });

/** Never one's own. */
export async function leaveToDecide(actor: Actor, branchId: string) {
  const { branch, departments } = await reach(actor, "approve", branchId);
  const rows = await getDb().leaveRequest.findMany({ where: waiting(branch, departments, actor.userId), orderBy: { fromDay: "asc" }, take: 100, include: { staff: { select: { id: true, name: true, designation: true, department: { select: { name: true } } } } } });
  const planned = rows.length ? await getDb().rosterEntry.findMany({ where: { cancelledAt: null, staffId: { in: rows.map((r) => r.staffId) }, day: { gte: rows[0].fromDay } }, select: { staffId: true, day: true } }) : [];
  return rows.map((r) => ({ ...r, shifts: planned.filter((p) => p.staffId === r.staffId && p.day >= r.fromDay && p.day <= r.toDay).length }));
}
export async function countLeave(actor: Actor, branch: { id: string; hospitalId: string }) {
  if (!holdsAt(actor, "staff", "approve", branch)) return 0;
  return getDb().leaveRequest.count({ where: waiting(branch as Branch, departmentsHeld(actor, "staff", "approve", branch), actor.userId) });
}

/** Approving takes nobody off the roster silently: planned shifts have to be taken off first. */
export async function decideLeave(actor: Actor, id: string, input: { approve: boolean; note: string; version: number }) {
  const request = isId(id) ? await getDb().leaveRequest.findUnique({ where: { id }, select: { staffId: true, staff: { select: { userId: true } } } }) : null;
  if (!request) throw new Invalid("No such request.");
  const row = await memberFor(actor, "approve", request.staffId);
  if (request.staff.userId === actor.userId) throw new Invalid("Somebody else decides on your own leave.");
  const note = input.approve ? optional(input.note) : text(input.note, "Why it is refused", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `roster:${request.staffId}`);
    const now = await tx.leaveRequest.findUniqueOrThrow({ where: { id } });
    if (now.status !== "REQUESTED" || now.version !== input.version) throw new Invalid("This request was already decided or cancelled. Reload the page.");
    if (input.approve) {
      const shifts = await tx.rosterEntry.count({ where: { staffId: request.staffId, cancelledAt: null, day: { gte: now.fromDay, lte: now.toDay } } });
      if (shifts) throw new Invalid(`${row.name} has ${shifts} shift${shifts > 1 ? "s" : ""} planned in these days. Take them off the roster first, so that somebody covers them.`);
    }
    await tx.leaveRequest.update({ where: { id }, data: { status: input.approve ? "APPROVED" : "REFUSED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: note, version: { increment: 1 }, updatedById: actor.userId } });
    await audit(tx, actor, input.approve ? "leave.approved" : "leave.refused", "leave_request", id, row);
  });
}


/**
 * Theatre bookings, from the calendar to leaving recovery. A booking belongs to a surgical
 * department (one with the operation theatre module). That department, the theatre's department and
 * the team work on it; whoever has care of the patient may read it. Clinical papers: clinical.ts.
 */
import "server-only";

import type { AnaesthesiaType, BookingStatus, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { everywhere, grantsFor, visitWhere } from "@/modules/access/policy";
import { auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { BOOKING_DAYS_AHEAD, isDate, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { openAccount, payerAt, postCharge, reverseCharge } from "@/modules/billing/accounts";
import { moveEncounters, planAhead } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { patientLabels, patientWorkState } from "@/modules/patients/service";
import { consumeItems } from "@/modules/pharmacy/service";
import { pricesOf } from "@/modules/pricing/service";
import { getDb } from "@/server/db/client";
import { lock, refusedBy } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { ANAESTHESIA_LABEL, DOCTOR_ROLES, isSide, leaveBlockers, needsAnaesthetist, packagePeriod, startBlockers, surgeryNames, TEAM_ROLES, type TeamRole } from "./policy";

type Tx = Prisma.TransactionClient;
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const STALE = "Someone else changed this booking. Reload and try again.";
const OVERLAP = "That theatre is already booked for part of this time. Choose another time or theatre.";
/** Written in the history of the encounters that theatre plans, to find them again. */
const ENCOUNTER_NOTE = "Operation theatre booking";
const MODULE = "operation-theatre";
/** The code of a service of category THEATRE that is charged only when there is an anaesthetist. */
const ANAESTHESIA_FEE = /ANAES/i;

export const auditOf = (actor: Actor, action: string, b: { id: string; patientId: string; branchId: string }, metadata?: Prisma.InputJsonValue) => ({
  actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS" as const,
  entityType: "surgery_booking", entityId: b.id, patientId: b.patientId, branchId: b.branchId, metadata,
});

// ───── Who may see and change a booking ─────

/** Doctors and nurses only. Others who read encounters, such as radiologists, have no work here. */
async function readable(actor: Actor): Promise<Prisma.SurgeryBookingWhereInput> {
  const access = await authorize(actor, "encounter", "read");
  if (everywhere(access.grants)) return {};
  const grants = access.grants.filter((g) => g.scope === "ASSIGNED");
  const departments = grants.flatMap((g) => (g.departmentId ? [g.departmentId] : []));
  const branches = grants.map((g) => g.branchId!);
  return { OR: [
    { departmentId: { in: departments } }, { theatre: { departmentId: { in: departments } } },
    { branchId: { in: branches }, surgeryTeamMembers: { some: { userId: actor.userId } } },
    ...(grants.length || access.emergencyPatientIds.length ? [{ visit: visitWhere({ ...access, grants }) }] : []),
  ] };
}

export const mayOpenTheatre = (actor: Actor) => actor.grants.some((g) => g.resource === "encounter" && g.action === "read" && g.scope === "ASSIGNED");

const booking = {
  department: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true, timezone: true, hospitalId: true } },
  theatre: { select: { id: true, name: true, departmentId: true } },
  admission: { select: { id: true, number: true, status: true, admittedAt: true, accountId: true, encounter: { select: { departmentId: true, status: true } } } },
  visit: { select: { id: true, visitNumber: true, status: true, startedAt: true } },
  surgeryBookingProcedures: { include: { surgery: { include: { service: true } } }, orderBy: { id: "asc" } },
  surgeryTeamMembers: { include: { user: { select: { id: true, name: true } } }, orderBy: { id: "asc" } },
  patientPackage: { include: { package: true } },
} satisfies Prisma.SurgeryBookingInclude;
export type Booking = Prisma.SurgeryBookingGetPayload<{ include: typeof booking }>;

/** The booking when the person may read it, else null; a refusal looks the same as a missing one. */
export async function bookingInReach(actor: Actor, id: string): Promise<Booking | null> {
  const where = await readable(actor);
  const row = uuid(id) ? await getDb().surgeryBooking.findFirst({ where: { AND: [{ id }, where] }, include: booking }) : null;
  if (!row && uuid(id) && await getDb().surgeryBooking.count({ where: { id } })) await auditDenied(actor, "encounter", "read");
  return row;
}

const ownDepartments = (actor: Actor, action: "create" | "update", branchId: string) => [...new Set(actor.grants
  .filter((g) => g.resource === "encounter" && g.action === action && g.scope === "ASSIGNED" && g.branchId === branchId && g.departmentId).map((g) => g.departmentId!))];

/** The part of the team the person is. A Super Admin may do what any of them may. */
const rolesOf = (actor: Actor, b: Booking) => everywhere(grantsFor(actor.grants, "encounter", "update")) ? Object.keys(TEAM_ROLES) as TeamRole[] : b.surgeryTeamMembers.filter((m) => m.userId === actor.userId).map((m) => m.role as TeamRole);

/** Whether the person works on this booking: for showing buttons. `writable` is what protects. */
export function worksOn(actor: Actor, b: Booking) {
  const roles = rolesOf(actor, b);
  const own = ownDepartments(actor, "update", b.branchId);
  return { roles, any: roles.length > 0 || own.includes(b.departmentId) || (!!b.theatre.departmentId && own.includes(b.theatre.departmentId)) };
}

/** The booking, for someone who works on it; `roles` limits it to those members of its team. */
export async function writable(actor: Actor, id: string, roles?: TeamRole[]): Promise<Booking> {
  const found = await bookingInReach(actor, id);
  if (!found) throw new Invalid("No such booking.");
  const standing = worksOn(actor, found);
  if (roles ? !roles.some((r) => standing.roles.includes(r)) : !standing.any) {
    await auditDenied(actor, "encounter", "update", found.patientId);
    throw new Invalid(roles ? `Only the ${roles.map((r) => TEAM_ROLES[r].toLowerCase()).join(" or ")} of this surgery's team may do that.` : "Only the theatre's staff and this surgery's team may do that.");
  }
  await requirePermission(actor, "encounter", "update", { branchId: found.branchId, departmentId: found.departmentId, patientId: found.patientId });
  return found;
}

/** Holds the booking and reads it again, so that what is decided is decided on the present state. */
export async function held(tx: Tx, id: string, allowed: BookingStatus[], version?: number): Promise<Booking> {
  await lock(tx, `theatre-booking:${id}`);
  const now = await tx.surgeryBooking.findUniqueOrThrow({ where: { id }, include: booking });
  if (version !== undefined && now.version !== version) throw new Invalid(STALE);
  if (!allowed.includes(now.status)) throw new Invalid(now.status === "BOOKED" ? "The surgery has not started." : "That is not possible any more for this booking.");
  return now;
}

const change = (tx: Tx, actor: Actor, id: string, data: Prisma.SurgeryBookingUncheckedUpdateInput) =>
  tx.surgeryBooking.update({ where: { id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });

// ───── Lists ─────

/** Rooms of a department that has the operation theatre module, and any room that already has bookings. */
const theatresOf = (branchId: string, db: Tx = getDb()) => db.location.findMany({
  where: { branchId, type: "ROOM", isActive: true, OR: [
    { department: { isActive: true, departmentModules: { some: { isEnabled: true, module: { code: MODULE, isActive: true } } } } }, { surgeryBookings: { some: {} } },
  ] },
  select: { id: true, name: true, departmentId: true }, orderBy: { code: "asc" },
});

const row = {
  id: true, number: true, patientId: true, theatreId: true, scheduledStart: true, scheduledEnd: true, startedAt: true, finishedAt: true, status: true,
  diagnosis: true, anaesthesia: true, changeReason: true, isReturnToTheatre: true, theatre: { select: { name: true } }, department: { select: { name: true } },
  surgeryBookingProcedures: { select: { side: true, surgery: { select: { service: { select: { name: true } } } } }, orderBy: { id: "asc" } },
  surgeryTeamMembers: { select: { role: true, user: { select: { name: true } } }, orderBy: { id: "asc" } },
} satisfies Prisma.SurgeryBookingSelect;

async function named(actor: Actor, rows: Prisma.SurgeryBookingGetPayload<{ select: typeof row }>[]) {
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  const people = (r: (typeof rows)[number], role: TeamRole) => r.surgeryTeamMembers.filter((m) => m.role === role).map((m) => m.user.name).join(", ");
  return rows.map((r) => ({
    ...r, patient: labels.get(r.patientId) ?? null, surgeries: surgeryNames(r.surgeryBookingProcedures),
    surgeon: people(r, "SURGEON"), anaesthetist: people(r, "ANAESTHETIST"),
  }));
}
export type BookingRow = Awaited<ReturnType<typeof named>>[number];

/** A branch's bookings in a period. Those out of the person's reach come back as an occupied time only. */
export async function theatreBoard(actor: Actor, input: { branchId: string; from: Date; to: Date }) {
  const visible = await readable(actor);
  if (!actor.grants.some((g) => g.resource === "encounter" && g.action === "read" && g.scope === "ASSIGNED" && g.branchId === input.branchId)) {
    return { theatres: [], bookings: [], occupied: [] };
  }
  const period = { branchId: input.branchId, scheduledStart: { lt: input.to }, scheduledEnd: { gt: input.from } };
  const [theatres, rows, all] = await Promise.all([
    theatresOf(input.branchId),
    getDb().surgeryBooking.findMany({ where: { AND: [period, visible] }, select: row, orderBy: { scheduledStart: "asc" }, take: 200 }),
    getDb().surgeryBooking.findMany({ where: { ...period, status: { not: "CANCELLED" } }, select: { id: true, theatreId: true, scheduledStart: true, scheduledEnd: true }, take: 500 }),
  ]);
  await recordAudit({ action: "surgery_booking.list", outcome: "SUCCESS", entityType: "surgery_booking", branchId: input.branchId, actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, metadata: { results: rows.length } });
  const seen = new Set(rows.map((r) => r.id));
  return {
    theatres, bookings: await named(actor, rows),
    occupied: all.filter((b) => !seen.has(b.id)).map(({ theatreId, scheduledStart, scheduledEnd }) => ({ theatreId, scheduledStart, scheduledEnd })),
  };
}

/** For an anaesthetist: booked patients of theirs without a signed assessment. */
export async function patientsToAssess(actor: Actor, branchId: string) {
  const visible = await readable(actor);
  const rows = await getDb().surgeryBooking.findMany({
    where: { AND: [visible, {
      branchId, status: "BOOKED", surgeryTeamMembers: { some: { userId: actor.userId, role: "ANAESTHETIST" } },
      clinicalRecords: { none: { type: "PRE_ANAESTHESIA", clinicalRecordVersions: { some: { status: "SIGNED" } } } },
    }] }, select: row, orderBy: { scheduledStart: "asc" }, take: 50,
  });
  return named(actor, rows);
}

/** The surgeries of an admission or a visit, newest first: for the admission page and the summary. */
export async function bookingsOf(actor: Actor, of: { admissionId: string } | { visitId: string }) {
  const visible = await readable(actor);
  const rows = await getDb().surgeryBooking.findMany({ where: { AND: [visible, "admissionId" in of ? { admissionId: of.admissionId } : { visitId: of.visitId }] }, select: row, orderBy: { scheduledStart: "desc" }, take: 50 });
  return named(actor, rows);
}

/** Everything about one booking, for its page. The papers come from clinical.ts. */
export async function getBooking(actor: Actor, id: string) {
  const found = await bookingInReach(actor, id);
  if (!found) return null;
  const [labels, items, current, clash, charged] = await Promise.all([
    patientLabels(actor, [found.patientId]),
    getDb().pharmacySale.findMany({
      where: { requestKey: { startsWith: `theatre:${id}:` } }, orderBy: { createdAt: "asc" }, take: 50,
      select: { id: true, number: true, createdAt: true, pharmacySaleLines: { select: { id: true, quantity: true, item: { select: { name: true, unit: true } }, batch: { select: { batchNumber: true } } } } },
    }),
    found.status === "BOOKED" ? currentAdmission(getDb(), found) : null,
    // Allowed, because one person may cover two theatres, but worth saying.
    found.status === "BOOKED" ? getDb().surgeryTeamMember.findMany({
      where: { userId: { in: found.surgeryTeamMembers.map((m) => m.userId) }, booking: { id: { not: id }, status: { in: ["BOOKED", "IN_THEATRE"] }, scheduledStart: { lt: found.scheduledEnd }, scheduledEnd: { gt: found.scheduledStart } } },
      select: { user: { select: { name: true } } }, distinct: ["userId"],
    }) : [],
    found.finishedAt ? getDb().charge.findMany({ where: { sourceType: "surgery_booking", sourceId: id, reversesId: null }, select: { sourceLine: true } }) : null,
  ]);
  await recordAudit(auditOf(actor, "surgery_booking.view", found));
  return {
    ...found, patient: labels.get(found.patientId) ?? null, items, works: worksOn(actor, found),
    /** The patient was admitted after the booking was made. */
    laterAdmission: current && current.id !== found.admissionId ? { number: current.number } : null, alsoBooked: clash.map((c) => c.user.name),
    /** Finished without a charge, because no price was set. */
    unpriced: charged ? found.surgeryBookingProcedures.map((p) => p.surgery.service).filter((s) => !charged.some((c) => c.sourceLine === s.id)).map((s) => s.name) : [],
  };
}

// ───── Booking ─────

const SURGICAL = { isActive: true, departmentModules: { some: { isEnabled: true, module: { code: MODULE, isActive: true } } } };

/** The person's own surgical departments in a branch. */
const surgicalDepartments = (actor: Actor, branchId: string) => getDb().department.findMany({
  where: { id: { in: ownDepartments(actor, "create", branchId) }, ...SURGICAL }, select: { id: true, name: true }, orderBy: { name: "asc" },
});

export const mayBook = async (actor: Actor, branchId: string) => (await surgicalDepartments(actor, branchId)).length > 0;

/** An admission in progress, or an open visit. */
const BOOKABLE = { OR: [{ admission: { status: "ADMITTED" as const } }, { admission: null, status: "OPEN" as const }] };

/** Patients in the person's care who could be booked now. */
export async function patientsToBook(actor: Actor, branchId: string) {
  const access = { ...(await authorize(actor, "encounter", "create")), emergencyPatientIds: [] };
  const visits = await getDb().visit.findMany({
    where: { AND: [visitWhere(access), BOOKABLE, { branchId }] },
    select: { id: true, visitNumber: true, patientId: true, admission: { select: { number: true } } }, orderBy: { startedAt: "desc" }, take: 50,
  });
  const labels = await patientLabels(actor, visits.map((v) => v.patientId));
  return visits.flatMap((v) => { const patient = labels.get(v.patientId); return patient ? [{ ...v, patient }] : []; });
}

/** Doctors and nurses of a branch, for the team. */
async function staffOf(branchId: string, db: Tx = getDb()) {
  const now = new Date();
  const roles = await db.userRole.findMany({
    where: {
      role: { code: { in: ["DOCTOR", "NURSE"] }, isActive: true }, revokedAt: null, pendingApproval: false, validFrom: { lte: now }, user: { status: "ACTIVE" },
      AND: [{ OR: [{ validTo: null }, { validTo: { gt: now } }] }, { OR: [{ branchId }, { department: { branchId } }] }],
    },
    select: { role: { select: { code: true } }, department: { select: { name: true } }, user: { select: { id: true, name: true } } }, orderBy: { user: { name: "asc" } },
  });
  const people = new Map<string, { id: string; name: string; department: string; isDoctor: boolean }>();
  for (const r of roles) {
    const known = people.get(r.user.id);
    people.set(r.user.id, { ...r.user, department: known?.department ?? r.department?.name ?? "", isDoctor: known?.isDoctor || r.role.code === "DOCTOR" });
  }
  return people;
}

async function bookableVisit(actor: Actor, visitId: string) {
  const access = { ...(await authorize(actor, "encounter", "create")), emergencyPatientIds: [] };
  const visit = uuid(visitId) ? await getDb().visit.findFirst({
    where: { AND: [{ id: visitId }, visitWhere(access)] },
    select: { id: true, visitNumber: true, patientId: true, branchId: true, status: true, startedAt: true, branch: { select: { hospitalId: true, timezone: true } }, admission: { select: { id: true, number: true, status: true } } },
  }) : null;
  if (!visit) throw new Invalid("No such visit in your care.");
  if (visit.admission ? visit.admission.status !== "ADMITTED" : visit.status !== "OPEN") throw new Invalid("This visit has ended. Book from the patient's present visit or admission.");
  return visit;
}

/** What the booking form offers. */
export async function bookingChoices(actor: Actor, visitId: string) {
  const visit = await bookableVisit(actor, visitId);
  const [labels, departments, theatres, surgeries, people, packages] = await Promise.all([
    patientLabels(actor, [visit.patientId]), surgicalDepartments(actor, visit.branchId), theatresOf(visit.branchId), surgeryList(),
    staffOf(visit.branchId),
    getDb().package.findMany({ where: { hospitalId: visit.branch.hospitalId, kind: "SURGERY", isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { visit, patient: labels.get(visit.patientId) ?? null, departments, theatres, surgeries, people: [...people.values()], packages };
}

const surgeryList = async () => (await getDb().surgery.findMany({
  where: { isActive: true, service: { isActive: true } }, select: { id: true, minutes: true, anaesthesia: true, service: { select: { name: true } } }, orderBy: { service: { name: "asc" } },
})).map((s) => ({ id: s.id, name: s.service.name, minutes: s.minutes, anaesthesia: s.anaesthesia }));

export interface When { theatreId: string; date: string; time: string; minutes: number }
export interface NewBooking extends When {
  visitId: string;
  departmentId: string;
  surgeryIds: string[];
  /** Left, right, both or not applicable, for each surgery. */
  sides: Record<string, string>;
  team: { userId: string; role: string }[];
  diagnosis: string;
  anaesthesia: string;
  packageId?: string;
  /** One per form, so a double press books once. */
  requestKey: string;
}

function periodOf(input: When, timeZone: string) {
  const minute = parseClock(input.time);
  if (!isDate(input.date) || minute === null) throw new Invalid("Enter the date and the start time.");
  if (!Number.isInteger(input.minutes) || input.minutes < 5 || input.minutes > 1440) throw new Invalid("The length must be from 5 minutes to 24 hours.");
  const scheduledStart = zonedTime(input.date, minute, timeZone);
  const scheduledEnd = new Date(scheduledStart.getTime() + input.minutes * 60_000);
  if (scheduledEnd < new Date()) throw new Invalid("That time has passed.");
  if (scheduledStart.getTime() > Date.now() + BOOKING_DAYS_AHEAD * 86_400_000) throw new Invalid(`Book at most ${BOOKING_DAYS_AHEAD} days ahead.`);
  return { scheduledStart, scheduledEnd };
}

/** Saves a time in a theatre. The database refuses an overlap; the lock makes two at once wait, not deadlock. */
async function inTheatre<T>(tx: Tx, branchId: string, theatreId: string, save: () => Promise<T>): Promise<T> {
  if (!uuid(theatreId) || !(await theatresOf(branchId, tx)).some((t) => t.id === theatreId)) throw new Invalid("Choose a theatre of this branch.");
  await lock(tx, `theatre:${theatreId}`);
  try {
    return await save();
  } catch (error) {
    if (refusedBy(error, "surgery_booking_no_overlap")) throw new Invalid(OVERLAP);
    throw error;
  }
}

function checkedTeam(team: { userId: string; role: string }[], people: Awaited<ReturnType<typeof staffOf>>, anaesthesia: AnaesthesiaType) {
  const unique = new Map<string, { userId: string; role: TeamRole }>();
  for (const { userId, role } of team) {
    const person = people.get(userId);
    if (!Object.hasOwn(TEAM_ROLES, role) || !person) throw new Invalid("Choose the team from the doctors and nurses of this branch.");
    if (DOCTOR_ROLES.includes(role as TeamRole) && !person.isDoctor) throw new Invalid(`The ${TEAM_ROLES[role as TeamRole].toLowerCase()} must be a doctor.`);
    unique.set(`${userId}:${role}`, { userId, role: role as TeamRole });
  }
  const members = [...unique.values()];
  if (!members.some((m) => m.role === "SURGEON")) throw new Invalid("Choose the surgeon.");
  if (needsAnaesthetist(anaesthesia) && !members.some((m) => m.role === "ANAESTHETIST")) throw new Invalid("Choose the anaesthetist.");
  return members;
}

const leadSurgeon = (b: { surgeryTeamMembers: { role: string; userId: string }[] }) => b.surgeryTeamMembers.find((m) => m.role === "SURGEON")?.userId ?? null;

/** Another surgery of the same admission has already begun. */
const returning = async (tx: Tx, admissionId: string | null, except?: string) => !!admissionId
  && await tx.surgeryBooking.count({ where: { admissionId, startedAt: { not: null }, status: { not: "CANCELLED" }, ...(except ? { id: { not: except } } : {}) } }) > 0;

/**
 * Plans an encounter in the surgical department and in the theatre's, unless the patient is admitted
 * there: it brings the patient under their nurses' care until the surgery, and holds orders.
 */
async function planCare(tx: Tx, actor: Actor, b: Booking) {
  const last = await tx.surgeryBooking.aggregate({ where: { visitId: b.visitId, status: "BOOKED" }, _max: { scheduledStart: true } });
  const inpatient = b.admission?.encounter?.status === "IN_PROGRESS" ? b.admission.encounter.departmentId : null;
  for (const departmentId of new Set([b.departmentId, b.theatre.departmentId ?? b.departmentId])) {
    if (departmentId === inpatient) continue;
    await planAhead(tx, actor, { visitId: b.visitId, patientId: b.patientId, branchId: b.branchId, departmentId, providerId: leadSurgeon(b), startedAt: last._max.scheduledStart ?? b.scheduledStart }, ENCOUNTER_NOTE);
  }
}

/** Ends theatre's encounters of the visit when no surgery of it is left to do. */
async function endCare(tx: Tx, actor: Actor, visitId: string) {
  if (await tx.surgeryBooking.count({ where: { visitId, status: { in: ["BOOKED", "IN_THEATRE", "RECOVERY"] } } })) return;
  await moveEncounters(tx, actor, visitId, ENCOUNTER_NOTE, "end");
}

const accountOf = async (tx: Tx, actor: Actor, b: Booking) =>
  b.admission?.accountId ?? (await openAccount(tx, actor.userId, { id: b.visitId, patientId: b.patientId, branchId: b.branchId })).id;

/** Puts a package on the patient's account with its price. One the account already holds is used again, not charged again. */
async function givePackage(tx: Tx, actor: Actor, b: Booking, packageId: string) {
  const chosen = uuid(packageId) ? await tx.package.findFirst({ where: { id: packageId, hospitalId: b.branch.hospitalId, kind: "SURGERY", isActive: true } }) : null;
  if (!chosen) throw new Invalid("Choose a package from the list.");
  const accountId = await accountOf(tx, actor, b);
  await lock(tx, `package:${accountId}:${chosen.id}`);
  const existing = await tx.patientPackage.findFirst({ where: { accountId, packageId: chosen.id, cancelledAt: null, OR: [{ endsAt: null }, { endsAt: { gte: b.scheduledEnd } }] } });
  if (existing) return existing.id;
  const payer = await payerAt(accountId, new Date(), tx);
  const price = (await pricesOf({ packageIds: [chosen.id] }, { hospitalId: b.branch.hospitalId, branchId: b.branchId, payerId: payer?.payerId }, tx)).get(chosen.id);
  if (!price) throw new Invalid("This package has no price yet. Billing has to enter it first.");
  const given = await tx.patientPackage.create({ data: { accountId, packageId: chosen.id, ...packagePeriod(chosen, b.admission?.admittedAt ?? b.visit.startedAt, b.scheduledStart), createdById: actor.userId } });
  await postCharge(tx, actor.userId, {
    accountId, kind: "PACKAGE", heading: "PACKAGE", description: chosen.name, packageId: chosen.id, unitPrice: price, departmentId: b.departmentId, doctorId: leadSurgeon(b),
    source: { type: "patient_package", id: given.id },
  });
  return given.id;
}

/** Takes a package off, with its price. Not once it has covered something: then Billing decides. */
async function dropPackage(tx: Tx, actor: Actor, patientPackageId: string, bookingId: string, reason: string): Promise<boolean> {
  if (await tx.surgeryBooking.count({ where: { patientPackageId, id: { not: bookingId }, status: { not: "CANCELLED" } } })) return true;
  if (await tx.charge.count({ where: { patientPackageId, reversesId: null } })) return false;
  await tx.patientPackage.update({ where: { id: patientPackageId }, data: { cancelledAt: new Date(), version: { increment: 1 } } });
  const charge = await tx.charge.findFirst({ where: { sourceType: "patient_package", sourceId: patientPackageId, reversesId: null }, select: { id: true } });
  if (charge) await reverseCharge(tx, actor.userId, charge.id, { reason, source: { type: "patient_package_cancelled", id: patientPackageId } });
  return true;
}

/** A package counted from the surgery follows it to its new or real time. */
async function shiftPackage(tx: Tx, b: Booking, surgeryAt: Date) {
  const given = b.patientPackage;
  if (!given || given.package.countFrom === "ADMISSION") return;
  if (await tx.surgeryBooking.count({ where: { patientPackageId: given.id, id: { not: b.id }, status: { not: "CANCELLED" } } })) return;
  await tx.patientPackage.update({ where: { id: given.id }, data: { ...packagePeriod(given.package, b.scheduledStart, surgeryAt), version: { increment: 1 } } });
}

function sideOf(value: unknown) {
  if (!isSide(value)) throw new Invalid("Choose the side of each surgery: left, right, both or not applicable.");
  return value;
}

export async function createBooking(actor: Actor, input: NewBooking) {
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const visit = await bookableVisit(actor, input.visitId);
  if (!(await surgicalDepartments(actor, visit.branchId)).some((d) => d.id === input.departmentId)) throw new Invalid("Choose one of your own surgical departments.");
  await requirePermission(actor, "encounter", "create", { branchId: visit.branchId, departmentId: input.departmentId, patientId: visit.patientId });
  const period = periodOf(input, visit.branch.timezone);
  const diagnosis = text(input.diagnosis, "Diagnosis before surgery", 500);
  if (!Object.hasOwn(ANAESTHESIA_LABEL, input.anaesthesia)) throw new Invalid("Choose the anaesthesia.");
  const anaesthesia = input.anaesthesia as AnaesthesiaType;
  const team = checkedTeam(input.team, await staffOf(visit.branchId), anaesthesia);
  const surgeryIds = [...new Set(input.surgeryIds)];
  const surgeries = surgeryIds.length && surgeryIds.every(uuid) ? await getDb().surgery.count({ where: { id: { in: surgeryIds }, isActive: true, service: { isActive: true } } }) : 0;
  if (!surgeryIds.length || surgeries !== surgeryIds.length) throw new Invalid("Choose at least one surgery from the list.");
  const chosen = surgeryIds.map((surgeryId) => ({ surgeryId, side: sideOf(input.sides[surgeryId]) }));

  const requestKey = `${actor.userId}:${input.requestKey}`;
  return getDb().$transaction(async (tx) => {
    await lock(tx, `theatre-request:${requestKey}`);
    const repeated = await tx.surgeryBooking.findUnique({ where: { requestKey }, select: { id: true, number: true } });
    if (repeated) return repeated;
    if (!(await patientWorkState(visit.patientId, new Date(), tx)).open) throw new Invalid("This patient record is closed. Open the current record.");
    const admissionId = visit.admission?.id ?? null;
    const made = await inTheatre(tx, visit.branchId, input.theatreId, async () => tx.surgeryBooking.create({
      data: {
        number: await nextNumber(tx, visit.branchId, "OTB"), patientId: visit.patientId, visitId: visit.id, admissionId, branchId: visit.branchId, departmentId: input.departmentId,
        theatreId: input.theatreId, ...period, diagnosis, anaesthesia, isReturnToTheatre: await returning(tx, admissionId), requestKey, createdById: actor.userId,
        surgeryBookingProcedures: { create: chosen }, surgeryTeamMembers: { create: team },
      }, include: booking,
    }));
    await planCare(tx, actor, made);
    if (input.packageId) await tx.surgeryBooking.update({ where: { id: made.id }, data: { patientPackageId: await givePackage(tx, actor, made, input.packageId) } });
    await recordAudit(auditOf(actor, "surgery_booking.created", made), tx);
    await announce(tx, "theatre", made.branchId, made.id);
    return { id: made.id, number: made.number };
  });
}

async function save(tx: Tx, actor: Actor, action: string, b: Booking, data: Prisma.SurgeryBookingUncheckedUpdateInput, metadata?: Prisma.InputJsonValue) {
  await change(tx, actor, b.id, data);
  await recordAudit(auditOf(actor, `surgery_booking.${action}`, b, metadata), tx);
  await announce(tx, "theatre", b.branchId, b.id);
}

export async function moveBooking(actor: Actor, id: string, input: When & { reason: string; version: number }) {
  const found = await writable(actor, id);
  const reason = text(input.reason, "Reason for moving", 300);
  const period = periodOf(input, found.branch.timezone);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED"], input.version);
    await inTheatre(tx, b.branchId, input.theatreId, () => save(tx, actor, "moved", b, { theatreId: input.theatreId, ...period, changeReason: reason, timesMoved: { increment: 1 } }));
    await planCare(tx, actor, await tx.surgeryBooking.findUniqueOrThrow({ where: { id }, include: booking }));
    await shiftPackage(tx, b, period.scheduledStart);
  });
}

/** Until the first cut. Returns a note when the package stays on the bill. */
export async function cancelBooking(actor: Actor, id: string, input: { reason: string; version: number }) {
  await writable(actor, id);
  const reason = text(input.reason, "Reason for cancelling", 300);
  return getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED", "IN_THEATRE"], input.version);
    if (await tx.safetyChecklist.count({ where: { bookingId: id, stage: "TIME_OUT" } })) throw new Invalid("The surgery has begun and can only be finished.");
    await save(tx, actor, "cancelled", b, { status: "CANCELLED", changeReason: reason });
    await endCare(tx, actor, b.visitId);
    const dropped = !b.patientPackageId || await dropPackage(tx, actor, b.patientPackageId, id, "The surgery was cancelled");
    return dropped ? "Cancelled." : "Cancelled. The package has already covered charges, so it stays on the bill until Billing decides.";
  });
}

/** Adds someone to the team, or puts them in the place of `memberId`. Nobody is removed without a replacement. */
export async function setTeamMember(actor: Actor, id: string, input: { memberId?: string; userId: string; role: string; version: number }) {
  const found = await writable(actor, id);
  const people = await staffOf(found.branchId);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED", "IN_THEATRE"], input.version);
    const old = input.memberId ? b.surgeryTeamMembers.find((m) => m.id === input.memberId) : undefined;
    if (input.memberId && !old) throw new Invalid("That person is no longer on the team.");
    const role = old?.role ?? input.role;
    checkedTeam([...b.surgeryTeamMembers.filter((m) => m !== old).map(({ userId, role: r }) => ({ userId, role: r })), { userId: input.userId, role }],
      // Someone already on the team stays valid even if they have since left the branch.
      new Map([...b.surgeryTeamMembers.map((m) => [m.userId, { ...m.user, department: "", isDoctor: true }] as const), ...people]), b.anaesthesia);
    if (b.surgeryTeamMembers.some((m) => m.userId === input.userId && m.role === role)) throw new Invalid("That person already has this place on the team.");
    if (old) await tx.surgeryTeamMember.update({ where: { id: old.id }, data: { userId: input.userId } });
    else await tx.surgeryTeamMember.create({ data: { bookingId: id, userId: input.userId, role } });
    await save(tx, actor, "team", b, {}, { userId: input.userId, role, ...(old ? { replaced: old.userId } : {}) });
  });
}

/** A further surgery, before or during the operation. Consent given earlier does not cover it. */
export async function addSurgery(actor: Actor, id: string, input: { surgeryId: string; side: string; version: number }) {
  await writable(actor, id, ["SURGEON"]);
  const side = sideOf(input.side);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED", "IN_THEATRE"], input.version);
    if (b.finishedAt) throw new Invalid("The surgery is finished.");
    const surgery = uuid(input.surgeryId) ? await tx.surgery.findFirst({ where: { id: input.surgeryId, isActive: true, service: { isActive: true } } }) : null;
    if (!surgery) throw new Invalid("Choose a surgery from the list.");
    if (b.surgeryBookingProcedures.some((p) => p.surgeryId === surgery.id)) throw new Invalid("That surgery is already on the booking.");
    await tx.surgeryBookingProcedure.create({ data: { bookingId: id, surgeryId: surgery.id, side } });
    await save(tx, actor, "surgery_added", b, {}, { surgeryId: surgery.id });
  });
}

/** Corrects the side before the first checklist. The consent already given named the old side, so a new one is needed. */
export async function setSide(actor: Actor, id: string, input: { procedureId: string; side: string; version: number }) {
  await writable(actor, id, ["SURGEON"]);
  const side = sideOf(input.side);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED"], input.version);
    const row = b.surgeryBookingProcedures.find((p) => p.id === input.procedureId);
    if (!row) throw new Invalid("Reload the page and try again.");
    if (row.side === side) throw new Invalid("That is already the side.");
    if (row.side && await tx.safetyChecklist.count({ where: { bookingId: id } })) throw new Invalid("The safety checklist has confirmed this side. Cancel this booking and make a new one.");
    await tx.surgeryBookingProcedure.update({ where: { id: row.id }, data: { side, sideChangedAt: new Date() } });
    await save(tx, actor, "side", b, {}, { procedureId: row.id });
  });
}

const currentAdmission = (db: Tx, b: { patientId: string; branchId: string }) => db.admission.findFirst({
  where: { patientId: b.patientId, branchId: b.branchId, status: "ADMITTED" }, select: { id: true, number: true, visitId: true },
});

/** Booked as an out-patient, admitted since: the surgery, its package and its charges belong to the admission. */
export async function joinAdmission(actor: Actor, id: string, version: number) {
  await writable(actor, id);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED"], version);
    const admission = await currentAdmission(tx, b);
    if (!admission || admission.id === b.admissionId) throw new Invalid("The patient has no other admission here.");
    const moves = admission.visitId !== b.visitId;
    const given = moves ? b.patientPackage : null;
    if (given && !(await dropPackage(tx, actor, given.id, id, "The package moved to the admission"))) {
      throw new Invalid("The package has already covered charges on the earlier visit. Billing has to move it first.");
    }
    await save(tx, actor, "admission_joined", b, { admissionId: admission.id, visitId: admission.visitId, isReturnToTheatre: await returning(tx, admission.id, id), ...(given ? { patientPackageId: null } : {}) });
    if (moves) await endCare(tx, actor, b.visitId);
    const now = await tx.surgeryBooking.findUniqueOrThrow({ where: { id }, include: booking });
    await planCare(tx, actor, now);
    if (given) await tx.surgeryBooking.update({ where: { id }, data: { patientPackageId: await givePackage(tx, actor, now, given.packageId) } });
  });
}

// ───── The day of surgery ─────

/** What has been done for a booking, in the form the rules in policy.ts take. */
export async function readinessOf(db: Tx, b: Booking) {
  const [consents, checks, records, sheet] = [
    await db.procedureConsent.findMany({ where: { bookingId: b.id }, select: { id: true, kind: true, createdAt: true } }),
    await db.safetyChecklist.findMany({ where: { bookingId: b.id }, select: { stage: true } }),
    await db.clinicalRecord.findMany({
      where: { surgeryBookingId: b.id, type: { in: ["PRE_ANAESTHESIA", "THEATRE_NOTE"] } },
      select: { type: true, clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1, select: { content: true } } },
    }),
    await db.anaesthesiaRecord.findUnique({ where: { bookingId: b.id }, select: { signedAt: true, fitToLeaveAt: true } }),
  ];
  const signed = (type: string) => records.find((r) => r.type === type)?.clinicalRecordVersions[0]?.content as { outcome?: string } | undefined;
  return {
    anaesthesia: b.anaesthesia,
    fitness: signed("PRE_ANAESTHESIA")?.outcome ?? null,
    // IDs grow with time: a consent older than a surgery added later does not cover it.
    sides: b.surgeryBookingProcedures.every((p) => p.side),
    surgeryConsent: b.surgeryBookingProcedures.every((p) => consents.some((c) => c.kind === "SURGERY" && c.id > p.id && (!p.sideChangedAt || c.createdAt > p.sideChangedAt))),
    anaesthesiaConsent: consents.some((c) => c.kind === "ANAESTHESIA"),
    stages: checks.map((c) => c.stage),
    noteSigned: !!signed("THEATRE_NOTE"), recordSigned: !!sheet?.signedAt && !!sheet.fitToLeaveAt,
  };
}

export async function startSurgery(actor: Actor, id: string, input: { version: number; emergencyReason?: string }) {
  await writable(actor, id);
  const emergency = input.emergencyReason?.trim() ? text(input.emergencyReason, "Reason for the emergency", 300) : null;
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["BOOKED"], input.version);
    const admission = await currentAdmission(tx, b);
    if (admission && admission.id !== b.admissionId) throw new Invalid(`The patient is admitted now (${admission.number}). Move the booking to that admission first.`);
    const missing = startBlockers(await readinessOf(tx, b), !!emergency);
    if (missing.length) throw new Invalid(`Still needed before starting: ${missing.join("; ")}.`);
    const now = new Date();
    await save(tx, actor, "started", b, {
      status: "IN_THEATRE", startedAt: now, isReturnToTheatre: await returning(tx, b.admissionId, id),
      ...(emergency ? { changeReason: [b.changeReason, `Emergency start: ${emergency}`].filter(Boolean).join("\n") } : {}),
    }, emergency ? { emergency: true } : undefined);
    await moveEncounters(tx, actor, b.visitId, ENCOUNTER_NOTE, "start");
    await shiftPackage(tx, b, now);
  });
}

/** Ends the surgery and charges for it once. Returns the surgeries that have no price. */
export async function finishSurgery(actor: Actor, id: string, input: { version: number }): Promise<string[]> {
  await writable(actor, id);
  return getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["IN_THEATRE"], input.version);
    if (b.finishedAt) throw new Invalid("The surgery is already finished.");
    if (!(await readinessOf(tx, b)).stages.includes("TIME_OUT")) throw new Invalid("Record the safety checklist before the first cut.");
    const unpriced = await chargeSurgery(tx, actor, b);
    await save(tx, actor, "finished", b, { finishedAt: new Date() });
    return unpriced;
  });
}

async function chargeSurgery(tx: Tx, actor: Actor, b: Booking): Promise<string[]> {
  const accountId = await accountOf(tx, actor, b);
  const payer = await payerAt(accountId, new Date(), tx);
  const surgeries = b.surgeryBookingProcedures.map((p) => p.surgery.service);
  const theatre = (await tx.service.findMany({ where: { category: "THEATRE", isActive: true, id: { notIn: surgeries.map((s) => s.id) } }, orderBy: { code: "asc" } }))
    .filter((s) => needsAnaesthetist(b.anaesthesia) || !ANAESTHESIA_FEE.test(s.code));
  const prices = await pricesOf({ serviceIds: [...surgeries, ...theatre].map((s) => s.id) }, { hospitalId: b.branch.hospitalId, branchId: b.branchId, payerId: payer?.payerId }, tx);
  const surgeon = leadSurgeon(b);
  const anaesthetist = b.surgeryTeamMembers.find((m) => m.role === "ANAESTHETIST")?.userId ?? null;
  for (const service of [...surgeries, ...theatre]) {
    const unitPrice = prices.get(service.id);
    if (!unitPrice) continue;
    await postCharge(tx, actor.userId, {
      accountId, kind: "SERVICE", heading: service.billHeading, description: service.name, serviceId: service.id, unitPrice, taxPercent: service.taxPercent,
      departmentId: b.departmentId, doctorId: surgeries.includes(service) ? surgeon : ANAESTHESIA_FEE.test(service.code) ? anaesthetist : null,
      source: { type: "surgery_booking", id: b.id, line: service.id },
    });
  }
  return surgeries.filter((s) => !prices.has(s.id)).map((s) => s.name);
}

export async function toRecovery(actor: Actor, id: string, input: { version: number }) {
  await writable(actor, id);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["IN_THEATRE"], input.version);
    if (!b.finishedAt) throw new Invalid("Finish the surgery first.");
    if (!(await readinessOf(tx, b)).stages.includes("SIGN_OUT")) throw new Invalid("Record the safety checklist before leaving theatre.");
    await save(tx, actor, "recovery", b, { status: "RECOVERY" });
  });
}

export async function leaveRecovery(actor: Actor, id: string, input: { version: number }) {
  await writable(actor, id);
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["RECOVERY"], input.version);
    const missing = leaveBlockers(await readinessOf(tx, b));
    if (missing.length) throw new Invalid(`Still needed before leaving recovery: ${missing.join("; ")}.`);
    await save(tx, actor, "completed", b, { status: "COMPLETED" });
    await endCare(tx, actor, b.visitId);
  });
}

// ───── Items used ─────

/** The theatre's own stores, with what they hold that may be used. */
export async function theatreStock(actor: Actor, id: string) {
  const b = await writable(actor, id);
  const today = new Date(new Date().toISOString().slice(0, 10));
  const stores = await getDb().store.findMany({ where: storesOf(b), select: { id: true, name: true }, orderBy: { code: "asc" } });
  const balances = await getDb().stockBalance.findMany({
    where: { storeId: { in: stores.map((s) => s.id) }, quantity: { gt: 0 }, batch: { item: { isActive: true }, recalledAt: null, OR: [{ expiry: null }, { expiry: { gte: today } }] } },
    select: { storeId: true, quantity: true, batch: { select: { item: { select: { id: true, name: true, unit: true } } } } }, take: 2000,
  });
  return stores.map((store) => {
    const items = new Map<string, { id: string; name: string; unit: string; quantity: Prisma.Decimal }>();
    for (const { storeId, quantity, batch: { item } } of balances) {
      if (storeId === store.id) items.set(item.id, { ...item, quantity: quantity.plus(items.get(item.id)?.quantity ?? 0) });
    }
    return { ...store, items: [...items.values()].sort((x, y) => x.name.localeCompare(y.name)).map((i) => ({ ...i, quantity: i.quantity.toString() })) };
  });
}

const storesOf = (b: Booking): Prisma.StoreWhereInput => ({
  branchId: b.branchId, kind: "DEPARTMENT", isActive: true, departmentId: { in: [b.departmentId, ...(b.theatre.departmentId ? [b.theatre.departmentId] : [])] },
});

export async function recordItemsUsed(actor: Actor, id: string, input: { storeId: string; items: { itemId: string; quantity: string }[]; requestKey: string }) {
  const found = await writable(actor, id);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  if (input.items.some((i) => !uuid(i.itemId) || !/^\d{1,6}(\.\d{1,3})?$/.test(i.quantity.trim()))) throw new Invalid("Enter a quantity for each item.");
  // The pharmacy looks the account up for itself, so it must exist before.
  const accountId = await getDb().$transaction((tx) => accountOf(tx, actor, found));
  return getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["IN_THEATRE", "RECOVERY"]);
    const store = uuid(input.storeId) ? await tx.store.findFirst({ where: { AND: [{ id: input.storeId }, storesOf(b)] }, select: { id: true } }) : null;
    if (!store) throw new Invalid("Choose a store of this theatre.");
    const sale = await consumeItems(tx, actor, {
      storeId: store.id, accountId, patientId: b.patientId,
      origin: `theatre:${id}`, requestKey: input.requestKey, items: input.items.map((i) => ({ itemId: i.itemId, quantity: i.quantity.trim() })),
    });
    await recordAudit(auditOf(actor, "surgery_booking.items_used", b, { saleId: sale.id }), tx);
    return sale;
  });
}

/** What the booking's own page needs to change it: people and surgeries. */
export async function changeChoices(actor: Actor, id: string) {
  const b = await writable(actor, id);
  const [people, theatres, surgeries] = await Promise.all([staffOf(b.branchId), theatresOf(b.branchId), surgeryList()]);
  return { people: [...people.values()], theatres, surgeries };
}

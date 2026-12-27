/**
 * Vital readings: one row each time they are taken, for a consultation, a stay on a ward or an
 * operation. A wrong reading is marked as entered in error, never changed or removed.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { auditDenied, authorize, requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { clinicalVisits, writableEncounter } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { readVitals, VITAL_KEYS, type VitalKey } from "./policy";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

/** Where the reading was taken: exactly one of these. */
export interface VitalsPlace {
  encounterId?: string;
  admissionId?: string;
  surgeryBookingId?: string;
}

async function writablePlace(actor: Actor, place: VitalsPlace) {
  const ids = [place.encounterId, place.admissionId, place.surgeryBookingId].filter((id): id is string => !!id);
  if (ids.length !== 1 || !uuid(ids[0])) throw new Invalid("Reload the page and try again.");
  if (place.encounterId) {
    const encounter = await writableEncounter(actor, place.encounterId, "update");
    if (encounter.status !== "PLANNED" && encounter.status !== "IN_PROGRESS") throw new Invalid("This encounter is closed and cannot be changed.");
    return { patientId: encounter.patientId, visitId: encounter.visitId, branchId: encounter.branchId, encounterId: encounter.id };
  }
  if (place.admissionId) {
    const stay = await getDb().admission.findUnique({ where: { id: place.admissionId }, select: { id: true, patientId: true, visitId: true, branchId: true, dischargedAt: true } });
    if (!stay) throw new Invalid("No such admission.");
    await requireAtBranch(actor, "admission", "update", stay.branchId, stay.patientId);
    // Reception may change an admission, but not take readings.
    await authorize(actor, "clinical-history", "update");
    if (stay.dischargedAt) throw new Invalid("This patient has been discharged.");
    return { patientId: stay.patientId, visitId: stay.visitId, branchId: stay.branchId, admissionId: stay.id };
  }
  const booking = await getDb().surgeryBooking.findUnique({
    where: { id: place.surgeryBookingId }, select: { id: true, patientId: true, visitId: true, branchId: true, admissionId: true, status: true },
  });
  if (!booking) throw new Invalid("No such operation.");
  await requireAtBranch(actor, "encounter", "update", booking.branchId, booking.patientId);
  if (booking.status === "CANCELLED") throw new Invalid("This operation was cancelled.");
  return { patientId: booking.patientId, visitId: booking.visitId, branchId: booking.branchId, admissionId: booking.admissionId, surgeryBookingId: booking.id };
}

export type TypedVitals = Partial<Record<VitalKey | "cardiacRhythm" | "note", string>>;

/** `at` is for readings written down earlier, up to a day ago; without it, now. */
export async function recordVitals(actor: Actor, place: VitalsPlace, typed: TypedVitals, at?: Date) {
  const where = await writablePlace(actor, place);
  const read = readVitals(typed);
  if ("problem" in read) throw new Invalid(read.problem);
  const { branchId, ...ids } = where;
  const now = new Date();
  if (at && (Number.isNaN(at.getTime()) || at > now || at < new Date(now.getTime() - 86_400_000))) throw new Invalid("The time of the reading must be within the last 24 hours.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `vitals:${where.visitId}`);
    // The same numbers from the same person within a minute are a second press of the button.
    const again = await tx.vitalReading.findFirst({
      where: { ...ids, ...read.values, ...(at ? { recordedAt: at } : { recordedAt: { gt: new Date(now.getTime() - 60_000) } }), recordedById: actor.userId, status: "ACTIVE" }, select: { id: true },
    });
    if (again) return again;
    const row = await tx.vitalReading.create({ data: { ...ids, ...read.values, recordedAt: at ?? now, recordedById: actor.userId }, select: { id: true } });
    await recordAudit({ ...by(actor), action: "vitals.recorded", outcome: "SUCCESS", entityType: "vital_reading", entityId: row.id, patientId: ids.patientId, branchId }, tx);
    await announce(tx, where.admissionId ? "ward" : where.surgeryBookingId ? "theatre" : "queue", branchId, row.id);
    return row;
  });
}

/** Marks a reading as entered in error. It stays in the history. */
export async function withdrawVitals(actor: Actor, id: string, reason: string) {
  const reading = uuid(id) ? await getDb().vitalReading.findUnique({ where: { id }, select: { id: true, encounterId: true, admissionId: true, surgeryBookingId: true } }) : null;
  if (!reading) throw new Invalid("No such reading.");
  const where = await writablePlace(actor, reading.surgeryBookingId ? { surgeryBookingId: reading.surgeryBookingId }
    : reading.admissionId ? { admissionId: reading.admissionId } : { encounterId: reading.encounterId! });
  const why = text(reason, "A reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.vitalReading.updateMany({ where: { id, status: "ACTIVE" }, data: { status: "ENTERED_IN_ERROR", errorReason: why } });
    if (!count) throw new Invalid("This reading is already marked as an error.");
    await recordAudit({ ...by(actor), action: "vitals.entered_in_error", outcome: "SUCCESS", entityType: "vital_reading", entityId: id, patientId: where.patientId, branchId: where.branchId }, tx);
    await announce(tx, where.admissionId ? "ward" : where.surgeryBookingId ? "theatre" : "queue", where.branchId, id);
  });
}

export interface VitalsQuestion {
  patientId?: string;
  visitId?: string;
  admissionId?: string;
  surgeryBookingId?: string;
  /** Also those entered in error. */
  withErrors?: boolean;
  take?: number;
}

/** Readings, newest first, for people who look after the patient. */
export async function vitalsOf(actor: Actor, q: VitalsQuestion) {
  const visit = await clinicalVisits(actor);
  const ids = [q.patientId, q.visitId, q.admissionId, q.surgeryBookingId].filter((id): id is string => !!id);
  if (!ids.length || !ids.every(uuid)) {
    await auditDenied(actor, "encounter", "read");
    return [];
  }
  const rows = await getDb().vitalReading.findMany({
    where: {
      visit,
      ...(q.patientId ? { patient: { OR: [{ id: q.patientId }, { mergedIntoId: q.patientId }] } } : {}),
      ...(q.visitId ? { visitId: q.visitId } : {}), ...(q.admissionId ? { admissionId: q.admissionId } : {}), ...(q.surgeryBookingId ? { surgeryBookingId: q.surgeryBookingId } : {}),
      ...(q.withErrors ? {} : { status: "ACTIVE" }),
    } satisfies Prisma.VitalReadingWhereInput,
    include: { recordedBy: { select: { name: true } } }, orderBy: { recordedAt: "desc" }, take: Math.min(q.take ?? 20, 200),
  });
  return rows.map(({ recordedBy, ...r }) => ({
    ...r, ...(Object.fromEntries(VITAL_KEYS.map((k) => [k, r[k] === null ? null : Number(r[k])])) as Record<VitalKey, number | null>), by: recordedBy.name,
  }));
}
export type Reading = Awaited<ReturnType<typeof vitalsOf>>[number];

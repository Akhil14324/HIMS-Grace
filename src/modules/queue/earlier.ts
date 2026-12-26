/**
 * Work left unfinished on an earlier day. Nothing closes by itself: staff close each item with a
 * reason, and only in ways their role already allows on the same record today.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { placeWhere, visitWhere } from "@/modules/access/policy";
import { authorize, permits, type Actor } from "@/modules/access/service";
import { localParts, UPCOMING, zonedTime } from "@/modules/appointments/policy";
import { cancelAppointment, markNoShow } from "@/modules/appointments/service";
import { recordAudit } from "@/modules/audit/service";
import { completeVisit } from "@/modules/care/service";
import { patientLabels } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

import { ACTIVE } from "./policy";
import { cancelEncounter, completeConsultation, queueAction } from "./service";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
/** A consultation under way is finished from its encounter, never cancelled from the queue. */
const NOT_STARTED = ACTIVE.filter((s) => s !== "IN_SERVICE");

/** The start of today where the branch is: as a moment, and as the queue's calendar date. */
function startOfToday(timeZone: string) {
  const { date } = localParts(new Date(), timeZone);
  return { since: zonedTime(date, 0, timeZone), queueDate: new Date(`${date}T00:00:00Z`) };
}

const place = { select: { name: true } } as const;

/** Unfinished work of one branch from before today, limited to what the caller may close or see to. */
export async function listEarlier(actor: Actor, branch: { id: string; timezone: string }) {
  const { since, queueDate } = startOfToday(branch.timezone);
  const branchId = branch.id;

  const appointments = permits(actor, "appointment", "update")
    ? await getDb().appointment.findMany({
      where: { AND: [
        placeWhere(await authorize(actor, "appointment", "update")) as Prisma.AppointmentWhereInput,
        { branchId, status: { in: UPCOMING }, scheduledStart: { lt: since } },
      ] },
      select: { id: true, number: true, patientId: true, scheduledStart: true, department: place, provider: place },
      orderBy: { scheduledStart: "asc" }, take: 200,
    })
    : [];
  const places = permits(actor, "queue", "update")
    ? await getDb().queueEntry.findMany({
      where: { AND: [
        placeWhere(await authorize(actor, "queue", "update")) as Prisma.QueueEntryWhereInput,
        { branchId, status: { in: NOT_STARTED }, queueDate: { lt: queueDate } },
      ] },
      select: { id: true, patientId: true, queueDate: true, tokenNumber: true, tokenPrefix: true, status: true, department: place, provider: place },
      orderBy: [{ queueDate: "asc" }, { createdAt: "asc" }], take: 200,
    })
    : [];
  const encounters = permits(actor, "encounter", "update")
    ? await getDb().encounter.findMany({
      where: { AND: [
        placeWhere(await authorize(actor, "encounter", "update")) as Prisma.EncounterWhereInput,
        { branchId, createdAt: { lt: since } },
        // A planned one still holding a queue place is closed with that place.
        { OR: [{ status: "IN_PROGRESS" }, { status: "PLANNED", queueEntries: { none: { status: { in: ACTIVE } } } }] },
      ] },
      select: {
        id: true, encounterNumber: true, patientId: true, status: true, createdAt: true, providerId: true,
        department: place, provider: place,
      },
      orderBy: { createdAt: "asc" }, take: 200,
    })
    : [];
  const visits = permits(actor, "visit", "update")
    ? await getDb().visit.findMany({
      where: { AND: [
        visitWhere(await authorize(actor, "visit", "update")),
        { branchId, status: "OPEN", startedAt: { lt: since }, encounters: { none: { status: { in: ["PLANNED", "IN_PROGRESS"] } } } },
      ] },
      select: { id: true, visitNumber: true, patientId: true, startedAt: true, department: place },
      orderBy: { startedAt: "asc" }, take: 200,
    })
    : [];

  const all = [...appointments, ...places, ...encounters, ...visits];
  await recordAudit({
    actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: "earlier.list",
    outcome: "SUCCESS", entityType: "queue_entry", branchId, metadata: { results: all.length },
  });
  const labels = await patientLabels(actor, all.map((r) => r.patientId));
  const named = <T extends { patientId: string }>(rows: T[]) => rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null }));
  return { appointments: named(appointments), places: named(places), encounters: named(encounters), visits: named(visits) };
}

const zoneOf = { select: { branch: { select: { timezone: true } } } } as const;

/** Whether the item is really from before today. The step that follows checks who may act on it. */
async function isEarlier(kind: string, id: string): Promise<boolean> {
  if (!uuid(id)) return false;
  if (kind === "appointment") {
    const a = await getDb().appointment.findUnique({ where: { id }, select: { scheduledStart: true, department: zoneOf } });
    return !!a && a.scheduledStart < startOfToday(a.department.branch.timezone).since;
  }
  if (kind === "place") {
    const q = await getDb().queueEntry.findUnique({ where: { id }, select: { queueDate: true, department: zoneOf } });
    return !!q && q.queueDate < startOfToday(q.department.branch.timezone).queueDate;
  }
  if (kind === "encounter") {
    const e = await getDb().encounter.findUnique({ where: { id }, select: { createdAt: true, department: zoneOf } });
    return !!e && e.createdAt < startOfToday(e.department.branch.timezone).since;
  }
  if (kind === "visit") {
    const v = await getDb().visit.findUnique({ where: { id }, select: { startedAt: true, branch: { select: { timezone: true } } } });
    return !!v && v.startedAt < startOfToday(v.branch.timezone).since;
  }
  return false;
}

export async function closeEarlier(actor: Actor, kind: string, id: string, outcome: string, reason: string) {
  const why = text(reason, "Reason for closing", 300);
  if (!(await isEarlier(kind, id))) throw new Invalid("This is not unfinished work from an earlier day.");

  if (kind === "appointment" && outcome === "no-show") return markNoShow(actor, id, why);
  if (kind === "appointment" && outcome === "cancel") return cancelAppointment(actor, id, why);
  if (kind === "place" && outcome === "cancel") {
    // The permission check and the version check are the queue's own.
    const entry = await getDb().queueEntry.findUniqueOrThrow({ where: { id }, select: { version: true } });
    return queueAction(actor, id, "cancel", entry.version, why);
  }
  if (kind === "encounter" && outcome === "cancel") return cancelEncounter(actor, id, why);
  if (kind === "encounter" && outcome === "complete") return completeConsultation(actor, id, true, why);
  if (kind === "visit" && outcome === "end") return completeVisit(actor, id, why);
  throw new Invalid("That step is not possible for this item.");
}

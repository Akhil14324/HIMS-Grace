/** Today's patients of a doctor or department, with what helps to choose the next one. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { encounterWhere, grantsFor, placeWhere } from "@/modules/access/policy";
import { authorize, type Actor } from "@/modules/access/service";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { consultationsPaid } from "@/modules/billing/gates";
import { getDb } from "@/server/db/client";

import { personOf } from "./service";

const SHOWN = 60;

/**
 * Encounters planned today and any still under way. `done` shows today's completed ones instead,
 * which load only when asked for.
 */
export async function dayList(actor: Actor, input: { branchId: string; timeZone: string; mine: boolean; done: boolean }) {
  const access = await authorize(actor, "encounter", "read");
  const { date } = localParts(new Date(), input.timeZone);
  const today = { gte: zonedTime(date, 0, input.timeZone), lt: zonedTime(addDays(date, 1), 0, input.timeZone) };
  const rows = await getDb().encounter.findMany({
    where: { AND: [
      encounterWhere(access), placeWhere(access) as Prisma.EncounterWhereInput,
      { branchId: input.branchId, visit: { type: { not: "INPATIENT" } } },
      input.done ? { status: "COMPLETED", endedAt: today } : { OR: [{ status: "PLANNED", createdAt: today }, { status: "IN_PROGRESS" }] },
      // A patient waiting for any doctor of the department is everybody's.
      input.mine ? { OR: [{ providerId: actor.userId }, ...(input.done ? [] : [{ providerId: null, status: "PLANNED" as const }])] } : {},
    ] },
    select: {
      id: true, status: true, createdAt: true, startedAt: true, endedAt: true, providerId: true, consultationKind: true, department: { select: { name: true } }, provider: { select: { name: true } },
      visit: { select: {
        id: true, reason: true, type: true, appointment: { select: { reason: true } },
        patient: { select: { id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, dobEstimated: true } },
        vitalReadings: { where: { status: "ACTIVE" }, select: { id: true }, take: 1 },
        serviceRequests: {
          where: { status: { not: "CANCELLED" } },
          select: { clinicalRecords: { where: { type: { in: ["LAB_REPORT", "RADIOLOGY_REPORT"] }, clinicalRecordVersions: { some: { status: "SIGNED" } } }, select: { id: true }, take: 1 } },
        },
      } },
      queueEntries: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, tokenPrefix: true, tokenNumber: true, status: true, priority: true, createdAt: true, completedAt: true, version: true, appointment: { select: { reason: true } } } },
    },
    orderBy: input.done ? { endedAt: "desc" } : { createdAt: "asc" }, take: SHOWN,
  });
  await recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: "encounter.list", outcome: "SUCCESS", entityType: "encounter", metadata: { results: rows.length } });
  const paid = await consultationsPaid(rows.flatMap((r) => (r.status === "PLANNED" ? [r.id] : [])));
  const list = rows.map(({ visit, queueEntries: [place], ...r }) => ({
    ...r, place: place ?? null, patient: personOf(visit.patient), reason: visit.reason ?? place?.appointment?.reason ?? visit.appointment?.reason ?? null,
    emergency: visit.type === "EMERGENCY", vitals: visit.vitalReadings.length > 0, mine: r.providerId === actor.userId,
    paymentDue: paid.get(r.id)?.paid === false,
    asked: visit.serviceRequests.length, reported: visit.serviceRequests.filter((s) => s.clinicalRecords.length).length,
  }));
  if (input.done) return list;
  const rank = { EMERGENCY: 2, URGENT: 1, ROUTINE: 0 };
  // Under way first, then as the queue calls them: most urgent, then longest waiting.
  return list.sort((a, b) => Number(b.status === "IN_PROGRESS") - Number(a.status === "IN_PROGRESS")
    || rank[b.place?.priority ?? "ROUTINE"] - rank[a.place?.priority ?? "ROUTINE"] || a.createdAt.getTime() - b.createdAt.getTime());
}
export type DayRow = Awaited<ReturnType<typeof dayList>>[number];

/** The caller's own departments at a branch, for calling the next patient. */
export async function callingDepartments(actor: Actor, branchId: string) {
  const ids = [...new Set(grantsFor(actor.grants, "queue", "update").flatMap((g) => (g.departmentId && g.branchId === branchId ? [g.departmentId] : [])))];
  return ids.length ? getDb().department.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
}

import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { encounterWhere, visitWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

export const hasOpenVisit = async (patientId: string) =>
  (await getDb().visit.count({ where: { patientId, status: "OPEN" } })) > 0;

const place = { select: { name: true, branch: { select: { name: true, timezone: true } } } } as const;

export const visitDetail = {
  id: true, visitNumber: true, patientId: true, branchId: true, type: true, status: true, walkIn: true,
  startedAt: true, endedAt: true, closeReason: true,
  branch: { select: { name: true, timezone: true } },
  department: { select: { name: true } },
  provider: { select: { name: true } },
  appointment: { select: { id: true, number: true } },
} satisfies Prisma.VisitSelect;

export const encounterDetail = {
  id: true, encounterNumber: true, visitId: true, patientId: true, branchId: true, departmentId: true, providerId: true,
  status: true, startedAt: true, endedAt: true, createdAt: true, version: true,
  department: place,
  provider: { select: { name: true } },
  visit: { select: { visitNumber: true, status: true } },
} satisfies Prisma.EncounterSelect;

export const visitsScoped = (access: Access, patientId: string) =>
  getDb().visit.findMany({
    // A record and those merged into it share one history.
    where: { AND: [{ OR: [{ patientId }, { patient: { mergedIntoId: patientId } }] }, visitWhere(access)] },
    select: visitDetail,
    orderBy: { startedAt: "desc" },
    take: 100,
  });

export const encountersScoped = (access: Access, patientId: string) =>
  getDb().encounter.findMany({
    where: { AND: [{ OR: [{ patientId }, { visit: { patient: { mergedIntoId: patientId } } }] }, encounterWhere(access)] },
    select: encounterDetail,
    orderBy: { startedAt: "desc" },
    take: 100,
  });

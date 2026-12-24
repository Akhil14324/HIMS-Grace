import "server-only";

import { encounterWhere, visitWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

export const hasOpenVisit = async (patientId: string) =>
  (await getDb().visit.count({ where: { patientId, status: "OPEN" } })) > 0;

export const visitsScoped = (access: Access, patientId: string) =>
  getDb().visit.findMany({
    // A record and those merged into it share one history.
    where: { AND: [{ OR: [{ patientId }, { patient: { mergedIntoId: patientId } }] }, visitWhere(access)] },
    select: { id: true, visitNumber: true, branchId: true, type: true, status: true, startedAt: true },
    orderBy: { startedAt: "desc" },
    take: 100,
  });

export const encountersScoped = (access: Access, patientId: string) =>
  getDb().encounter.findMany({
    where: { AND: [{ OR: [{ patientId }, { visit: { patient: { mergedIntoId: patientId } } }] }, encounterWhere(access)] },
    select: { id: true, encounterNumber: true, branchId: true, departmentId: true, status: true, startedAt: true },
    orderBy: { startedAt: "desc" },
    take: 100,
  });

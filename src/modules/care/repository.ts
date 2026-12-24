import "server-only";

import { encounterWhere, visitWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

export const visitsScoped = (access: Access, patientId: string) =>
  getDb().visit.findMany({
    where: { AND: [{ patientId }, visitWhere(access)] },
    select: { id: true, visitNumber: true, branchId: true, type: true, status: true, startedAt: true },
    orderBy: { startedAt: "desc" },
    take: 100,
  });

export const encountersScoped = (access: Access, patientId: string) =>
  getDb().encounter.findMany({
    where: { AND: [{ patientId }, encounterWhere(access)] },
    select: { id: true, encounterNumber: true, branchId: true, departmentId: true, status: true, startedAt: true },
    orderBy: { startedAt: "desc" },
    take: 100,
  });

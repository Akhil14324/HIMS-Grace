import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { workItemWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

import { UNFINISHED } from "./policy";

/** A request with the tasks the reader may see. */
export const requestDetail = (visible: Prisma.WorkItemWhereInput) => ({
  id: true, number: true, patientId: true, status: true, priority: true, createdAt: true, clinicalNote: true,
  service: { select: { name: true } },
  branch: { select: { timezone: true } },
  sourceDepartment: { select: { name: true } },
  requestedBy: { select: { name: true } },
  routingRule: { select: { routingRuleSteps: { select: { stepKey: true, service: { select: { name: true } } } } } },
  workItems: {
    where: visible,
    orderBy: { number: "asc" as const },
    select: {
      id: true, number: true, visitId: true, stepKey: true, status: true, version: true, dueAt: true,
      destinationDepartmentId: true, sourceDepartmentId: true, requestedById: true,
      rejectionReason: true, cancelReason: true, outcome: true, completionNote: true,
      pendingOn: true, priority: true, createdAt: true, acceptedAt: true, completedAt: true,
      completedBy: { select: { name: true } },
      service: { select: { name: true, labTestSetup: { select: { id: true } }, module: { select: { code: true } } } },
      destinationDepartment: { select: { name: true } },
      assignedUser: { select: { name: true } },
      workItemDocuments: { select: { id: true, documentType: true, isMandatory: true, satisfiedAt: true }, orderBy: { documentType: "asc" as const } },
      workItemDependenciesAsWorkItem: { select: { dependsOn: { select: { status: true } } } },
      workItemEvents: {
        select: { id: true, occurredAt: true, type: true, toStatus: true, details: true, actor: { select: { name: true } } },
        orderBy: { occurredAt: "desc" as const },
      },
    },
  },
}) satisfies Prisma.ServiceRequestSelect;

export type RequestRow = Prisma.ServiceRequestGetPayload<{ select: ReturnType<typeof requestDetail> }>;
export type TaskRow = RequestRow["workItems"][number];

export const countUnfinished = (patientId: string) => getDb().workItem.count({
  where: { patientId, status: { in: UNFINISHED } },
});

export const workItemsScoped = (access: Access) =>
  getDb().workItem.findMany({
    where: workItemWhere(access),
    select: {
      id: true, number: true, patientId: true, branchId: true, destinationDepartmentId: true,
      status: true, priority: true, dueAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

/** Which rule steps of these requests have a task, as "request:step". No task data. */
export async function stepsWithTasks(requestIds: string[]) {
  const rows = await getDb().workItem.findMany({ where: { requestId: { in: requestIds } }, select: { requestId: true, stepKey: true } });
  return new Set(rows.map((r) => `${r.requestId}:${r.stepKey}`));
}

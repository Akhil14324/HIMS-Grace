import "server-only";

import { workItemWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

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

export const countUnfinished = (patientId: string) => getDb().workItem.count({
  where: { patientId, status: { in: ["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD"] } },
});

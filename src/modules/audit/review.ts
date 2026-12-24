/** Reading the audit log, limited to what the reader's role reaches. No screen uses it yet. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { authorize, type Actor } from "@/modules/access/service";
import { getDb } from "@/server/db/client";

export async function listAudit(actor: Actor, limit = 100) {
  const { grants } = await authorize(actor, "audit-log", "read");
  const db = getDb();
  const newest = { orderBy: { occurredAt: "desc" }, take: Math.min(limit, 500) } as const;
  if (grants.some((g) => g.scope === "INSTALLATION")) return db.auditLog.findMany(newest);

  const any: Prisma.AuditLogWhereInput[] = [];
  for (const grant of grants) {
    if (grant.scope === "HOSPITAL") {
      const branches = await db.branch.findMany({ where: { hospitalId: grant.hospitalId! }, select: { id: true } });
      const branchIds = branches.map((b) => b.id);
      const staff = await db.userRole.findMany({
        where: { OR: [{ hospitalId: grant.hospitalId }, { branchId: { in: branchIds } }] },
        select: { userId: true },
      });
      // Entries at its branches, plus branchless ones (such as sign-ins) by its staff.
      any.push({ branchId: { in: branchIds } }, { branchId: null, actorId: { in: staff.map((s) => s.userId) } });
    } else if (grant.scope === "DEPARTMENT") {
      const items = await db.workItem.findMany({ where: { destinationDepartmentId: grant.departmentId! }, select: { id: true } });
      any.push({ entityType: "work_item", entityId: { in: items.map((i) => i.id) } });
    }
  }
  return db.auditLog.findMany({ where: { OR: any }, ...newest });
}

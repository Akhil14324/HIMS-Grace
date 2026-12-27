/** Which roles an administrator has changed. No "server-only": the seed and the bootstrap use it. */
import type { Prisma } from "../../generated/prisma/client";

export const ROLE_CHANGED = "role.permissions_changed";
export const ROLE_RESET = "role.permissions_reset";

export async function changedRoleIds(db: Prisma.TransactionClient): Promise<Set<string>> {
  const rows = await db.auditLog.findMany({
    where: { entityType: "role", action: { in: [ROLE_CHANGED, ROLE_RESET] } }, orderBy: { occurredAt: "asc" }, select: { entityId: true, action: true },
  });
  const last = new Map(rows.map((r) => [r.entityId!, r.action]));
  return new Set([...last].filter(([, action]) => action === ROLE_CHANGED).map(([id]) => id));
}

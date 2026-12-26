/**
 * Approving an administrator role from the server, for when no second administrator exists to do it
 * in the application. Only someone holding the database's password can run this.
 */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { ADMIN_ROLES } from "../../src/modules/access/catalogue";

export const waitingAdminRoles = (db: PrismaClient) => db.userRole.findMany({
  where: { pendingApproval: true, revokedAt: null, role: { code: { in: ADMIN_ROLES } }, user: { status: "ACTIVE" } },
  select: {
    id: true, user: { select: { employeeId: true, name: true } },
    role: { select: { name: true } }, hospital: { select: { name: true } },
  },
  orderBy: { createdAt: "asc" },
});

/** No approver is named, as no account approved it; the audit entry says how it happened. */
export async function approveFromServer(db: PrismaClient, userRoleId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.userRole.updateMany({
      where: { id: userRoleId, pendingApproval: true, revokedAt: null, role: { code: { in: ADMIN_ROLES } } },
      data: { pendingApproval: false },
    });
    if (!count) throw new Error("That administrator role is not waiting for approval.");
    await tx.auditLog.create({
      data: {
        action: "role.approved", outcome: "SUCCESS", entityType: "user_role", entityId: userRoleId,
        requestId: "script", metadata: { from: "server" },
      },
    });
  });
}

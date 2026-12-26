import { hashPassword } from "better-auth/crypto";

import { PASSWORD_MAX, PASSWORD_MIN } from "../../src/modules/identity/policy";
import type { PrismaClient } from "../../src/generated/prisma/client";

/** The staff the demonstration loader makes: DEMO1-DOC1 and so on. Never anyone else. */
const DEMO_STAFF = /^DEMO\d-/;

/**
 * Gives every active demonstration staff account the same password, to be used as it is.
 * For demonstration copies only: the caller checks that the database holds nothing else.
 */
export async function setDemoPassword(db: PrismaClient, password: string): Promise<number> {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters. Nothing was changed.`);
  }
  const found = await db.user.findMany({
    where: { status: "ACTIVE", employeeId: { startsWith: "DEMO" } }, select: { id: true, employeeId: true },
  });
  const ids = found.filter((u) => DEMO_STAFF.test(u.employeeId)).map((u) => u.id);
  if (!ids.length) return 0;
  const hash = await hashPassword(password);
  await db.$transaction([
    db.account.updateMany({ where: { userId: { in: ids }, providerId: "credential" }, data: { password: hash } }),
    db.user.updateMany({ where: { id: { in: ids } }, data: { mustChangePassword: false } }),
    db.session.deleteMany({ where: { userId: { in: ids } } }),
    // No actor: this was done from a trusted computer, not by a signed-in user.
    db.auditLog.createMany({
      data: ids.map((entityId) => ({
        action: "user.password_reset", outcome: "SUCCESS" as const, entityType: "user", entityId,
        requestId: crypto.randomUUID(), metadata: { source: "demo-password script" },
      })),
    }),
  ]);
  return ids.length;
}

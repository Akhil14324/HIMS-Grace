import type { PrismaClient } from "../../src/generated/prisma/client";

/**
 * Removes an account's passkeys and authenticator and signs it out. The password is not touched.
 * For a Super Admin who has lost their device and has no second Super Admin to ask.
 */
export async function resetSecondStep(db: PrismaClient, employeeId: string): Promise<void> {
  const user = await db.user.findUnique({ where: { username: employeeId.trim().toLowerCase() } });
  if (!user) throw new Error("No such account. Nothing was changed.");
  await db.$transaction(async (tx) => {
    await tx.passkey.deleteMany({ where: { userId: user.id } });
    await tx.twoFactor.deleteMany({ where: { userId: user.id } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false } });
    // No actor: this was done from a trusted computer, not by a signed-in user.
    await tx.auditLog.create({
      data: {
        action: "user.second_step_reset", outcome: "SUCCESS", entityType: "user", entityId: user.id,
        requestId: crypto.randomUUID(), metadata: { source: "script" },
      },
    });
  });
}

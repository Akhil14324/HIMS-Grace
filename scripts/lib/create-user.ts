/** Creates a sign-in account. Used by the first-administrator script and the browser tests. */
import { hashPassword } from "better-auth/crypto";

import type { PrismaClient } from "../../src/generated/prisma/client";

export interface NewUser {
  employeeId: string;
  name: string;
  email?: string;
  password: string;
  mustChangePassword?: boolean;
  /** A system role to hold, for example SUPER_ADMIN. */
  role?: { code: string; name: string; hospitalId?: string; branchId?: string; departmentId?: string };
}

export async function createUser(db: PrismaClient, input: NewUser): Promise<string> {
  const employeeId = input.employeeId.trim();
  const username = employeeId.toLowerCase();
  const password = await hashPassword(input.password);

  return db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        employeeId,
        username,
        displayUsername: employeeId,
        name: input.name.trim(),
        // Staff without an email get a placeholder on a reserved domain, never mailed.
        email: input.email?.trim().toLowerCase() || `${username}@staff.invalid`,
        emailIsPlaceholder: !input.email?.trim(),
        mustChangePassword: input.mustChangePassword ?? true,
      },
    });
    await tx.account.create({
      data: { userId: user.id, accountId: user.id, providerId: "credential", password },
    });
    if (input.role) {
      const { code, name, ...place } = input.role;
      const role = await tx.role.upsert({ where: { code }, update: {}, create: { code, name, isSystem: true } });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id, ...place } });
    }
    await tx.auditLog.create({
      data: {
        action: "user.created", outcome: "SUCCESS", entityType: "user", entityId: user.id,
        requestId: "script", metadata: { role: input.role?.code ?? null },
      },
    });
    return user.id;
  });
}

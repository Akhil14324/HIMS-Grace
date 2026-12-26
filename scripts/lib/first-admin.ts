/** The first Super Admin, shared by the local script and the production bootstrap. */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { PASSWORD_MAX, PASSWORD_MIN } from "../../src/modules/identity/policy";
import { createUser } from "./create-user";
import type { Prompt } from "./terminal";

export async function hasSuperAdmin(db: PrismaClient): Promise<boolean> {
  const count = await db.userRole.count({
    where: { revokedAt: null, pendingApproval: false, role: { code: "SUPER_ADMIN" }, user: { status: "ACTIVE" } },
  });
  return count > 0;
}

/** Asks for the details and creates the account. Returns the employee ID. */
export async function createFirstAdmin(db: PrismaClient, { ask, askHidden }: Prompt): Promise<string> {
  const employeeId = await ask("Employee ID (letters, digits, . _ -): ");
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(employeeId)) throw new Error("Use 3 to 40 of those characters.");
  const name = await ask("Full name: ");
  if (!name) throw new Error("A name is required.");
  const email = await ask("Email (optional): ");

  const password = await askHidden(`Password (at least ${PASSWORD_MIN} characters): `);
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  }
  if ((await askHidden("Repeat password: ")) !== password) throw new Error("The passwords do not match.");

  await createUser(db, {
    employeeId, name, email, password,
    mustChangePassword: false, // Chosen by the person themselves, just now.
    role: { code: "SUPER_ADMIN", name: "Super Admin" },
  });
  return employeeId;
}

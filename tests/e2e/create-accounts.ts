/** Run by global-setup. Creates accounts with a random password and prints them as JSON. */
import { randomBytes, randomUUID } from "node:crypto";

import { assertLocalDatabase } from "../../prisma/local-only";
import { createAdapter } from "../../src/server/db/adapter";
import { createUser } from "../../scripts/lib/create-user";
import { PrismaClient } from "../../src/generated/prisma/client";

const accounts = {
  STAFF: {},
  LEAVER: {},
  LOCKME: {},
  IDLE: {},
  NEWADMIN: { mustChangePassword: true, role: { code: "SUPER_ADMIN", name: "Super Admin" } },
};

async function main() {
  const db = new PrismaClient({
    adapter: createAdapter(assertLocalDatabase(process.env.TEST_DATABASE_URL)),
  });
  const run = randomUUID().slice(0, 8);
  const password = randomBytes(18).toString("base64url");
  const env: Record<string, string> = { E2E_PASSWORD: password };
  try {
    for (const [key, extra] of Object.entries(accounts)) {
      const employeeId = `E2E-${key}-${run}`;
      await createUser(db, { employeeId, name: `Test ${key}`, password, mustChangePassword: false, ...extra });
      env[`E2E_${key}`] = employeeId;
    }
  } finally {
    await db.$disconnect();
  }
  process.stdout.write(JSON.stringify(env));
}

void main();

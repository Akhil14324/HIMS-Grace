/**
 * Creates the first Super Admin in a local database. Run in your own terminal:
 * npm run auth:create-admin
 * The password is typed here, hidden, and only its hash is stored.
 */
import "dotenv/config";

import { PrismaClient } from "../src/generated/prisma/client";
import { assertLocalDatabase } from "../prisma/local-only";
import { createAdapter } from "../src/server/db/adapter";
import { createFirstAdmin, hasSuperAdmin } from "./lib/first-admin";
import { openTerminal } from "./lib/terminal";

async function main() {
  const terminal = openTerminal();
  const db = new PrismaClient({
    adapter: createAdapter(assertLocalDatabase(process.env.DATABASE_URL)),
  });
  try {
    if (await hasSuperAdmin(db)) throw new Error("A Super Admin already exists. This script only creates the first one.");
    const employeeId = await createFirstAdmin(db, terminal);
    console.log(`Created. Sign in as ${employeeId}; you will be asked to set up two-step verification.`);
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

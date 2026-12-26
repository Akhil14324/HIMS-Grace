/**
 * Recovery for a lost phone or passkey device: npm run auth:reset-second-step, in an interactive
 * terminal, with DATABASE_URL set to the database concerned. See docs/AUTHENTICATION.md.
 * Run it just before the person signs in: until then their password alone lets a new device be added.
 */
import "dotenv/config";

import { PrismaClient } from "../src/generated/prisma/client";
import { createAdapter } from "../src/server/db/adapter";
import { describeTarget } from "./lib/bootstrap";
import { resetSecondStep } from "./lib/second-step";
import { openTerminal } from "./lib/terminal";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const terminal = openTerminal();
  const db = new PrismaClient({ adapter: createAdapter(url) });
  try {
    const { host, database } = describeTarget(url);
    console.log(`Database: ${database} on ${host}`);
    const employeeId = await terminal.ask("Employee ID to reset: ");
    const again = await terminal.ask(`Type ${employeeId} again to remove its passkeys and authenticator: `);
    if (!employeeId || again !== employeeId) throw new Error("The IDs do not match. Nothing was changed.");
    await resetSecondStep(db, employeeId);
    console.log("Done. Sign in now with the same password and set up a passkey.");
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

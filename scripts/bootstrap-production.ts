/**
 * Run once after migrations on a hosted database, and again after upgrades that change roles or
 * modules: npm run db:bootstrap (in your own terminal). See docs/BACKEND_SETUP.md.
 */
import "dotenv/config";

import { PrismaClient } from "../src/generated/prisma/client";
import { createAdapter } from "../src/server/db/adapter";
import { runBootstrap } from "./lib/bootstrap";
import { openTerminal } from "./lib/terminal";

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set (the database owner login).");
  const terminal = openTerminal();
  const db = new PrismaClient({ adapter: createAdapter(url) });
  try {
    await runBootstrap(db, terminal, url);
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

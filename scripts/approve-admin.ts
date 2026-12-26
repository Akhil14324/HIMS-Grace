/**
 * npm run auth:approve-admin, in an interactive terminal, with MIGRATION_DATABASE_URL set to the
 * database concerned. For the case where an administrator role is waiting and no second
 * administrator exists. See docs/AUTHORIZATION.md.
 */
import "dotenv/config";

import { PrismaClient } from "../src/generated/prisma/client";
import { createAdapter } from "../src/server/db/adapter";
import { approveFromServer, waitingAdminRoles } from "./lib/approve-admin";
import { describeTarget } from "./lib/bootstrap";
import { openTerminal } from "./lib/terminal";

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set.");
  const terminal = openTerminal();
  const db = new PrismaClient({ adapter: createAdapter(url) });
  try {
    const { host, database } = describeTarget(url);
    console.log(`Database: ${database} on ${host}`);
    const waiting = await waitingAdminRoles(db);
    if (!waiting.length) return console.log("No administrator role is waiting for approval.");
    for (const request of waiting) {
      console.log(`${request.user.employeeId} (${request.user.name}): ${request.role.name}, ${request.hospital?.name ?? "whole installation"}`);
    }
    const employeeId = await terminal.ask("Employee ID to approve (blank to stop): ");
    const chosen = waiting.filter((r) => r.user.employeeId === employeeId);
    if (!chosen.length) return console.log("Nothing was changed.");
    for (const request of chosen) await approveFromServer(db, request.id);
    console.log(`Approved ${chosen.length} administrator role(s) for ${employeeId}.`);
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

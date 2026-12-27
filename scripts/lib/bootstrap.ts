/**
 * Prepares an empty, migrated database for real use: roles, permissions, the module list and the
 * first Super Admin. No hospitals, patients or other demonstration data.
 */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { hospitalDefaults } from "../../src/modules/organization/defaults";
import { createFirstAdmin, hasSuperAdmin } from "./first-admin";
import { syncModules } from "./sync-modules";
import { syncRoles } from "./sync-roles";
import type { Prompt } from "./terminal";

/** Where a connection string points, without the user name or password. */
export function describeTarget(url: string): { host: string; database: string } {
  const { hostname, port, pathname, searchParams } = new URL(url);
  // A `host` query parameter overrides the hostname, so show what will really be used.
  const host = `${searchParams.get("host") ?? hostname}:${searchParams.get("port") ?? (port || "5432")}`;
  const database = decodeURIComponent(pathname.slice(1));
  if (!database) throw new Error("The database URL does not name a database.");
  return { host, database };
}

export async function runBootstrap(db: PrismaClient, prompt: Prompt, url: string, say: (line: string) => void = console.log) {
  const { host, database } = describeTarget(url);
  say(`Database: ${database} on ${host}`);
  say("This loads roles, permissions and modules. Role permissions are reset to what this code defines.");
  if ((await prompt.ask(`Type the database name (${database}) to continue: `)) !== database) {
    throw new Error("The name does not match. Nothing was changed.");
  }

  await syncRoles(db);
  const modules = await syncModules(db);
  // Hospitals made before prices and approvals existed get their starting rows.
  for (const { id } of await db.hospital.findMany({ select: { id: true } })) await db.$transaction((tx) => hospitalDefaults(tx, id));
  await db.auditLog.create({
    data: { action: "system.bootstrap", outcome: "SUCCESS", entityType: "system", requestId: "script" },
  });
  say(`Loaded ${await db.role.count()} roles, ${await db.permission.count()} permissions and ${modules.size} modules.`);

  if (await hasSuperAdmin(db)) {
    say("An active Super Admin already exists, so no account was created.");
    return;
  }
  say("Creating the first Super Admin.");
  const employeeId = await createFirstAdmin(db, prompt);
  say(`Created. Sign in as ${employeeId}; you will be asked to set up two-step verification.`);
}

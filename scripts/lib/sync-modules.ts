/** Copies the module list into the database. Safe to run again. Returns module IDs by code. */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { moduleRegistry, platformCapabilities } from "../../src/modules/registry";

export async function syncModules(db: PrismaClient): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [entry, isCore] of [
    ...moduleRegistry.map((m) => [m, false] as const),
    ...platformCapabilities.map((m) => [m, true] as const),
  ]) {
    const data = { name: entry.name, category: entry.section, isCore };
    const row = await db.module.upsert({ where: { code: entry.code }, update: data, create: { code: entry.code, ...data } });
    ids.set(entry.code, row.id);
  }
  return ids;
}

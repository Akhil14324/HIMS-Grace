import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/** Everyone asking for the same key waits until the holder's transaction ends. */
export const lock = (tx: Prisma.TransactionClient, key: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

/** True when the database refused a change through the named constraint or trigger message. */
export function refusedBy(error: unknown, name: string): boolean {
  const seen = new Set<unknown>();
  for (let e = error; e && typeof e === "object" && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    if (JSON.stringify(e, Object.getOwnPropertyNames(e)).includes(name)) return true;
  }
  return false;
}

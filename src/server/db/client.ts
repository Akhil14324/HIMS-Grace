import "server-only";

import { PrismaClient } from "@/generated/prisma/client";
import { createAdapter } from "@/server/db/adapter";
import { getDatabaseEnv } from "@/server/env";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** The only way to obtain a database client. */
export function getDb(): PrismaClient {
  globalForPrisma.prisma ??= new PrismaClient({
    adapter: createAdapter(getDatabaseEnv().DATABASE_URL),
    // A discharge or a final bill makes many small calls. The usual 5 seconds is short when the database is in another city.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  });
  return globalForPrisma.prisma;
}

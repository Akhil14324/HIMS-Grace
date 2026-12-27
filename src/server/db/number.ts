import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/** The financial year of a moment in a time zone: "26-27" from 1 April 2026. */
export function financialYear(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(at);
  const of = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const start = of("month") >= 4 ? of("year") : of("year") - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/**
 * The next number of a branch's series, such as OPB-LVCC-26-27-000042. It is taken inside the
 * saving transaction and holds the series until that ends, so a failed save leaves no gap.
 */
export async function nextNumber(tx: Prisma.TransactionClient, branchId: string, kind: string, at = new Date()): Promise<string> {
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { code: true, timezone: true } });
  const year = financialYear(at, branch.timezone);
  const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
    INSERT INTO number_series ("id", "branchId", "kind", "year", "nextNumber")
    VALUES (gen_random_uuid(), ${branchId}::uuid, ${kind}, ${year}, 2)
    ON CONFLICT ("branchId", "kind", "year") DO UPDATE SET "nextNumber" = number_series."nextNumber" + 1
    RETURNING "nextNumber" - 1 AS n`;
  return `${kind}-${branch.code}-${year}-${String(n).padStart(6, "0")}`;
}

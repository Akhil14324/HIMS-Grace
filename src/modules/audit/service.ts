import "server-only";
import { randomUUID } from "node:crypto";

import type { AuditOutcome, Prisma } from "@/generated/prisma/client";
import { getDb } from "@/server/db/client";

export interface AuditEntry {
  action: string;
  outcome: AuditOutcome;
  entityType: string;
  entityId?: string | null;
  actorId?: string | null;
  sessionId?: string | null;
  patientId?: string | null;
  branchId?: string | null;
  requestId?: string;
  /** IDs and field names only: never patient values, and nothing a user typed. */
  metadata?: Prisma.InputJsonValue;
}

/** Pass the transaction when recording a change, so both are saved or neither is. */
export async function recordAudit(entry: AuditEntry, db: Prisma.TransactionClient = getDb()): Promise<void> {
  await db.auditLog.create({ data: { ...entry, requestId: entry.requestId ?? randomUUID() } });
}

/** How many matching entries exist after `since`. */
export function countAudit(action: string, entityId: string, since: Date): Promise<number> {
  return getDb().auditLog.count({ where: { action, entityId, occurredAt: { gt: since } } });
}

export async function lastAuditAt(action: string, entityId: string): Promise<Date | null> {
  const row = await getDb().auditLog.findFirst({
    where: { action, entityId },
    orderBy: { occurredAt: "desc" },
    select: { occurredAt: true },
  });
  return row?.occurredAt ?? null;
}

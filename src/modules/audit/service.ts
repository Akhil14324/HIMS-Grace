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

export interface ChangedBy {
  userId: string;
  sessionId: string | null;
  requestId: string;
}

/** Makes a change and records it in one transaction. `fields` are names only, never values. */
export function auditedChange<T extends { id: string }>(
  by: ChangedBy,
  entry: { action: string; entityType: string; branchId?: string; fields?: string[] },
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return getDb().$transaction(async (tx) => {
    const row = await work(tx);
    await recordAudit({
      action: entry.action, entityType: entry.entityType, entityId: row.id, branchId: entry.branchId,
      outcome: "SUCCESS", actorId: by.userId, sessionId: by.sessionId, requestId: by.requestId,
      metadata: entry.fields ? { fields: entry.fields } : undefined,
    }, tx);
    return row;
  });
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

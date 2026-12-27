/**
 * Clinical documents: notes, assessments, reports and summaries. A draft belongs to its author. A
 * signed version is frozen by the database; a correction is the next version, with a reason. These
 * functions check no permission: the module that owns the document has checked its own.
 */
import "server-only";
import { createHash } from "node:crypto";

import type { Prisma, RecordType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

type Tx = Prisma.TransactionClient;
export type Content = Record<string, Prisma.InputJsonValue | null>;

export interface RecordPlace {
  type: RecordType;
  patientId: string;
  visitId: string;
  branchId: string;
  encounterId?: string | null;
  admissionId?: string | null;
  serviceRequestId?: string | null;
  surgeryBookingId?: string | null;
  departmentId?: string | null;
}

/** Same content, same hash, whatever order the keys were typed in. */
export function contentHash(content: unknown): string {
  const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, ordered(v)])) : value;
  return createHash("sha256").update(JSON.stringify(ordered(content))).digest("hex");
}

/** The versions of a document, newest first. */
export const versionsOf = (recordId: string, db: Tx = getDb()) => db.clinicalRecordVersion.findMany({
  where: { recordId }, orderBy: { number: "desc" },
  include: { author: { select: { name: true } }, signedBy: { select: { name: true } } },
});

/** The current signed version, and the draft if one is open. */
export async function currentOf(recordId: string, db: Tx = getDb()) {
  const rows = await versionsOf(recordId, db);
  return { signed: rows.find((r) => r.status === "SIGNED") ?? null, draft: rows.find((r) => r.status === "DRAFT") ?? null, versions: rows };
}

/** For documents there is one of: the note of an encounter, the report of a request, a summary. */
export async function recordFor(tx: Tx, actorId: string, place: RecordPlace) {
  const key = place.serviceRequestId ? { serviceRequestId: place.serviceRequestId } : place.surgeryBookingId ? { surgeryBookingId: place.surgeryBookingId }
    : place.admissionId ? { admissionId: place.admissionId } : { encounterId: place.encounterId };
  await lock(tx, `record:${place.type}:${Object.values(key)[0]}`);
  return await tx.clinicalRecord.findFirst({ where: { type: place.type, ...key } }) ?? newRecord(tx, actorId, place);
}

/** For documents there are many of: progress and nursing notes. */
export const newRecord = (tx: Tx, actorId: string, place: RecordPlace) => tx.clinicalRecord.create({ data: { ...place, createdById: actorId } });

/**
 * Saves the draft, or starts one. `version` is the draft the person had open; 0 when there was none.
 * `shared` is for a department's report, which one person starts and another finishes.
 */
export async function saveDraft(tx: Tx, actorId: string, recordId: string, input: { content: Content; version: number; reason?: string; shared?: boolean }) {
  await lock(tx, `versions:${recordId}`);
  const { signed, draft } = await currentOf(recordId, tx);
  if (draft) {
    if (!input.shared && draft.authorId !== actorId) throw new Invalid(`${draft.author.name} has a draft of this open.`);
    const { count } = await tx.clinicalRecordVersion.updateMany({
      where: { id: draft.id, version: input.version }, data: { content: input.content as Prisma.InputJsonValue, version: { increment: 1 }, ...(input.reason ? { reason: input.reason } : {}) },
    });
    if (!count) throw new Invalid("This draft was saved in another window. Reload to see it.");
    return tx.clinicalRecordVersion.findUniqueOrThrow({ where: { id: draft.id } });
  }
  if (input.version) throw new Invalid("This draft was signed or removed. Reload.");
  return tx.clinicalRecordVersion.create({ data: {
    recordId, number: (signed?.number ?? 0) + 1, content: input.content as Prisma.InputJsonValue, authorId: actorId, createdById: actorId,
    // Only a correction needs one.
    reason: signed ? text(input.reason ?? "", "Reason for the correction", 300) : null,
  } });
}

/** Gives an unfinished draft to whoever has taken the patient over. The caller has checked that they have. */
export const takeDraft = (tx: Tx, actorId: string, recordId: string) =>
  tx.clinicalRecordVersion.updateMany({ where: { recordId, status: "DRAFT", authorId: { not: actorId } }, data: { authorId: actorId } });

/** Signs the draft. After this nobody can change it. */
export async function signDraft(tx: Tx, actorId: string, recordId: string, version?: number) {
  await lock(tx, `versions:${recordId}`);
  const { draft } = await currentOf(recordId, tx);
  if (!draft) throw new Invalid("There is no draft to sign.");
  if (version !== undefined && draft.version !== version) throw new Invalid("This draft changed since you opened it. Reload and read it again.");
  return tx.clinicalRecordVersion.update({ where: { id: draft.id }, data: {
    status: "SIGNED", signedById: actorId, signedAt: new Date(), contentHash: contentHash(draft.content), version: { increment: 1 },
  } });
}

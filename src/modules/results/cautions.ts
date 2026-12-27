/**
 * What must not be overlooked before a scan: safety questions last answered "yes", and implants put in
 * here. For whoever orders a scan and whoever does it. Kept apart from service.ts because ordering
 * uses it, and results are built on orders.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/server/db/client";

export interface Caution { text: string; at: Date }
/** A pregnancy is over by then. */
const PREGNANCY_DAYS = 300;

export async function scanCautions(patientId: string, exceptRequestId?: string, db: Prisma.TransactionClient = getDb()): Promise<Caution[]> {
  const patient = { OR: [{ id: patientId }, { mergedIntoId: patientId }] };
  const studies = await db.imagingStudy.findMany({
    where: { patient, performedAt: { not: null }, ...(exceptRequestId ? { serviceRequestId: { not: exceptRequestId } } : {}) }, orderBy: { performedAt: "desc" }, take: 50, select: { performedAt: true, safetyAnswers: true },
  });
  const notes = await db.clinicalRecordVersion.findMany({
    where: { status: "SIGNED", record: { patient, type: "THEATRE_NOTE" } }, orderBy: { number: "desc" }, take: 200, select: { recordId: true, signedAt: true, content: true },
  });
  // The newest answer to a question counts.
  const answered = new Map<string, Caution | null>();
  for (const s of studies) {
    const given = s.safetyAnswers as { answers?: Record<string, string>; remark?: string | null } | null;
    for (const [question, answer] of Object.entries(given?.answers ?? {})) {
      if (answered.has(question)) continue;
      const old = /pregnan/i.test(question) && Date.now() - s.performedAt!.getTime() > PREGNANCY_DAYS * 86_400_000;
      answered.set(question, answer === "yes" && !old ? { text: `${question} Yes.${given?.remark ? ` ${given.remark}` : ""}`, at: s.performedAt! } : null);
    }
  }
  const seen = new Set<string>(), implants: Caution[] = [];
  for (const n of notes) {
    if (seen.has(n.recordId)) continue;
    seen.add(n.recordId);
    for (const i of (n.content as { implants?: { name: string }[] }).implants ?? []) implants.push({ text: `Implant: ${i.name}.`, at: n.signedAt! });
  }
  return [...[...answered.values()].filter((c) => c !== null), ...implants];
}

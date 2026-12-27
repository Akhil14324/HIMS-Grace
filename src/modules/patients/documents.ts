/**
 * Papers a patient brings: reports, scans and prescriptions from elsewhere. Whoever may add to the
 * clinical history adds them; whoever may read it opens them. The front desk, which only adds, sees
 * what it added itself.
 */
import "server-only";

import { Invalid, text } from "@/modules/access/errors";
import { AccessDenied, authorize, permits, type Actor } from "@/modules/access/service";
import { isDate } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { DOCUMENTS_PER_PATIENT } from "@/modules/images/policy";
import { keepImage, readImage, withdrawImage } from "@/modules/images/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import * as repository from "./repository";
import { actingBranch, by, writablePatient } from "./write";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

/** Which papers of this patient the person may see: all, their own, or none. */
async function visible(actor: Actor, patientId: string): Promise<{ createdById?: string } | null> {
  if (!uuid(patientId)) return null;
  if (permits(actor, "clinical-history", "read") && await repository.findScoped(await authorize(actor, "clinical-history", "read"), patientId)) return {};
  if (permits(actor, "clinical-history", "create") && permits(actor, "patient", "read") && await repository.findScoped(await authorize(actor, "patient", "read"), patientId)) return { createdById: actor.userId };
  return null;
}

export async function listDocuments(actor: Actor, patientId: string) {
  const which = await visible(actor, patientId);
  if (!which) throw new AccessDenied();
  const rows = await getDb().storedImage.findMany({
    where: { kind: "DOCUMENT", patientId: { in: await repository.groupIds(patientId) }, withdrawnAt: null, ...which }, orderBy: [{ createdAt: "desc" }], take: DOCUMENTS_PER_PATIENT,
    select: { id: true, title: true, documentDate: true, contentType: true, createdAt: true, createdById: true, branch: { select: { name: true, timezone: true } } },
  });
  const people = await getDb().user.findMany({ where: { id: { in: rows.flatMap((r) => r.createdById ?? []) } }, select: { id: true, name: true } });
  return {
    onlyOwn: !!which.createdById,
    rows: rows.map((r) => ({ ...r, title: r.title!, by: people.find((p) => p.id === r.createdById)?.name ?? "", mayRemove: r.createdById === actor.userId || permits(actor, "clinical-history", "update") })),
  };
}

export async function addDocument(actor: Actor, patientId: string, input: { title: string; date: string; file: unknown }) {
  const patient = await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patient.id);
  const title = text(input.title, "What it is", 120);
  if (input.date && (!isDate(input.date) || input.date > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10))) throw new Invalid("The date on the paper cannot be in the future.");
  const image = await readImage(input.file, "DOCUMENT");
  await getDb().$transaction(async (tx) => {
    await lock(tx, `documents:${patient.id}`);
    if (await tx.storedImage.count({ where: { patientId: patient.id, withdrawnAt: null } }) >= DOCUMENTS_PER_PATIENT) throw new Invalid(`Up to ${DOCUMENTS_PER_PATIENT} papers for one patient.`);
    await keepImage(tx, actor, "DOCUMENT", { patientId: patient.id, branchId, title, documentDate: input.date ? new Date(`${input.date}T00:00:00Z`) : null }, image, { patientId: patient.id, branchId });
  });
}

/** Added to the wrong patient, for example. The file is kept, withdrawn, and nobody can open it again. */
export async function removeDocument(actor: Actor, id: string, reason: string) {
  const row = uuid(id) ? await getDb().storedImage.findFirst({ where: { id, kind: "DOCUMENT" }, select: { patientId: true, branchId: true, createdById: true, patient: { select: { mergedIntoId: true } } } }) : null;
  const which = row ? await visible(actor, row.patient!.mergedIntoId ?? row.patientId!) : null;
  if (!row || !which || (row.createdById !== actor.userId && which.createdById)) throw new Invalid("No such paper.");
  await actingBranch(actor, "clinical-history", row.createdById === actor.userId ? "create" : "update", row.patient!.mergedIntoId ?? row.patientId!);
  await getDb().$transaction((tx) => withdrawImage(tx, actor, id, { patientId: row.patientId! }, reason, { patientId: row.patientId!, branchId: row.branchId! }));
}

/** For the address that serves the file. Every opening is recorded. */
export async function mayOpenDocument(actor: Actor, id: string): Promise<boolean> {
  const row = await getDb().storedImage.findFirst({ where: { id, kind: "DOCUMENT", withdrawnAt: null }, select: { patientId: true, branchId: true, createdById: true, patient: { select: { mergedIntoId: true } } } });
  const which = row ? await visible(actor, row.patient!.mergedIntoId ?? row.patientId!) : null;
  if (!row || !which || (which.createdById && which.createdById !== row.createdById)) return false;
  await recordAudit({ ...by(actor), action: "document.open", outcome: "SUCCESS", entityType: "stored_image", entityId: id, patientId: row.patientId!, branchId: row.branchId! });
  return true;
}

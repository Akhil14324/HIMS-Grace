/** Saving and serving pictures. Whoever calls `keepImage` or `withdrawImage` has checked the permission. */
import "server-only";

import type { ImageKind, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { documentType, imageType, LIMITS } from "./policy";

type Tx = Prisma.TransactionClient;
type Owner = { hospitalId: string } | { userId: string } | { serviceRequestId: string } | { patientId: string; branchId: string; title: string; documentDate: Date | null };
const audit = (tx: Tx, actor: Actor, action: string, id: string, about: { patientId?: string; branchId?: string }) =>
  recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType: "stored_image", entityId: id, ...about }, tx);

/** The file of a form, checked. */
export async function readImage(file: unknown, kind: ImageKind) {
  if (!(file instanceof File) || !file.size) throw new Invalid(kind === "DOCUMENT" ? "Choose a file." : "Choose a picture.");
  if (file.size > LIMITS[kind]) throw new Invalid(`The ${kind === "DOCUMENT" ? "file" : "picture"} is too large. Up to ${(LIMITS[kind] / 1_000_000).toFixed(1)} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = kind === "DOCUMENT" ? documentType(bytes) : imageType(bytes);
  if (!contentType) throw new Invalid(kind === "DOCUMENT" ? "Only PDF, JPEG and PNG files can be kept." : "Only JPEG and PNG pictures can be kept.");
  return { bytes, contentType };
}

/** Keeps a picture. A new logo or signature takes the place of the one before, which stays on papers already signed. */
export async function keepImage(tx: Tx, actor: Actor, kind: ImageKind, owner: Owner, image: { bytes: Uint8Array<ArrayBuffer>; contentType: string }, about: { patientId?: string; branchId?: string } = {}) {
  if (kind === "LOGO" || kind === "SIGNATURE") await tx.storedImage.updateMany({ where: { kind, ...owner, withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: actor.userId, withdrawReason: "Replaced" } });
  const row = await tx.storedImage.create({ data: { kind, ...owner, ...image, createdById: actor.userId }, select: { id: true } });
  await audit(tx, actor, `image.${kind.toLowerCase()}_added`, row.id, about);
  return row;
}

export async function withdrawImage(tx: Tx, actor: Actor, id: string, owner: Owner | { patientId: string }, reason: string, about: { patientId?: string; branchId?: string } = {}) {
  const { count } = await tx.storedImage.updateMany({ where: { id, ...owner, withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: actor.userId, withdrawReason: text(reason, "Reason", 300) } });
  if (!count) throw new Invalid("That picture was already removed.");
  await audit(tx, actor, "image.withdrawn", id, about);
}

/** The logo now, or the signature a doctor had at a moment, so that an old paper keeps its own. */
export async function imageOf(owner: { hospitalId: string } | { userId: string }, at?: Date | null): Promise<string | null> {
  const row = await getDb().storedImage.findFirst({
    where: { ...owner, ...(at ? { createdAt: { lte: at }, OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: at } }] } : { withdrawnAt: null }) }, orderBy: { createdAt: "desc" }, select: { id: true },
  });
  return row?.id ?? null;
}

export const scansOf = (serviceRequestId: string) => getDb().storedImage.findMany({
  where: { serviceRequestId, withdrawnAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, createdAt: true },
});

/** Picture IDs of several orders the caller has already shown to be open to the person. */
export async function scanIds(requestIds: string[]): Promise<Map<string, string[]>> {
  const rows = requestIds.length ? await getDb().storedImage.findMany({ where: { serviceRequestId: { in: requestIds }, withdrawnAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, serviceRequestId: true } }) : [];
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.serviceRequestId!, [...(map.get(r.serviceRequestId!) ?? []), r.id]);
  return map;
}

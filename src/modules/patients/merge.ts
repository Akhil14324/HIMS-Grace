/**
 * Merging duplicate records (decision D11, option B): one person asks, a different person
 * approves. Records are linked, not rewritten, so a merge can be reversed.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { hasOpenVisit } from "@/modules/care/service";
import { Invalid, text } from "@/modules/access/errors";
import { covers } from "@/modules/access/policy";
import { auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { hasUnfinishedTask } from "@/modules/work/service";
import { getDb } from "@/server/db/client";

import * as repository from "./repository";
import { actingBranch, by } from "./write";

const side = {
  select: {
    id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, mobile: true, addressLine: true,
    status: true, registeredBranchId: true, registeredBranch: { select: { name: true, hospitalId: true } },
  },
} as const;

export async function requestMerge(actor: Actor, sourceId: string, survivorUhid: string, reason: string) {
  const access = await authorize(actor, "patient", "read");
  const source = await repository.findScoped(access, sourceId);
  const survivorId = await repository.idByUhid(survivorUhid.trim().toUpperCase());
  const survivor = survivorId ? await repository.findScoped(access, survivorId) : null;
  if (!source || !survivor) throw new Invalid("No patient you can open has that Patient ID.");
  const branchId = await actingBranch(actor, "patient-merge", "create");
  if (source.id === survivor.id) throw new Invalid("Choose a different record to keep.");
  if (source.mergedIntoId || survivor.mergedIntoId) throw new Invalid("One of those records is already merged.");
  const why = text(reason, "Reason", 500);
  if (why.length < 10) throw new Invalid("Give a reason of at least 10 characters.");

  await getDb().$transaction(async (tx) => {
    await lockMerges(tx);
    if (await tx.patientMerge.findFirst({ where: { status: "REQUESTED", sourceId: { in: [source.id, survivor.id] } } })) {
      throw new Invalid("A merge is already waiting for one of those records.");
    }
    const merge = await tx.patientMerge.create({ data: { sourceId: source.id, survivorId: survivor.id, reason: why, requestedById: actor.userId } });
    await recordAudit({ ...by(actor), action: "patient.merge_requested", outcome: "SUCCESS", entityType: "patient_merge", entityId: merge.id, patientId: source.id, branchId }, tx);
  });
}

/** Merges are rare, so they simply run one at a time. */
const lockMerges = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('patient-merge'))`;

export async function listMerges(actor: Actor) {
  const { grants } = await authorize(actor, "patient-merge", "read");
  const merges = await getDb().patientMerge.findMany({
    where: { status: { in: ["REQUESTED", "APPROVED"] } },
    include: { source: side, survivor: side, requestedBy: { select: { name: true, employeeId: true } } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 200,
  });
  // Only merges of records registered within the caller's own hospital or branch.
  const own = merges.filter(({ source }) => grants.some((grant) =>
    covers(grant, { hospitalId: source.registeredBranch.hospitalId, branchId: source.registeredBranchId })));
  await recordAudit({ ...by(actor), action: "patient.merge_list", outcome: "SUCCESS", entityType: "patient_merge", metadata: { results: own.length } });
  return own;
}

/** Loads a merge the caller may decide on: an administrator of the retired record's hospital. */
async function decidable(actor: Actor, mergeId: string) {
  await authorize(actor, "patient-merge", "approve");
  const merge = await getDb().patientMerge.findUnique({ where: { id: mergeId }, include: { source: side } });
  if (!merge) throw new Invalid("No such merge request.");
  await requirePermission(actor, "patient-merge", "approve", { hospitalId: merge.source.registeredBranch.hospitalId, patientId: merge.sourceId });
  return merge;
}

/**
 * Points every retired record at the end of its chain of approved merges, so there is never
 * more than one step to follow.
 */
async function relink(tx: Prisma.TransactionClient) {
  const approved = await tx.patientMerge.findMany({ where: { status: "APPROVED" }, select: { sourceId: true, survivorId: true } });
  const next = new Map(approved.map((m) => [m.sourceId, m.survivorId]));
  for (const { sourceId, survivorId } of approved) {
    let end = survivorId;
    while (next.has(end)) end = next.get(end)!;
    await tx.patient.update({ where: { id: sourceId }, data: { status: "MERGED", mergedIntoId: end, version: { increment: 1 } } });
  }
}

export async function approveMerge(actor: Actor, mergeId: string) {
  const merge = await decidable(actor, mergeId);
  if (merge.requestedById === actor.userId) {
    await auditDenied(actor, "patient-merge", "approve", merge.sourceId);
    throw new Invalid("A different person has to approve a merge you asked for.");
  }
  if (await hasOpenVisit(merge.sourceId) || await hasUnfinishedTask(merge.sourceId)) {
    throw new Invalid("The record being retired has an open visit or unfinished task. Finish it first.");
  }
  await getDb().$transaction(async (tx) => {
    await lockMerges(tx);
    const pair = await tx.patient.findMany({ where: { id: { in: [merge.sourceId, merge.survivorId] } }, select: { id: true, status: true, mergedIntoId: true } });
    if (pair.some((p) => p.mergedIntoId)) throw new Invalid("One of those records has since been merged. Reject this request.");
    const { count } = await tx.patientMerge.updateMany({
      where: { id: mergeId, status: "REQUESTED" }, data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() },
    });
    if (!count) throw new Invalid("That request has already been dealt with.");
    // Kept so that a reversal can put the record back as it was.
    await tx.patientHistory.create({ data: {
      patientId: merge.sourceId, changedById: actor.userId, reason: `merge:${mergeId}`, changedFields: ["status", "mergedIntoId"],
      previousValues: { status: pair.find((p) => p.id === merge.sourceId)!.status },
    } });
    await relink(tx);
    await recordAudit({ ...by(actor), action: "patient.merge_approved", outcome: "SUCCESS", entityType: "patient_merge", entityId: mergeId, patientId: merge.sourceId }, tx);
  });
}

export async function rejectMerge(actor: Actor, mergeId: string) {
  const merge = await decidable(actor, mergeId);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.patientMerge.updateMany({ where: { id: mergeId, status: "REQUESTED" }, data: { status: "REJECTED" } });
    if (!count) throw new Invalid("That request has already been dealt with.");
    await recordAudit({ ...by(actor), action: "patient.merge_rejected", outcome: "SUCCESS", entityType: "patient_merge", entityId: mergeId, patientId: merge.sourceId }, tx);
  });
}

export async function reverseMerge(actor: Actor, mergeId: string) {
  const merge = await decidable(actor, mergeId);
  await getDb().$transaction(async (tx) => {
    await lockMerges(tx);
    const { count } = await tx.patientMerge.updateMany({
      where: { id: mergeId, status: "APPROVED" }, data: { status: "REVERSED", reversedById: actor.userId, reversedAt: new Date() },
    });
    if (!count) throw new Invalid("Only an approved merge can be reversed.");
    const before = await tx.patientHistory.findFirst({ where: { patientId: merge.sourceId, reason: `merge:${mergeId}` } });
    const status = (before?.previousValues as { status?: "ACTIVE" })?.status ?? "ACTIVE";
    await tx.patient.update({ where: { id: merge.sourceId }, data: { status, mergedIntoId: null, version: { increment: 1 } } });
    await relink(tx);
    await recordAudit({ ...by(actor), action: "patient.merge_reversed", outcome: "SUCCESS", entityType: "patient_merge", entityId: mergeId, patientId: merge.sourceId }, tx);
  });
}

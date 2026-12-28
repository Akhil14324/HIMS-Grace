/** "Break glass": read-only access to one patient for a short time, reviewed afterwards. */
import "server-only";

import type { ReviewOutcome } from "@/generated/prisma/client";
import { everywhere, grantsFor, EMERGENCY_ACCESS_HOURS } from "@/modules/access/policy";
import { authorize, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { resolvePatientId } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

export type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const patient = { select: { uhid: true, givenName: true, familyName: true } };

export async function invokeEmergencyAccess(actor: Actor, uhid: string, reason: string): Promise<Result> {
  const { grants } = await authorize(actor, "emergency-access", "create");
  if (everywhere(grants)) return fail("You can open every patient already. Emergency access is for people who cannot.");
  const why = reason.trim();
  if (why.length < 10 || why.length > 500) return fail("Give a reason of 10 to 500 characters.");
  const patientId = await resolvePatientId(uhid);
  if (!patientId) {
    await recordAudit({ ...by(actor), action: "emergency_access.unknown_patient", outcome: "FAILED", entityType: "emergency_access" });
    return fail("No patient has that Patient ID.");
  }

  const db = getDb();
  const now = new Date();
  const live = { userId: actor.userId, patientId, endedAt: null, expiresAt: { gt: now } };
  const branchId = grants[0].branchId!;

  await db.$transaction(async (tx) => {
    // One live grant per user and patient, even if the button is pressed twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${actor.userId + patientId}))`;
    if (await tx.emergencyAccess.findFirst({ where: live })) return;
    const row = await tx.emergencyAccess.create({
      data: {
        userId: actor.userId, patientId, branchId, reason: why, startedAt: now,
        expiresAt: new Date(now.getTime() + EMERGENCY_ACCESS_HOURS * 3_600_000),
      },
    });
    await recordAudit({ ...by(actor), action: "emergency_access.invoked", outcome: "SUCCESS", entityType: "emergency_access", entityId: row.id, patientId, branchId }, tx);
    await tx.outboxEvent.create({ data: { name: "emergency_access.invoked", payload: { emergencyAccessId: row.id, branchId } } });
  });
  return { ok: true };
}

export async function endEmergencyAccess(actor: Actor, id: string): Promise<Result> {
  return getDb().$transaction(async (tx) => {
    const { count } = await tx.emergencyAccess.updateMany({
      where: { id, userId: actor.userId, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (!count) return fail("That access is not yours or has already ended.");
    await recordAudit({ ...by(actor), action: "emergency_access.ended", outcome: "SUCCESS", entityType: "emergency_access", entityId: id }, tx);
    return { ok: true } as Result;
  });
}

/** The caller's own live grants, only while they may still use them. */
export async function listMyEmergencyAccess(actor: Actor) {
  await authorize(actor, "emergency-access", "create");
  return getDb().emergencyAccess.findMany({
    where: { userId: actor.userId, patientId: { in: actor.emergencyPatientIds }, endedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, patientId: true, reason: true, expiresAt: true },
    orderBy: { startedAt: "desc" },
  });
}

/** Grants awaiting review in the reviewer's hospital, oldest first. Never their own. */
export async function listForReview(actor: Actor) {
  const { grants } = await authorize(actor, "emergency-access", "approve");
  return getDb().emergencyAccess.findMany({
    where: {
      reviewedAt: null,
      userId: { not: actor.userId },
      ...(everywhere(grants) ? {} : { branch: { hospitalId: { in: grants.map((g) => g.hospitalId!) } } }),
    },
    select: {
      id: true, reason: true, startedAt: true, expiresAt: true, endedAt: true, patient,
      user: { select: { name: true, employeeId: true } },
    },
    orderBy: { startedAt: "asc" },
    take: 200,
  });
}

export async function reviewEmergencyAccess(actor: Actor, id: string, outcome: ReviewOutcome, note: string): Promise<Result> {
  const { grants } = await authorize(actor, "emergency-access", "approve");
  if (outcome !== "JUSTIFIED" && outcome !== "NOT_JUSTIFIED") return fail("Choose an outcome.");
  const text = note.trim().slice(0, 500);
  if (outcome === "NOT_JUSTIFIED" && !text) return fail("Say why it was not justified.");
  const place = everywhere(grants) ? {} : { branch: { hospitalId: { in: grantsFor(grants, "emergency-access", "approve").map((g) => g.hospitalId!) } } };

  return getDb().$transaction(async (tx) => {
    const row = await tx.emergencyAccess.findFirst({
      where: { id, reviewedAt: null, userId: { not: actor.userId }, ...place },
    });
    if (!row) return fail("That entry is not waiting for your review.");
    const now = new Date();
    const { count } = await tx.emergencyAccess.updateMany({
      where: { id, reviewedAt: null },
      // Reviewing also closes access that is still open and was not justified.
      data: {
        reviewedById: actor.userId, reviewedAt: now, reviewOutcome: outcome, reviewNote: text || null,
        ...(outcome === "NOT_JUSTIFIED" && !row.endedAt ? { endedAt: now } : {}),
      },
    });
    if (!count) return fail("Someone else has just reviewed it.");
    await recordAudit({ ...by(actor), action: "emergency_access.reviewed", outcome: "SUCCESS", entityType: "emergency_access", entityId: id, patientId: row.patientId, branchId: row.branchId, metadata: { outcome } }, tx);
    return { ok: true } as Result;
  });
}

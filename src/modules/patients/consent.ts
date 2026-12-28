/**
 * Consent and privacy records. Nothing here is implied by registering, and registration never
 * waits for it. Records are only ever added; the latest for each purpose is the current one.
 */
import "server-only";

import { code, Invalid, text } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, type Actor } from "@/modules/access/service";
import { auditedChange, recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { ageOn, CHILD_UNDER, CONSENT_STATUSES } from "./policy";
import * as repository from "./repository";
import { actingBranch, by, writablePatient } from "./write";

/** The newest approved version of each purpose that is still in use. */
export async function currentPolicies() {
  const approved = await getDb().consentPolicy.findMany({
    where: { approvedAt: { not: null } },
    orderBy: { approvedAt: "desc" },
  });
  const latest = new Map<string, (typeof approved)[number]>();
  for (const policy of approved) if (!latest.has(policy.purpose)) latest.set(policy.purpose, policy);
  return [...latest.values()].filter((p) => p.isActive).sort((a, b) => Number(b.isNotice) - Number(a.isNotice) || a.title.localeCompare(b.title));
}

export async function recordConsent(
  actor: Actor, patientId: string,
  input: { purpose: string; status: string; givenBy: string; contactId: string; note: string },
) {
  const patient = await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  const policy = (await currentPolicies()).find((p) => p.purpose === input.purpose);
  if (!policy) throw new Invalid("There is no approved wording for that. Ask an administrator.");
  const status = CONSENT_STATUSES.find((s) => s === input.status);
  if (!status) throw new Invalid("Choose what the answer was.");
  if (status === "WITHDRAWN" && policy.isNotice) throw new Invalid("A privacy notice cannot be withdrawn.");
  const note = input.note.trim().slice(0, 300) || null;
  const ids = await repository.groupIds(patientId);

  let givenBy: "PATIENT" | "GUARDIAN" | null = null;
  let contactId: string | null = null;
  if (status === "UNAVAILABLE") {
    if (!note) throw new Invalid("Say why it could not be obtained.");
  } else {
    givenBy = input.givenBy === "PATIENT" ? "PATIENT" : input.givenBy ? "GUARDIAN" : null;
    if (!givenBy) throw new Invalid("Choose who answered: the patient or a guardian.");
    if (givenBy === "GUARDIAN") {
      const guardian = (await repository.contacts(ids)).find((c) => c.id === input.contactId && c.isGuardian && c.isActive);
      if (!guardian) throw new Invalid("Choose a guardian recorded for this patient.");
      contactId = guardian.id;
    } else if (!patient.dateOfBirth || ageOn(patient.dateOfBirth, new Date()) < CHILD_UNDER) {
      throw new Invalid(`A guardian has to answer for a patient under ${CHILD_UNDER} or of unknown age.`);
    }
  }

  await getDb().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"consent:" + patientId + policy.purpose}))`;
    let version = policy.version;
    if (status === "WITHDRAWN") {
      const last = await tx.patientConsent.findFirst({
        where: { patientId: { in: ids }, purpose: policy.purpose }, orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      });
      if (last?.status !== "GIVEN") throw new Invalid("There is no granted consent to withdraw.");
      version = last.noticeVersion; // What is withdrawn is what was agreed to.
    }
    const row = await tx.patientConsent.create({
      data: { patientId, purpose: policy.purpose, noticeVersion: version, status, givenBy, contactId, note, recordedById: actor.userId, branchId },
    });
    await recordAudit({
      ...by(actor), action: "consent.recorded", outcome: "SUCCESS", entityType: "patient_consent", entityId: row.id,
      patientId, branchId, metadata: { purpose: policy.purpose, version, status },
    }, tx);
  });
}

/** Newest first, across merged records. For callers that have already checked access. */
export const consentHistory = (ids: string[]) => getDb().patientConsent.findMany({
  where: { patientId: { in: ids } },
  select: {
    id: true, purpose: true, noticeVersion: true, status: true, givenBy: true, note: true, recordedAt: true,
    contact: { select: { name: true, relationship: true } },
    recordedBy: { select: { name: true, employeeId: true } },
  },
  orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
});

/* The wording. The Super Admin drafts it; a Hospital Admin approves it for hospital management. */

export async function listPolicies(actor: Actor) {
  await authorize(actor, "organisation", "create");
  return getDb().consentPolicy.findMany({
    include: { createdBy: { select: { name: true } }, approvedBy: { select: { name: true } } },
    orderBy: [{ purpose: "asc" }, { createdAt: "desc" }],
  });
}

export const canApprovePolicies = (actor: Actor) =>
  grantsFor(actor.grants, "organisation", "update").some((g) => g.scope === "HOSPITAL" || g.scope === "INSTALLATION");

export async function draftPolicy(actor: Actor, input: { purpose: string; version: string; title: string; statement: string; isNotice: boolean }) {
  // Wording covers every hospital, so only an installation-wide grant may draft it.
  await authorize(actor, "organisation", "create");
  if (!grantsFor(actor.grants, "organisation", "create").some((g) => g.scope === "INSTALLATION")) {
    await auditDenied(actor, "organisation", "create");
    throw new AccessDenied();
  }
  const data = {
    purpose: code(input.purpose.replace(/\s+/g, "_"), "Code"), version: text(input.version, "Version", 30),
    title: text(input.title, "Title"), statement: text(input.statement, "Wording", 4000),
    isNotice: input.isNotice, createdById: actor.userId,
  };
  const existing = await getDb().consentPolicy.findFirst({ where: { purpose: data.purpose } });
  if (existing) data.isNotice = existing.isNotice;
  await auditedChange(actor, { action: "consent_policy.drafted", entityType: "consent_policy" }, (tx) => tx.consentPolicy.create({ data }));
}

export async function changePolicy(actor: Actor, id: string, change: "approve" | "stop" | "resume") {
  await authorize(actor, "organisation", "update");
  if (!canApprovePolicies(actor)) {
    await auditDenied(actor, "organisation", "update");
    throw new AccessDenied();
  }
  const policy = await getDb().consentPolicy.findUnique({ where: { id } });
  if (!policy) throw new Invalid("No such wording.");
  if (change === "approve" && policy.createdById === actor.userId) throw new Invalid("A different person has to approve wording you drafted.");
  await auditedChange(actor, { action: `consent_policy.${change === "approve" ? "approved" : change === "stop" ? "stopped" : "resumed"}`, entityType: "consent_policy" }, async (tx) => {
    if (change === "approve") {
      const { count } = await tx.consentPolicy.updateMany({ where: { id, approvedAt: null }, data: { approvedById: actor.userId, approvedAt: new Date() } });
      if (!count) throw new Invalid("That version is already approved.");
    } else {
      await tx.consentPolicy.updateMany({ where: { purpose: policy.purpose }, data: { isActive: change === "resume" } });
    }
    return { id };
  });
}

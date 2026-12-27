/** Who may read and write the clinical side of an admission. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { grantsFor } from "@/modules/access/policy";
import { authorize, loadActor, permits, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { admissionInReach, admissionWhere, writableAdmission } from "@/modules/inpatient/service";
import { getDb } from "@/server/db/client";


export type Tx = Prisma.TransactionClient;
export const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
export type AdmissionRow = Awaited<ReturnType<typeof admissionInReach>>;
const at = (a: AdmissionRow) => ({ hospitalId: a.branch.hospitalId, branchId: a.branchId });

/** Notes, charts and assessments: the desk and billing open the admission, but not these. */
export async function clinicalAdmission(actor: Actor, id: string) {
  await authorize(actor, "clinical-history", "read");
  return admissionInReach(actor, id);
}

/** A doctor or nurse who has the patient in their care, while the stay lasts. */
export async function wardAdmission(actor: Actor, id: string) {
  await authorize(actor, "clinical-history", "update");
  return writableAdmission(actor, id);
}

/** Completing an encounter is what only doctors may do, so it tells them from nurses. */
export const isDoctorAt = (actor: Actor, a: AdmissionRow) => permits(actor, "encounter", "approve", at(a));
export const requireDoctorOf = (actor: Actor, a: AdmissionRow) => requirePermission(actor, "encounter", "approve", { ...at(a), patientId: a.patientId });

/** Whether another person now looks after this patient too, for a second check. Nothing is recorded. */
export async function alsoCares(userId: string, admissionId: string) {
  const other = await loadActor(userId);
  const grants = grantsFor(other.grants, "clinical-history", "update").length ? grantsFor(other.grants, "admission", "update") : [];
  if (!grants.length) return false;
  return !!(await getDb().admission.count({ where: { id: admissionId, ...admissionWhere({ userId, grants, emergencyPatientIds: [] }) } }));
}

export const auditOf = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, a: { patientId: string | null; branchId: string }) =>
  recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType, entityId, patientId: a.patientId, branchId: a.branchId }, tx);

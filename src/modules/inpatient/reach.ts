/** Who may open and change an admission. Shared by the files of this module; its nursing, theatre and discharge parts use it too. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { covers, grantsFor, visitWhere, type Access } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

export type Tx = Prisma.TransactionClient;
export const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
export const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
export const STALE = "Someone else changed this admission. Reload and try again.";

/** Desk and billing roles see their branch's admissions; clinical roles those of patients in their care. */
export const admissionWhere = (access: Access): Prisma.AdmissionWhereInput => ({ visit: visitWhere(access) });

const row = {
  id: true, number: true, patientId: true, visitId: true, branchId: true, accountId: true, departmentId: true, encounterId: true, kind: true, status: true, mainDoctorId: true,
  secondDoctorId: true, admittedAt: true, dischargedAt: true, dischargeDecidedAt: true, version: true, branch: { select: { hospitalId: true, timezone: true } },
} satisfies Prisma.AdmissionSelect;
export type AdmissionRow = Prisma.AdmissionGetPayload<{ select: typeof row }>;

/** An admission the person may open, or a refusal that looks the same as a missing one. */
export async function admissionInReach(actor: Actor, id: string): Promise<AdmissionRow> {
  const access = await authorize(actor, "admission", "read");
  const found = uuid(id) ? await getDb().admission.findFirst({ where: { AND: [{ id }, admissionWhere(access)] }, select: row }) : null;
  if (!found) {
    await auditDenied(actor, "admission", "read");
    throw new Invalid("No such admission.");
  }
  return found;
}

/** An open admission that the person may change: a doctor or nurse who has the patient in their care. */
export async function writableAdmission(actor: Actor, id: string): Promise<AdmissionRow> {
  await authorize(actor, "admission", "update");
  const found = await admissionInReach(actor, id);
  await requirePermission(actor, "admission", "update", { hospitalId: found.branch.hospitalId, branchId: found.branchId, patientId: found.patientId });
  if (found.status !== "ADMITTED") throw new Invalid("This admission has ended.");
  return found;
}

/** Everything that changes an admission takes this first, so bed days, moves and discharge follow one another. */
export const lockAdmission = (tx: Tx, id: string) => lock(tx, `admission:${id}`);

/** Raises the version of an open admission, with changes, or refuses when the screen was out of date. */
export async function touchAdmission(tx: Tx, actor: Actor, id: string, version: number, data: Prisma.AdmissionUncheckedUpdateManyInput = {}) {
  const { count } = await tx.admission.updateMany({ where: { id, version, status: "ADMITTED" }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
  if (!count) throw new Invalid(STALE);
}

/** Adds to the admission's history. `details` holds IDs only; what a person typed goes in `note`. */
export const addEvent = (tx: Tx, actor: Actor, admissionId: string, type: string, details: Record<string, string | null> = {}, note: string | null = null) =>
  tx.admissionEvent.create({ data: { admissionId, type, details, note, createdById: actor.userId } });

export const auditAdmission = (tx: Tx, actor: Actor, action: string, a: { id: string; patientId: string; branchId: string }) =>
  recordAudit({ ...by(actor), action, outcome: "SUCCESS", entityType: "admission", entityId: a.id, patientId: a.patientId, branchId: a.branchId }, tx);

export interface Ward { branchId: string; hospitalId: string; departmentId: string | null }

/** Beds belong to no patient. A nurse or doctor looks after the wards of their own department; the desk may only reserve. */
export function mayManageBeds(actor: Actor, ward: Ward, reserving = false): boolean {
  const place = { hospitalId: ward.hospitalId, branchId: ward.branchId };
  const actions = reserving ? (["update", "approve", "create"] as const) : (["update", "approve"] as const);
  return actions.some((action) => grantsFor(actor.grants, "admission", action)
    .some((g) => covers(g, place) && (g.scope !== "ASSIGNED" || !ward.departmentId || g.departmentId === ward.departmentId)));
}

export async function requireBeds(actor: Actor, ward: Ward, reserving = false) {
  if (mayManageBeds(actor, ward, reserving)) return;
  await auditDenied(actor, "admission", "update");
  throw new AccessDenied();
}

/** Who works at a pharmacy counter, and which sales a person may open. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { everywhere, patientWhere, type Access } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { requireStore } from "@/modules/stores/service";

/**
 * The person dispenses at this pharmacy store. For a sale to a patient the patient must also have
 * been brought to the pharmacy, by a prescription or a ward's request.
 */
export async function requireCounter(actor: Actor, storeId: string, action: "create" | "update", patientId?: string | null) {
  const store = await requireStore(actor, storeId, "update");
  if (store.kind !== "PHARMACY" || !permits(actor, "dispensing", action, { hospitalId: store.branch.hospitalId, branchId: store.branchId, departmentId: store.departmentId ?? actor.grants.find((g) => g.resource === "dispensing" && g.branchId === store.branchId)?.departmentId ?? undefined })) {
    await auditDenied(actor, "dispensing", action, patientId ?? undefined);
    throw new AccessDenied();
  }
  if (patientId) await requireAtBranch(actor, "dispensing", action, store.branchId, patientId);
  return store;
}

/** Sales of one's branch for the pharmacy and billing; for doctors and nurses, those of their patients. */
export function saleWhere(access: Access): Prisma.PharmacySaleWhereInput {
  if (everywhere(access.grants)) return {};
  return { OR: access.grants.map((g): Prisma.PharmacySaleWhereInput => {
    switch (g.scope) {
      case "HOSPITAL": return { branch: { hospitalId: g.hospitalId! } };
      case "BRANCH":
      case "DEPARTMENT": return { branchId: g.branchId! };
      default: return { patient: patientWhere({ userId: access.userId, grants: [g], emergencyPatientIds: [] }) };
    }
  }) };
}

/** The pharmacy's own lists are for those who dispense. */
export const requireDispenser = (actor: Actor) => authorize(actor, "dispensing", "create");

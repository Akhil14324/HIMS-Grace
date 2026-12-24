/** Who may change a patient record, shared by the registration and merge services. */
import "server-only";

import type { Action, Resource } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { AccessDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";

import * as repository from "./repository";

export const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });

/** The branch the caller is acting in for this write; refuses (and audits) when there is none. */
export async function actingBranch(actor: Actor, resource: Resource, action: Action, patientId?: string): Promise<string> {
  const branches = [...new Set(grantsFor(actor.grants, resource, action).flatMap((g) => (g.branchId ? [g.branchId] : [])))];
  let refusal: unknown = new AccessDenied();
  for (const branchId of branches) {
    try {
      await requirePermission(actor, resource, action, { branchId, patientId });
      return branchId;
    } catch (error) {
      refusal = error;
    }
  }
  if (!branches.length) await requirePermission(actor, resource, action, {}); // Records the refusal.
  throw refusal;
}

/** A patient the caller can see and may still add to: merged records are read-only. */
export async function writablePatient(actor: Actor, id: string) {
  const patient = await repository.findScoped(await authorize(actor, "patient", "read"), id);
  if (!patient) throw new Invalid("No such patient.");
  if (patient.mergedIntoId) throw new Invalid("That record has been merged. Use the surviving Patient ID.");
  return patient;
}

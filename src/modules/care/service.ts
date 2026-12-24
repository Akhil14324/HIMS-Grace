import "server-only";

import { authorize, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";

import * as repository from "./repository";

const viewed = (actor: Actor, entityType: string, patientId: string, results: number) =>
  recordAudit({
    action: `${entityType}.list`, outcome: "SUCCESS", entityType, patientId,
    actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId,
    metadata: { results, emergency: actor.emergencyPatientIds.includes(patientId) },
  });

/** For rules that must not act while a patient is being seen. Returns no patient data. */
export const hasOpenVisit = (patientId: string) => repository.hasOpenVisit(patientId);

export async function listVisits(actor: Actor, patientId: string) {
  const visits = await repository.visitsScoped(await authorize(actor, "visit", "read"), patientId);
  await viewed(actor, "visit", patientId, visits.length);
  return visits;
}

export async function listEncounters(actor: Actor, patientId: string) {
  const encounters = await repository.encountersScoped(await authorize(actor, "encounter", "read"), patientId);
  await viewed(actor, "encounter", patientId, encounters.length);
  return encounters;
}

import "server-only";

import { auditDenied, authorize, permits, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";

import * as repository from "./repository";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });

export async function searchPatients(actor: Actor, query: string) {
  const access = await authorize(actor, "patient", "read");
  const text = query.trim();
  if (text.length < 2) return [];
  const results = await repository.searchScoped(access, text);
  // What was typed is patient information, so only the count is kept.
  await recordAudit({ ...by(actor), action: "patient.search", outcome: "SUCCESS", entityType: "patient", metadata: { results: results.length } });
  return results;
}

/** The patient, or null when there is none *or* it is out of the caller's reach. */
export async function getPatient(actor: Actor, id: string) {
  const access = await authorize(actor, "patient", "read");
  const patient = await repository.findScoped(access, id);
  if (!patient) {
    if (await repository.idExists(id)) await auditDenied(actor, "patient", "read", id);
    return null;
  }
  const emergency = access.emergencyPatientIds.includes(id)
    && !(await repository.findScoped({ ...access, emergencyPatientIds: [] }, id));

  // Allergies and history need their own permission, checked against the same patient.
  let history: Awaited<ReturnType<typeof repository.clinicalHistory>> | null = null;
  if (permits(actor, "clinical-history", "read")) {
    const clinical = await authorize(actor, "clinical-history", "read");
    if (await repository.findScoped(clinical, id)) history = await repository.clinicalHistory(id);
  }

  await recordAudit({
    ...by(actor), action: "patient.view", outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id,
    metadata: { emergency, history: !!history },
  });
  return { ...patient, emergency, history };
}

/** For emergency access only, which must name a patient outside the caller's reach. */
export const resolvePatientId = (uhid: string) => repository.idByUhid(uhid.trim().toUpperCase());

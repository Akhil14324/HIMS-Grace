/**
 * The fee for seeing a doctor. It is charged when the patient arrives, or, when no doctor was
 * chosen, when a doctor starts. A free follow-up is charged at nothing, so that the bill says why.
 */
import "server-only";

import type { ConsultationKind, Prisma, VisitType } from "@/generated/prisma/client";
import { feeOf, followUpOf } from "@/modules/pricing/service";
import { getDb } from "@/server/db/client";

import { chargeLeft, openAccount, payerAt, postCharge, reverseCharge } from "./accounts";
import { ZERO } from "./money";

type Tx = Prisma.TransactionClient;
const SOURCE = "encounter";

export const KIND_LABEL: Record<ConsultationKind, string> = {
  FIRST: "First visit", FOLLOW_UP: "Follow-up", EMERGENCY: "Emergency", INPATIENT: "In-patient visit", CROSS: "Cross consultation",
};
/** What a counter may choose. */
export const COUNTER_KINDS: ConsultationKind[] = ["FIRST", "FOLLOW_UP", "EMERGENCY"];

export interface FeeQuestion {
  patientId: string;
  hospitalId: string;
  branchId: string;
  departmentId: string;
  doctorId: string | null;
  visitType: VisitType;
  /** Chosen by a person, instead of the suggestion. */
  kind?: ConsultationKind | null;
  payerId?: string | null;
}

export async function consultationFee(q: FeeQuestion, db: Tx = getDb()) {
  const history = await followUpOf(q, db);
  const suggested: ConsultationKind = q.visitType === "EMERGENCY" ? "EMERGENCY" : history.kind;
  const kind = q.kind ?? suggested;
  const free = kind === "FOLLOW_UP" && history.kind === "FOLLOW_UP" && history.free;
  const fee = q.doctorId ? await feeOf(q.doctorId, kind, q, db) : null;
  // Null: nobody has set a fee for this doctor and kind of visit.
  return { suggested, kind, free, amount: free ? ZERO : fee?.amount ?? null, sharePercent: fee?.sharePercent ?? ZERO };
}

/** Charges the encounter once. Null when there is no doctor yet, or no fee has been set. */
export async function chargeConsultation(tx: Tx, actorId: string, encounterId: string) {
  const encounter = await tx.encounter.findUniqueOrThrow({
    where: { id: encounterId }, include: { visit: { select: { type: true } }, department: { select: { branch: { select: { hospitalId: true } } } }, provider: { select: { name: true } } },
  });
  const account = await openAccount(tx, actorId, { id: encounter.visitId, patientId: encounter.patientId, branchId: encounter.branchId });
  const existing = await tx.charge.findFirst({ where: { sourceType: SOURCE, sourceId: encounterId, reversesId: null } });
  if (existing || !encounter.providerId) return existing;
  const payer = await payerAt(account.id, new Date(), tx);
  const fee = await consultationFee({
    patientId: encounter.patientId, hospitalId: encounter.department.branch.hospitalId, branchId: encounter.branchId, departmentId: encounter.departmentId,
    doctorId: encounter.providerId, visitType: encounter.visit.type, kind: encounter.consultationKind, payerId: payer?.payerId,
  }, tx);
  if (!encounter.consultationKind) await tx.encounter.update({ where: { id: encounterId }, data: { consultationKind: fee.kind } });
  if (!fee.amount) return null;
  return postCharge(tx, actorId, {
    accountId: account.id, kind: "CONSULTATION", heading: "CONSULTATION",
    description: `Consultation, ${fee.free ? "free follow-up" : KIND_LABEL[fee.kind].toLowerCase()}: ${encounter.provider!.name}`,
    unitPrice: fee.amount, departmentId: encounter.departmentId, doctorId: encounter.providerId, doctorSharePercent: fee.sharePercent,
    source: { type: SOURCE, id: encounterId },
  });
}

/** The patient left without being seen. Money already paid is returned through an approved refund. */
export async function unchargeConsultation(tx: Tx, actorId: string, encounterId: string) {
  const charge = await tx.charge.findFirst({ where: { sourceType: SOURCE, sourceId: encounterId, reversesId: null }, select: { id: true } });
  if (!charge || (await chargeLeft(tx, charge.id)).lte(0)) return;
  await reverseCharge(tx, actorId, charge.id, { reason: "The patient left without being seen", source: { type: `${SOURCE}_cancelled`, id: encounterId } });
}

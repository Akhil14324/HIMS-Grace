/**
 * Whether work may start before it is paid for. Only self-paying out-patients pay first, and only
 * while the branch's setting says so. Emergencies never wait for money.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

import { settledAccounts } from "./accounts";
import { sum } from "./money";

type Tx = Prisma.TransactionClient;

export interface Gate {
  /** False only when the work has to wait for the counter. */
  paid: boolean;
  /** Nothing was charged for it, because no price or doctor is set. The counter should be told. */
  noPrice: boolean;
}

async function gatesOf(sourceType: "encounter" | "service_request", ids: string[], db: Tx): Promise<Map<string, Gate>> {
  const gates = new Map<string, Gate>();
  if (!ids.length) return gates;
  const where = { id: { in: ids } };
  const subjects = sourceType === "encounter"
    ? (await db.encounter.findMany({ where, select: { id: true, branchId: true, consultationKind: true, visit: { select: { type: true } }, queueEntries: { where: { priority: "EMERGENCY" }, select: { id: true }, take: 1 } } }))
      .map((e) => ({ id: e.id, branchId: e.branchId, type: e.visit.type, urgent: e.consultationKind === "EMERGENCY" || !!e.queueEntries.length }))
    : (await db.serviceRequest.findMany({ where, select: { id: true, branchId: true, priority: true, visit: { select: { type: true } } } }))
      .map((r) => ({ id: r.id, branchId: r.branchId, type: r.visit?.type, urgent: r.priority === "EMERGENCY" }));
  const payFirst = new Map<string, boolean>();
  for (const branchId of new Set(subjects.map((s) => s.branchId))) {
    payFirst.set(branchId, await settingOf(sourceType === "encounter" ? "billing.payBeforeConsultation" : "billing.payBeforeTests", { branchId }, db));
  }
  const select = { id: true, sourceId: true, accountId: true, patientAmount: true, patientPackageId: true, billLine: { select: { id: true } }, reversals: { select: { patientAmount: true } } } as const;
  const charges = await db.charge.findMany({ where: { sourceType, sourceId: { in: ids }, reversesId: null }, select });
  const packages = await db.charge.findMany({ where: { sourceType: "patient_package", sourceId: { in: charges.flatMap((c) => c.patientPackageId ?? []) }, reversesId: null }, select });
  // On a bill means dealt with: a bill is saved only when it is paid, or its due or payer is agreed.
  const waiting = (c: (typeof charges)[number]) => !c.billLine && c.patientAmount.plus(sum(c.reversals.map((r) => r.patientAmount))).gt(0);
  const unpaid = charges.filter((c) => waiting(c) || packages.some((p) => p.sourceId === c.patientPackageId && waiting(p)));
  const settled = await settledAccounts([...new Set(unpaid.map((c) => c.accountId))], db);
  for (const s of subjects) {
    const due = unpaid.find((c) => c.sourceId === s.id);
    gates.set(s.id, {
      paid: !due || s.type !== "OUTPATIENT" || s.urgent || !payFirst.get(s.branchId) || settled.has(due.accountId),
      noPrice: !charges.some((c) => c.sourceId === s.id),
    });
  }
  return gates;
}

const NONE: Gate = { paid: true, noPrice: true };

/** For the queue and before a doctor starts. */
export const consultationsPaid = (encounterIds: string[], db: Tx = getDb()) => gatesOf("encounter", encounterIds, db);
export const consultationPaid = async (tx: Tx, encounterId: string) => (await consultationsPaid([encounterId], tx)).get(encounterId) ?? NONE;

/** For the laboratory and radiology: a whole list at once, or one order before it is started. */
export const ordersPaid = (requestIds: string[], db: Tx = getDb()) => gatesOf("service_request", requestIds, db);
export const orderPaid = async (tx: Tx, serviceRequestId: string) => (await ordersPaid([serviceRequestId], tx)).get(serviceRequestId) ?? NONE;

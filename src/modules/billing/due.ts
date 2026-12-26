/** The answer of `orderPaid` for a whole list at once, for showing "Payment due". The work itself asks `orderPaid`. */
import "server-only";

import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

import { D, sum } from "./money";

/** Which of these orders of one branch still have to be paid for. */
export async function ordersDue(requestIds: string[], branchId: string): Promise<Set<string>> {
  const db = getDb();
  if (!requestIds.length || !await settingOf("billing.payBeforeTests", { branchId })) return new Set();
  const now = new Date();
  const orders = await db.serviceRequest.findMany({ where: { id: { in: requestIds }, priority: { not: "EMERGENCY" }, visit: { type: "OUTPATIENT" } }, select: { id: true } });
  const charges = await db.charge.findMany({ where: { sourceType: "service_request", sourceId: { in: orders.map((o) => o.id) }, reversesId: null }, select: { sourceId: true, accountId: true } });
  const accountId = { in: [...new Set(charges.map((c) => c.accountId))] };
  if (!accountId.in.length) return new Set();
  const [payers, charged, paid, allowed] = await Promise.all([
    db.accountPayer.findMany({ where: { accountId, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }], payer: { type: { not: "SELF" } } }, select: { accountId: true } }),
    db.charge.groupBy({ by: ["accountId"], where: { accountId }, _sum: { patientAmount: true } }),
    db.payment.groupBy({ by: ["accountId", "kind"], where: { accountId, payerId: null }, _sum: { amount: true } }),
    db.approvalRequest.groupBy({ by: ["accountId"], where: { accountId, kind: "DUE", status: { in: ["APPROVED", "USED"] } }, _max: { amount: true } }),
  ]);
  const covered = new Set(payers.map((p) => p.accountId));
  const owing = new Set(accountId.in.filter((id) => {
    if (covered.has(id)) return false;
    const received = sum(paid.filter((p) => p.accountId === id).map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0))));
    const owes = D(charged.find((c) => c.accountId === id)?._sum.patientAmount ?? 0).minus(received);
    return owes.gt(allowed.find((a) => a.accountId === id)?._max.amount ?? 0);
  }));
  return new Set(charges.filter((c) => owing.has(c.accountId)).map((c) => c.sourceId));
}

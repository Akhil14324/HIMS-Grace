/**
 * What every hospital starts with: a standard price list and approval limits. Existing rows are left
 * alone, so it is safe to repeat. No "server-only": the seed and the bootstrap use it.
 */
import type { ApprovalKind, Prisma } from "../../generated/prisma/client";

/** Demonstration values (docs/BUILD_BLUEPRINT.md). An administrator changes them. Empty means no limit. */
const LIMITS: [role: string, kind: ApprovalKind, maxPercent: number | null, maxAmount: number | null][] = [
  ["BILLING_HEAD", "CONCESSION", 10, null], ["BILLING_HEAD", "DUE", null, 10_000], ["BILLING_HEAD", "REFUND", null, 10_000],
  ["BILLING_HEAD", "CANCELLATION", null, 10_000], ["BILLING_HEAD", "CREDIT_LIMIT", null, 50_000], ["BILLING_HEAD", "DISCHARGE_OVERRIDE", null, null],
  ...(["CONCESSION", "DUE", "REFUND", "CANCELLATION", "CREDIT_LIMIT", "DISCHARGE_OVERRIDE"] as ApprovalKind[]).map((kind) => ["HOSPITAL_ADMIN", kind, null, null] as [string, ApprovalKind, null, null]),
];

export async function hospitalDefaults(tx: Prisma.TransactionClient, hospitalId: string): Promise<void> {
  if (!(await tx.priceList.findFirst({ where: { hospitalId, isStandard: true } }))) {
    await tx.priceList.create({ data: { hospitalId, code: "STANDARD", name: "Standard prices", isStandard: true } });
  }
  await tx.approvalLimit.createMany({
    data: LIMITS.map(([roleCode, kind, maxPercent, maxAmount]) => ({ hospitalId, roleCode, kind, maxPercent, maxAmount })), skipDuplicates: true,
  });
}

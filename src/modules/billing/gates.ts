/** Whether an order must be paid for before the work may start. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { settingOf } from "@/modules/settings/service";

import { isSettled, payerAt } from "./accounts";
import { accountOfRequest } from "./orders";

export interface OrderPaid { paid: boolean; reason: "paid" | "exempt" | "no-price" | "due" }

/** Only a self-paying out-patient pays first. Emergencies, in-patients and patients with a payer never wait. */
export async function orderPaid(tx: Prisma.TransactionClient, serviceRequestId: string): Promise<OrderPaid> {
  const request = await tx.serviceRequest.findUniqueOrThrow({ where: { id: serviceRequestId }, select: { priority: true, branchId: true, visit: { select: { type: true } } } });
  if (request.priority === "EMERGENCY" || (request.visit && request.visit.type !== "OUTPATIENT") || !await settingOf("billing.payBeforeTests", { branchId: request.branchId }, tx)) {
    return { paid: true, reason: "exempt" };
  }
  const accountId = await accountOfRequest(tx, serviceRequestId);
  if (!accountId) return { paid: true, reason: "no-price" };
  if (await payerAt(accountId, new Date(), tx)) return { paid: true, reason: "exempt" };
  return await isSettled(accountId, tx) ? { paid: true, reason: "paid" } : { paid: false, reason: "due" };
}

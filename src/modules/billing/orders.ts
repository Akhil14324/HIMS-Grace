/**
 * The charge that follows an order for a test, scan or service. It is made when the order reaches a
 * department, so the counter and the ward see it without anyone typing it, and taken back when the
 * order is cancelled or refused. A service with no price makes no charge; the counter says so.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { pricesOf } from "@/modules/pricing/service";

import { chargeLeft, openAccount, payerAt, postCharge, reverseCharge } from "./accounts";
import type { Numeric } from "./money";

type Tx = Prisma.TransactionClient;
const SOURCE = "service_request";

/** A price or discount given at the counter, for a service that allows it. The counter has checked that. */
export interface GivenPrice {
  unitPrice?: Numeric;
  discount?: Numeric;
}

export async function chargeRequest(tx: Tx, actorId: string, requestId: string, given: GivenPrice = {}) {
  const request = await tx.serviceRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { service: true, branch: { select: { hospitalId: true } }, workItems: { select: { destinationDepartmentId: true }, orderBy: { number: "asc" }, take: 1 } },
  });
  if (!request.visitId) return null;
  const account = await openAccount(tx, actorId, { id: request.visitId, patientId: request.patientId, branchId: request.branchId });
  const payer = await payerAt(account.id, new Date(), tx);
  const price = given.unitPrice ?? (await pricesOf({ serviceIds: [request.serviceId] }, { hospitalId: request.branch.hospitalId, branchId: request.branchId, payerId: payer?.payerId }, tx)).get(request.serviceId);
  if (price === undefined) return null;
  return postCharge(tx, actorId, {
    accountId: account.id, kind: "SERVICE", heading: request.service.billHeading, description: request.service.name, serviceId: request.serviceId,
    quantity: request.quantity, unitPrice: price, discount: given.discount, taxPercent: request.service.taxPercent, departmentId: request.workItems[0]?.destinationDepartmentId ?? null,
    source: { type: SOURCE, id: request.id },
  });
}

/** Safe to repeat: the second time there is nothing left to take back. */
export async function unchargeRequest(tx: Tx, actorId: string, requestId: string, reason: string) {
  const charge = await tx.charge.findFirst({ where: { sourceType: SOURCE, sourceId: requestId, reversesId: null }, select: { id: true } });
  // Part of it may have been taken back at the counter already.
  if (!charge || (await chargeLeft(tx, charge.id)).lte(0)) return null;
  return reverseCharge(tx, actorId, charge.id, { reason, source: { type: `${SOURCE}_cancelled`, id: requestId } });
}

/** The account an order is charged to, for asking whether it is paid. */
export const accountOfRequest = async (tx: Tx, requestId: string) =>
  (await tx.charge.findFirst({ where: { sourceType: SOURCE, sourceId: requestId, reversesId: null }, select: { accountId: true } }))?.accountId ?? null;

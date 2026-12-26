/**
 * Accounts, charges and balances. These functions take the caller's transaction and check no
 * permission: the module that does the work (a counter, the laboratory, a ward) has checked its own
 * and charges for it here. Everything a person does with money is in service.ts, which checks.
 */
import "server-only";

import type { BillHeading, ChargeKind, Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { announce } from "@/modules/events/service";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";
import { getDb } from "@/server/db/client";

import { D, lineAmounts, paise, reversalAmounts, sum, ZERO, type Amount, type Numeric } from "./money";

type Tx = Prisma.TransactionClient;

export const lockAccount = (tx: Tx, accountId: string) => lock(tx, `account:${accountId}`);

/** The visit's account, made on first use. Without a payer the patient pays. */
export async function openAccount(
  tx: Tx, actorId: string, visit: { id: string; patientId: string; branchId: string }, payer?: { payerId: string; coverageId?: string | null } | null,
) {
  await lock(tx, `account-of-visit:${visit.id}`);
  const existing = await tx.patientAccount.findUnique({ where: { visitId: visit.id } });
  if (existing) return existing;
  const account = await tx.patientAccount.create({ data: {
    number: await nextNumber(tx, visit.branchId, "ACC"), branchId: visit.branchId, patientId: visit.patientId, visitId: visit.id, createdById: actorId,
  } });
  if (payer) await tx.accountPayer.create({ data: { accountId: account.id, payerId: payer.payerId, coverageId: payer.coverageId ?? null, effectiveFrom: account.createdAt, createdById: actorId } });
  return account;
}

/** For a customer at the pharmacy or laboratory counter who has no visit. */
export async function openCounterAccount(tx: Tx, actorId: string, branchId: string, who: { patientId?: string | null; name?: string; mobile?: string }) {
  if (!who.patientId && !who.name?.trim()) throw new Invalid("Enter the customer's name.");
  return tx.patientAccount.create({ data: {
    number: await nextNumber(tx, branchId, "ACC"), branchId, patientId: who.patientId ?? null,
    customerName: who.name?.trim().slice(0, 120) || null, customerMobile: who.mobile?.trim().slice(0, 20) || null, createdById: actorId,
  } });
}

/** Who pays at a moment. Null means the patient. */
export async function payerAt(accountId: string, at = new Date(), db: Tx = getDb()) {
  const row = await db.accountPayer.findFirst({
    where: { accountId, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
    include: { payer: true, coverage: true }, orderBy: { effectiveFrom: "desc" },
  });
  return row && row.payer.type !== "SELF" ? row : null;
}

export interface NewCharge {
  accountId: string;
  kind: ChargeKind;
  heading: BillHeading;
  description: string;
  serviceId?: string | null;
  itemId?: string | null;
  batchId?: string | null;
  packageId?: string | null;
  quantity?: Numeric;
  unitPrice: Numeric;
  discount?: Numeric;
  /** False for an item on which no discount is allowed. */
  payerDiscountAllowed?: boolean;
  taxPercent?: Numeric;
  taxIncluded?: boolean;
  departmentId?: string | null;
  doctorId?: string | null;
  doctorSharePercent?: Numeric;
  at?: Date;
  /** What it is for. The same source and line is charged once, however often this is called. */
  source: { type: string; id: string; line?: string };
}

/** How much of a line the patient's package covers. */
async function coverOf(tx: Tx, input: NewCharge, quantity: Amount, at: Date) {
  if (input.kind === "PACKAGE" || input.kind === "CONCESSION") return null;
  const packages = await tx.patientPackage.findMany({
    where: { accountId: input.accountId, cancelledAt: null, startsAt: { lte: at }, OR: [{ endsAt: null }, { endsAt: { gte: at } }] },
    include: { package: { include: { packageItems: { where: { isActive: true } } } } }, orderBy: { startsAt: "asc" },
  });
  for (const held of packages) {
    // A named service or item is a closer match than a whole heading.
    const rules = held.package.packageItems.filter((i) =>
      (i.serviceId && i.serviceId === input.serviceId) || (i.itemId && i.itemId === input.itemId) || i.heading === input.heading);
    const rule = rules.find((i) => i.serviceId || i.itemId) ?? rules[0];
    if (!rule) continue;
    const used = await tx.charge.aggregate({
      where: { patientPackageId: held.id, ...(rule.serviceId ? { serviceId: rule.serviceId } : rule.itemId ? { itemId: rule.itemId } : { heading: rule.heading! }) },
      _sum: { quantity: true, coveredAmount: true },
    });
    const coveredQuantity = rule.maxQuantity ? rule.maxQuantity.minus(used._sum.quantity ?? 0) : quantity;
    const coveredLimit = rule.maxAmount ? rule.maxAmount.minus(used._sum.coveredAmount ?? 0) : null;
    if (coveredQuantity.lte(0) || coveredLimit?.lte(0)) continue;
    return { patientPackageId: held.id, coveredQuantity, coveredLimit };
  }
  return null;
}

/** Adds a charge, or returns the one this source already has. Without an actor, a background job made it. */
export async function postCharge(tx: Tx, actorId: string | null, input: NewCharge) {
  await lockAccount(tx, input.accountId);
  const source = { sourceType: input.source.type, sourceId: input.source.id, sourceLine: input.source.line ?? "" };
  const existing = await tx.charge.findFirst({ where: { ...source, reversesId: null } });
  if (existing) return existing;
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: input.accountId } });
  if (account.status !== "OPEN") throw new Invalid("This account is closed. Nothing more can be charged to it.");
  const at = input.at ?? new Date();
  const quantity = D(input.quantity ?? 1);
  if (quantity.lte(0)) throw new Invalid("Quantity must be more than nothing.");
  const unitPrice = paise(input.unitPrice);
  const payer = input.kind === "CONCESSION" ? null : (await payerAt(account.id, at, tx))?.payer ?? null;
  const covers = payer && (input.kind !== "ITEM" || payer.allowsPharmacy);
  const cover = await coverOf(tx, input, quantity, at);
  const taxPercent = D(input.taxPercent ?? 0);
  const taxIncluded = input.taxIncluded ?? false;
  const amounts = lineAmounts({
    quantity, unitPrice, discount: D(input.discount ?? 0), taxPercent, taxIncluded,
    payerDiscountPercent: covers && input.payerDiscountAllowed !== false ? payer.discountPercent : ZERO,
    payerSharePercent: covers ? payer.payerSharePercent : ZERO,
    coveredQuantity: cover?.coveredQuantity, coveredLimit: cover?.coveredLimit,
  });
  if (input.kind !== "CONCESSION" && amounts.total.lt(0)) throw new Invalid("The discount is more than the price.");
  const charge = await tx.charge.create({ data: {
    ...source, ...amounts, accountId: account.id, kind: input.kind, heading: input.heading, description: input.description.slice(0, 200),
    serviceId: input.serviceId, itemId: input.itemId, batchId: input.batchId, packageId: input.packageId, quantity, unitPrice, taxPercent, taxIncluded,
    patientPackageId: cover?.patientPackageId, payerId: covers ? payer.id : null, departmentId: input.departmentId, doctorId: input.doctorId,
    // The share is of what is really charged, before tax.
    doctorShare: paise(amounts.total.minus(amounts.taxAmount).plus(amounts.coveredAmount).times(input.doctorSharePercent ?? 0).div(100)),
    occurredAt: at, createdById: actorId,
  } });
  await announce(tx, "billing", account.branchId, account.id);
  return charge;
}

/** How much of a charge has not been reversed. */
export async function chargeLeft(tx: Tx, chargeId: string): Promise<Amount> {
  const charge = await tx.charge.findUniqueOrThrow({ where: { id: chargeId }, include: { reversals: { select: { quantity: true } } } });
  return charge.quantity.plus(sum(charge.reversals.map((r) => r.quantity)));
}

/**
 * Takes back all or part of a charge. When it was already on a bill, a credit note is issued for it.
 * The money itself is returned only through an approved refund.
 */
export async function reverseCharge(
  tx: Tx, actorId: string, chargeId: string, input: { quantity?: Numeric; reason: string; source: { type: string; id: string; line?: string }; approvalId?: string },
) {
  const found = await tx.charge.findUnique({ where: { id: chargeId }, select: { accountId: true } });
  if (!found) throw new Invalid("No such charge.");
  await lockAccount(tx, found.accountId);
  const repeated = await tx.charge.findFirst({ where: { reversesId: chargeId, sourceType: input.source.type, sourceId: input.source.id, sourceLine: input.source.line ?? "" } });
  if (repeated) return repeated;
  const original = await tx.charge.findUniqueOrThrow({ where: { id: chargeId }, include: { reversals: true, billLine: true, account: { select: { branchId: true } } } });
  if (original.reversesId) throw new Invalid("A reversal cannot be reversed.");
  const left = original.quantity.plus(sum(original.reversals.map((r) => r.quantity)));
  const quantity = D(input.quantity ?? left);
  if (quantity.lte(0) || quantity.gt(left)) throw new Invalid(left.gt(0) ? `Only ${left} can still be taken back.` : "This was already taken back.");
  const reason = input.reason.trim();
  if (!reason) throw new Invalid("Give a reason.");
  const amounts = reversalAmounts(original, original.reversals, quantity);
  const reversal = await tx.charge.create({ data: {
    accountId: original.accountId, kind: original.kind, heading: original.heading, description: original.description, serviceId: original.serviceId,
    itemId: original.itemId, batchId: original.batchId, packageId: original.packageId, patientPackageId: original.patientPackageId,
    taxPercent: original.taxPercent, taxIncluded: original.taxIncluded, payerId: original.payerId, departmentId: original.departmentId, doctorId: original.doctorId,
    ...amounts, sourceType: input.source.type, sourceId: input.source.id, sourceLine: input.source.line ?? "", reversesId: original.id,
    reason: reason.slice(0, 300), createdById: actorId,
  } });
  if (original.billLine && amounts.total.lt(0)) {
    await tx.creditNote.create({ data: {
      number: await nextNumber(tx, original.account.branchId, "CRN"), billId: original.billLine.billId, amount: amounts.total.abs(), reason: reason.slice(0, 300),
      approvalId: input.approvalId, createdById: actorId, creditNoteLines: { create: { chargeId: reversal.id } },
    } });
  }
  await announce(tx, "billing", original.account.branchId, original.accountId);
  return reversal;
}

export interface Balance {
  charged: Amount;
  patientCharged: Amount;
  payerCharged: Amount;
  patientPaid: Amount;
  payerPaid: Amount;
  /** Above zero: the patient owes. Below zero: the hospital holds the patient's money. */
  patientOwes: Amount;
  payerOwes: Amount;
  unbilled: Amount;
}

/** Always worked out from the records, never stored. */
export async function balanceOf(accountId: string, db: Tx = getDb()): Promise<Balance> {
  const [charges, payments, unbilled] = await Promise.all([
    db.charge.aggregate({ where: { accountId }, _sum: { total: true, patientAmount: true, payerAmount: true } }),
    db.payment.groupBy({ by: ["kind", "payerId"], where: { accountId }, _sum: { amount: true } }),
    db.charge.aggregate({ where: { accountId, billLine: null, creditNoteLine: null }, _sum: { total: true } }),
  ]);
  const paid = (byPayer: boolean) => sum(payments.filter((p) => !!p.payerId === byPayer)
    .map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0))));
  const patientCharged = D(charges._sum.patientAmount ?? 0);
  const payerCharged = D(charges._sum.payerAmount ?? 0);
  const patientPaid = paid(false);
  const payerPaid = paid(true);
  return {
    charged: D(charges._sum.total ?? 0), patientCharged, payerCharged, patientPaid, payerPaid,
    patientOwes: patientCharged.minus(patientPaid), payerOwes: payerCharged.minus(payerPaid), unbilled: D(unbilled._sum.total ?? 0),
  };
}

/** Whether a source's charge is paid for, or does not have to be: the account owes nothing, or a payer or approved due covers it. */
export async function isSettled(accountId: string, db: Tx = getDb()): Promise<boolean> {
  if (await payerAt(accountId, new Date(), db)) return true;
  const { patientOwes } = await balanceOf(accountId, db);
  if (patientOwes.lte(0)) return true;
  const due = await db.approvalRequest.aggregate({ where: { accountId, kind: "DUE", status: { in: ["APPROVED", "USED"] } }, _max: { amount: true } });
  return patientOwes.lte(due._max.amount ?? 0);
}

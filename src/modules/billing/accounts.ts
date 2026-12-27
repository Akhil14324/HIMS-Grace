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
 * Takes back all or part of several charges of one account together. What was on a bill gets one
 * credit note for each bill. A concession given on those charges is taken back in the same
 * proportion, so that a patient is never credited more than was asked of them.
 * The money itself is returned only through an approved refund.
 */
export async function takeBack(
  tx: Tx, actorId: string, accountId: string, wanted: { chargeId: string; quantity?: Numeric }[],
  why: { reason: string; source: { type: string; id: string; line?: string }; approvalId?: string },
) {
  await lockAccount(tx, accountId);
  const reason = why.reason.trim().slice(0, 300);
  if (!reason) throw new Invalid("Give a reason.");
  const source = (line: string) => ({ sourceType: why.source.type, sourceId: why.source.id, sourceLine: line });
  const { branchId } = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId }, select: { branchId: true } });
  const include = { reversals: true, billLine: true, creditNoteLine: { select: { creditNote: { select: { billId: true } } } } } as const;
  const originals = new Map((await tx.charge.findMany({ where: { accountId, id: { in: wanted.map((w) => w.chargeId) } }, include })).map((c) => [c.id, c]));

  const result = [];
  const bills = new Map<string | null, { ids: string[]; patient: Amount; total: Amount }>();
  const post = async (original: NonNullable<ReturnType<typeof originals.get>>, line: string, amounts: ReturnType<typeof reversalAmounts>) => {
    const row = await tx.charge.create({ data: {
      accountId, kind: original.kind, heading: original.heading, description: original.description, serviceId: original.serviceId,
      itemId: original.itemId, batchId: original.batchId, packageId: original.packageId, patientPackageId: original.patientPackageId,
      taxPercent: original.taxPercent, taxIncluded: original.taxIncluded, payerId: original.payerId, departmentId: original.departmentId, doctorId: original.doctorId,
      ...amounts, ...source(line), reversesId: original.id, reason, createdById: actorId,
    } });
    const billId = original.billLine?.billId ?? original.creditNoteLine?.creditNote.billId ?? null;
    const group = bills.get(billId) ?? { ids: [], patient: ZERO, total: ZERO };
    bills.set(billId, { ids: [...group.ids, row.id], patient: group.patient.plus(original.kind === "CONCESSION" ? 0 : amounts.patientAmount), total: group.total.plus(amounts.total) });
    return row;
  };

  for (const { chargeId, quantity: asked } of wanted) {
    const original = originals.get(chargeId);
    if (!original) throw new Invalid("No such charge.");
    const line = why.source.line ?? (wanted.length > 1 ? chargeId : "");
    const repeated = original.reversals.find((r) => r.sourceType === why.source.type && r.sourceId === why.source.id && r.sourceLine === line);
    if (repeated) { result.push(repeated); continue; }
    if (original.reversesId) throw new Invalid("A reversal cannot be reversed.");
    const left = original.quantity.plus(sum(original.reversals.map((r) => r.quantity)));
    const quantity = D(asked ?? left);
    if (quantity.lte(0) || quantity.gt(left)) throw new Invalid(left.gt(0) ? `Only ${left} can still be taken back.` : "This was already taken back.");
    result.push(await post(original, line, reversalAmounts(original, original.reversals, quantity)));
  }

  for (const [billId, group] of [...bills]) {
    const here = billId
      ? { OR: [{ billLine: { billId } }, { creditNoteLine: { creditNote: { billId } } }] }
      : { billLine: null, creditNoteLine: null };
    const given = group.patient.lt(0) ? await tx.charge.findMany({ where: { accountId, kind: "CONCESSION", reversesId: null, ...here }, include }) : [];
    if (given.length) {
      const rest = await tx.charge.findMany({ where: { accountId, kind: { not: "CONCESSION" }, reversesId: null, ...here }, select: { patientAmount: true, reversals: { select: { patientAmount: true } } } });
      const after = sum(rest.map((c) => c.patientAmount.plus(sum(c.reversals.map((r) => r.patientAmount)))));
      const part = group.patient.negated().div(after.minus(group.patient));
      for (const concession of given) {
        const quantityLeft = concession.quantity.plus(sum(concession.reversals.map((r) => r.quantity)));
        const amountLeft = concession.total.plus(sum(concession.reversals.map((r) => r.total))).negated();
        const all = after.lte(0);
        const amount = all ? amountLeft : paise(amountLeft.times(part));
        // The quantity only has to stay below what is left; the amount is what counts.
        const quantity = all ? quantityLeft : D(Math.min(Math.max(quantityLeft.times(part).toDecimalPlaces(3).toNumber(), 0.001), quantityLeft.minus(0.001).toNumber()));
        if (amount.lte(0) || quantity.lte(0)) continue;
        await post(concession, `concession:${why.source.line ?? ""}`, {
          quantity: quantity.negated(), unitPrice: concession.unitPrice, discountAmount: paise(quantity.negated().times(concession.unitPrice)).minus(amount),
          coveredAmount: ZERO, taxAmount: ZERO, total: amount, payerAmount: ZERO, patientAmount: amount, doctorShare: ZERO,
        });
      }
    }
    const { ids, total } = bills.get(billId)!;
    if (billId && total.lt(0)) {
      await tx.creditNote.create({ data: {
        number: await nextNumber(tx, branchId, "CRN"), billId, amount: total.abs(), reason, approvalId: why.approvalId, createdById: actorId,
        creditNoteLines: { create: ids.map((chargeId) => ({ chargeId })) },
      } });
    }
  }
  await announce(tx, "billing", branchId, accountId);
  return result;
}

/** Takes back all or part of one charge. The same source takes it back once. */
export async function reverseCharge(
  tx: Tx, actorId: string, chargeId: string, input: { quantity?: Numeric; reason: string; source: { type: string; id: string; line?: string }; approvalId?: string },
) {
  const found = await tx.charge.findUnique({ where: { id: chargeId }, select: { accountId: true } });
  if (!found) throw new Invalid("No such charge.");
  return (await takeBack(tx, actorId, found.accountId, [{ chargeId, quantity: input.quantity }], input))[0];
}

/** Charges still to go on a bill. What was taken back from a bill is on its credit note, or came to nothing. */
export const UNBILLED = {
  billLine: null, creditNoteLine: null, OR: [{ reversesId: null }, { reverses: { billLine: null, creditNoteLine: null } }],
} satisfies Prisma.ChargeWhereInput;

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
  /** The patient's part of what is not billed yet. */
  unbilledPatient: Amount;
}

/** Always worked out from the records, never stored. */
export async function balanceOf(accountId: string, db: Tx = getDb()): Promise<Balance> {
  const [charges, payments, unbilled] = await Promise.all([
    db.charge.aggregate({ where: { accountId }, _sum: { total: true, patientAmount: true, payerAmount: true } }),
    db.payment.groupBy({ by: ["kind", "payerId"], where: { accountId }, _sum: { amount: true } }),
    db.charge.aggregate({ where: { accountId, ...UNBILLED }, _sum: { total: true, patientAmount: true } }),
  ]);
  const paid = (byPayer: boolean) => sum(payments.filter((p) => !!p.payerId === byPayer)
    .map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0))));
  const patientCharged = D(charges._sum.patientAmount ?? 0);
  const payerCharged = D(charges._sum.payerAmount ?? 0);
  const patientPaid = paid(false);
  const payerPaid = paid(true);
  return {
    charged: D(charges._sum.total ?? 0), patientCharged, payerCharged, patientPaid, payerPaid,
    patientOwes: patientCharged.minus(patientPaid), payerOwes: payerCharged.minus(payerPaid), unbilled: D(unbilled._sum.total ?? 0), unbilledPatient: D(unbilled._sum.patientAmount ?? 0),
  };
}

/** Of these accounts, the ones that owe nothing, or whose debt a payer or an approved due covers. */
export async function settledAccounts(accountIds: string[], db: Tx = getDb()): Promise<Set<string>> {
  if (!accountIds.length) return new Set();
  const accountId = { in: accountIds };
  const now = new Date();
  const payers = await db.accountPayer.findMany({
    where: { accountId, payer: { type: { not: "SELF" } }, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] }, select: { accountId: true },
  });
  const charged = await db.charge.groupBy({ by: ["accountId"], where: { accountId }, _sum: { patientAmount: true } });
  const paid = await db.payment.groupBy({ by: ["accountId", "kind"], where: { accountId, payerId: null }, _sum: { amount: true } });
  const dues = await db.approvalRequest.groupBy({ by: ["accountId"], where: { accountId, kind: "DUE", status: { in: ["APPROVED", "USED"] } }, _max: { amount: true } });
  return new Set(accountIds.filter((id) => {
    if (payers.some((p) => p.accountId === id)) return true;
    const owes = D(charged.find((c) => c.accountId === id)?._sum.patientAmount ?? 0)
      .minus(sum(paid.filter((p) => p.accountId === id).map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0)))));
    return owes.lte(0) || owes.lte(dues.find((d) => d.accountId === id)?._max.amount ?? 0);
  }));
}

export const isSettled = async (accountId: string, db: Tx = getDb()): Promise<boolean> => (await settledAccounts([accountId], db)).has(accountId);

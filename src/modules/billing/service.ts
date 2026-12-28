/** What people do with money: bills, payments, approvals and the cashier's counter. Every function checks. */
import "server-only";

import { Prisma, type ApprovalKind, type PaymentMode } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { everywhere, grantsFor } from "@/modules/access/policy";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { settingOf } from "@/modules/settings/service";
import * as work from "@/modules/work/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { balanceOf, lockAccount, payerAt, postCharge, takeBack, UNBILLED } from "./accounts";
import { D, paise, sum, ZERO, type Amount, type Numeric } from "./money";

type Tx = Prisma.TransactionClient;
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
export const PAYMENT_MODES: PaymentMode[] = ["CASH", "UPI", "CARD", "BANK", "CHEQUE"];

/** An amount typed by a person. */
export function amountOf(value: Numeric, label = "Amount"): Amount {
  let amount: Amount;
  try { amount = D(typeof value === "string" ? value.replace(/[,\s₹]/g, "") : value); } catch { throw new Invalid(`${label} must be a number.`); }
  if (!amount.isFinite() || amount.lt(0) || amount.gt(9_999_999_999) || !amount.eq(paise(amount))) throw new Invalid(`${label} must be an amount in rupees and paise.`);
  return amount;
}

async function accountFor(actor: Actor, accountId: string, resource: "billing" | "payment" | "approval", action: "read" | "create" | "update" | "approve", db: Tx = getDb()) {
  const account = uuid(accountId) ? await db.patientAccount.findUnique({ where: { id: accountId } }) : null;
  if (!account) throw new Invalid("No such account.");
  await requireAtBranch(actor, resource, action, account.branchId);
  return account;
}

const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, account: { patientId: string | null; branchId: string }) =>
  recordAudit({ ...by(actor), action, outcome: "SUCCESS", entityType, entityId, patientId: account.patientId, branchId: account.branchId }, tx);

// ───── Bills ─────

/**
 * Issues a bill for charges not yet billed: all of them, or the ones named. The pharmacy has its
 * own series. Reversed charges that were never billed cancel each other out and are left off.
 */
export async function issueBill(
  tx: Tx, actor: Actor, accountId: string, input: { chargeIds?: string[]; isFinal?: boolean; series?: "OPB" | "IPB" | "PHB"; requestKey?: string } = {},
) {
  await lockAccount(tx, accountId);
  if (input.requestKey) {
    const repeated = await tx.bill.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
  }
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId }, include: { visit: { select: { type: true } } } });
  const open = await tx.charge.findMany({
    where: { accountId, ...UNBILLED, ...(input.chargeIds ? { AND: [{ OR: [{ id: { in: input.chargeIds } }, { kind: "CONCESSION" }] }] } : {}) },
    include: { reversals: { select: { quantity: true } } },
  });
  // A charge taken back before billing goes on the bill with its reversal, so that the lines explain the total.
  const ids = new Set(open.map((c) => c.id));
  const extra = await tx.charge.findMany({ where: { accountId, ...UNBILLED, reversesId: { in: [...ids] } } });
  const lines = [...open, ...extra.filter((c) => !ids.has(c.id))];
  const total = sum(lines.map((c) => c.total));
  if (!open.some((c) => !c.reversesId && c.kind !== "CONCESSION" && c.quantity.plus(sum(c.reversals.map((r) => r.quantity))).gt(0))) throw new Invalid("There is nothing to bill.");
  if (total.lt(0)) throw new Invalid(input.chargeIds ? "The concession is more than the chosen lines. Choose more of them." : "The bill would be less than nothing. Refund instead.");
  const series = input.series ?? (account.visit?.type === "INPATIENT" ? "IPB" : "OPB");
  const bill = await tx.bill.create({ data: {
    number: await nextNumber(tx, account.branchId, series), series, accountId, branchId: account.branchId, isFinal: input.isFinal ?? false,
    total, taxAmount: sum(lines.map((c) => c.taxAmount)), patientAmount: sum(lines.map((c) => c.patientAmount)), payerAmount: sum(lines.map((c) => c.payerAmount)),
    requestKey: input.requestKey, createdById: actor.userId, billLines: { create: lines.map((c) => ({ chargeId: c.id })) },
  } });
  await audit(tx, actor, "bill.issued", "bill", bill.id, account);
  return bill;
}

/** Puts unused payments of the patient against unpaid bills, oldest first. */
export async function allocate(tx: Tx, actorId: string, accountId: string) {
  const [payments, bills] = await Promise.all([
    tx.payment.findMany({ where: { accountId, kind: { not: "REFUND" } }, include: { paymentAllocations: true, payments: { select: { amount: true } } }, orderBy: { createdAt: "asc" } }),
    tx.bill.findMany({ where: { accountId }, include: { paymentAllocations: true, creditNotes: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const wanting = bills.map((b) => ({ id: b.id, left: b.total.minus(sum(b.paymentAllocations.map((a) => a.amount))).minus(sum(b.creditNotes.map((n) => n.amount))) }));
  for (const payment of payments) {
    let left = payment.amount.minus(sum(payment.paymentAllocations.map((a) => a.amount))).minus(sum(payment.payments.map((r) => r.amount)));
    for (const bill of wanting) {
      const amount = left.lt(bill.left) ? left : bill.left;
      if (amount.lte(0)) continue;
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, billId: bill.id, amount, createdById: actorId } });
      left = left.minus(amount);
      bill.left = bill.left.minus(amount);
    }
  }
}

// ───── Payments ─────

export interface Tender {
  mode: string;
  amount: Numeric;
  reference?: string;
}

/** Cash taken from this patient or customer today, for the legal limit. */
async function cashToday(tx: Tx, account: { id: string; patientId: string | null; branchId: string }) {
  const { timezone } = await tx.branch.findUniqueOrThrow({ where: { id: account.branchId }, select: { timezone: true } });
  const [{ total }] = await tx.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT sum(p."amount") AS total FROM payment p JOIN patient_account a ON a."id" = p."accountId"
    WHERE p."mode" = 'CASH' AND p."kind" <> 'REFUND'
      AND (a."id" = ${account.id}::uuid OR a."patientId" = ${account.patientId}::uuid)
      AND (p."createdAt" AT TIME ZONE ${timezone})::date = (now() AT TIME ZONE ${timezone})::date`;
  return D(total ?? 0);
}

/** Takes one or several payments in one press. Cash needs the cashier's own open counter. */
export async function takePayment(
  tx: Tx, actor: Actor, accountId: string, input: { tenders: Tender[]; kind?: "ADVANCE" | "SETTLEMENT"; payerId?: string | null; requestKey: string },
) {
  await lockAccount(tx, accountId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const repeated = await tx.payment.findMany({ where: { requestKey: { startsWith: `${input.requestKey}:` } } });
  if (repeated.length) return repeated;
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId } });
  await requireAtBranch(actor, "payment", "create", account.branchId);
  const tenders = input.tenders.map((t) => ({ ...t, amount: amountOf(t.amount) })).filter((t) => t.amount.gt(0));
  if (!tenders.length) throw new Invalid("Enter the amount received.");
  const cash = sum(tenders.filter((t) => t.mode === "CASH").map((t) => t.amount));
  if (cash.gt(0)) {
    await lock(tx, `cash:${account.patientId ?? account.id}`);
    const limit = await settingOf("billing.cashLimit", { branchId: account.branchId }, tx);
    if (limit > 0 && (await cashToday(tx, account)).plus(cash).gte(limit)) {
      throw new Invalid(`Cash of ₹${limit.toLocaleString("en-IN")} or more from one person in a day is refused. Take the rest another way.`);
    }
  }
  const session = await tx.cashierSession.findFirst({ where: { cashierId: actor.userId, branchId: account.branchId, closedAt: null }, select: { id: true } });
  if (cash.gt(0) && !session) throw new Invalid("Open your counter before taking cash.");
  const saved = [];
  for (const [i, tender] of tenders.entries()) {
    const mode = PAYMENT_MODES.find((m) => m === tender.mode);
    if (!mode) throw new Invalid("Choose how it was paid.");
    const reference = tender.reference?.trim().slice(0, 100) || null;
    if (mode !== "CASH" && !reference) throw new Invalid("Enter the reference number of the payment.");
    const payment = await tx.payment.create({ data: {
      number: await nextNumber(tx, account.branchId, "RCP"), accountId, branchId: account.branchId, kind: input.kind ?? "SETTLEMENT", mode, amount: tender.amount,
      reference, sessionId: session?.id, payerId: input.payerId, requestKey: `${input.requestKey}:${i}`, createdById: actor.userId,
    } });
    await audit(tx, actor, "payment.taken", "payment", payment.id, account);
    saved.push(payment);
  }
  await allocate(tx, actor.userId, accountId);
  await announce(tx, "billing", account.branchId, account.id);
  return saved;
}

/** A payment on its own: a due, an advance, or money from a payer. */
export async function payAccount(actor: Actor, accountId: string, input: { tenders: Tender[]; kind?: "ADVANCE" | "SETTLEMENT"; payerId?: string | null; requestKey: string }) {
  await accountFor(actor, accountId, "payment", "create");
  return getDb().$transaction((tx) => takePayment(tx, actor, accountId, input));
}

export interface BillAndPay {
  tenders: Tender[];
  chargeIds?: string[];
  isFinal?: boolean;
  series?: "OPB" | "IPB" | "PHB";
  requestKey: string;
  /** What the patient already owed on earlier bills, which this counter does not collect. */
  owedBefore?: Numeric;
}

/**
 * Bills the account and takes the money together, for a counter. What the patient still owes needs
 * an approved due, unless a payer owes it. With chosen lines, the others wait unbilled.
 */
export async function billAndPay(tx: Tx, actor: Actor, accountId: string, input: BillAndPay) {
  await lockAccount(tx, accountId);
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId } });
  await requireAtBranch(actor, "billing", "create", account.branchId);
  const bill = await issueBill(tx, actor, accountId, input);
  const payments = input.tenders.some((t) => amountOf(t.amount || 0).gt(0)) ? await takePayment(tx, actor, accountId, input) : [];
  if (!payments.length) await allocate(tx, actor.userId, accountId);
  const balance = await balanceOf(accountId, tx);
  const owes = input.chargeIds ? balance.patientOwes.minus(balance.unbilledPatient) : balance.patientOwes;
  const missing = owes.minus(Prisma.Decimal.max(0, input.owedBefore ?? 0));
  if (missing.gt(0)) await spendDue(tx, account, owes, missing);
  return { bill, payments, owes };
}

/** An approved due covers what is owed, or the save is refused. */
async function spendDue(tx: Tx, account: { id: string }, owes: Amount, missing: Amount) {
  const due = await tx.approvalRequest.findFirst({ where: { accountId: account.id, kind: "DUE", status: { in: ["APPROVED", "USED"] }, amount: { gte: owes } }, orderBy: { createdAt: "desc" } });
  if (!due) throw new Invalid(`₹${missing.toFixed(2)} is still to be paid. Take the payment, or ask for a due to be approved.`);
  if (due.status === "APPROVED") await tx.approvalRequest.update({ where: { id: due.id }, data: { status: "USED", version: { increment: 1 } } });
}

// ───── Approvals ─────

/**
 * The issued bill a concession lowers, or null when it goes on the next bill. Refused when neither
 * has room for it, because no bill may come to less than nothing.
 */
async function billFor(tx: Tx, accountId: string, amount: Amount, billId?: string | null) {
  if (!billId && amount.lte((await balanceOf(accountId, tx)).unbilledPatient)) return null;
  const bills = await tx.bill.findMany({ where: { accountId, ...(billId ? { id: billId } : {}) }, select: { id: true, patientAmount: true }, orderBy: { createdAt: "desc" } });
  const credited = await tx.creditNoteLine.findMany({ where: { creditNote: { bill: { accountId } } }, select: { creditNote: { select: { billId: true } }, charge: { select: { patientAmount: true } } } });
  const bill = bills.find((b) => amount.lte(b.patientAmount.plus(sum(credited.filter((c) => c.creditNote.billId === b.id).map((c) => c.charge.patientAmount)))));
  if (!bill) throw new Invalid("The concession is more than what the patient was asked to pay on that bill.");
  return bill.id;
}

/** Tells what this person may approve at a branch, from the limits of the roles they hold in its hospital. */
export async function approvalLimits(tx: Tx, actor: Actor, branchId: string) {
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { hospitalId: true } });
  // A Super Admin has no limit. Nobody decides their own request all the same.
  if (everywhere(grantsFor(actor.grants, "approval", "approve"))) return () => true;
  const roles = [...new Set(actor.grants.filter((g) => g.resource === "approval" && g.action === "approve"
    && (g.scope === "HOSPITAL" ? g.hospitalId === branch.hospitalId : g.branchId === branchId)).map((g) => g.role))];
  const limits = await tx.approvalLimit.findMany({ where: { hospitalId: branch.hospitalId, roleCode: { in: roles } } });
  // A role with no row may approve nothing: limits are given, never assumed.
  return (request: { kind: ApprovalKind; amount: Amount; percent: Amount | null }) => limits.some((l) => l.kind === request.kind &&
    (l.maxAmount === null || request.amount.lte(l.maxAmount)) && (l.maxPercent === null || (request.percent !== null && request.percent.lte(l.maxPercent))));
}

export interface NewApproval {
  kind: ApprovalKind;
  accountId: string;
  amount: Numeric;
  reason: string;
  billId?: string | null;
  /** IDs only. */
  details?: Record<string, string | string[] | Record<string, string>>;
  requestKey?: string;
}

export async function requestApproval(actor: Actor, input: NewApproval, given?: Tx) {
  const account = await accountFor(actor, input.accountId, "approval", "create", given);
  const amount = amountOf(input.amount);
  const reason = text(input.reason, "Reason", 300);
  // Something free may still have to be cancelled.
  if (amount.lte(0) && input.kind !== "DISCHARGE_OVERRIDE" && input.kind !== "CANCELLATION") throw new Invalid("Enter the amount.");
  const work = async (tx: Tx) => {
    await lockAccount(tx, account.id);
    if (input.requestKey) {
      const repeated = await tx.approvalRequest.findUnique({ where: { requestKey: input.requestKey } });
      if (repeated) return repeated;
    }
    const balance = await balanceOf(account.id, tx);
    if (input.kind === "CONCESSION" && amount.gt(balance.patientCharged)) throw new Invalid("The concession is more than the patient was charged.");
    if (input.kind === "CONCESSION") await billFor(tx, account.id, amount, input.billId);
    if (input.kind === "REFUND" && amount.gt(balance.patientOwes.negated())) throw new Invalid("The hospital does not hold that much of the patient's money.");
    const percent = input.kind === "CONCESSION" && balance.patientCharged.gt(0) ? paise(amount.times(100).div(balance.patientCharged)) : null;
    const row = await tx.approvalRequest.create({ data: {
      number: await nextNumber(tx, account.branchId, "APR"), branchId: account.branchId, kind: input.kind, accountId: account.id, billId: input.billId, amount, percent,
      reason, details: input.details as Prisma.InputJsonValue | undefined, requestedById: actor.userId, requestKey: input.requestKey, createdById: actor.userId,
    } });
    await audit(tx, actor, "approval.requested", "approval_request", row.id, account);
    await announce(tx, "approval", account.branchId, row.id);
    return row;
  };
  return given ? work(given) : getDb().$transaction(work);
}

/** Approves or refuses, from the approver's own account, never their own request, within their limit. */
export async function decideApproval(actor: Actor, id: string, input: { approve: boolean; note?: string; version: number }) {
  const request = uuid(id) ? await getDb().approvalRequest.findUnique({ where: { id }, include: { account: true } }) : null;
  if (!request) throw new Invalid("No such request.");
  await requireAtBranch(actor, "approval", "approve", request.branchId);
  if (request.requestedById === actor.userId) throw new Invalid("Someone else has to decide on your own request.");
  const note = input.note?.trim().slice(0, 300) || null;
  if (!input.approve && !note) throw new Invalid("Say why it is refused.");
  return getDb().$transaction(async (tx) => {
    if (input.approve && !(await approvalLimits(tx, actor, request.branchId))(request)) throw new Invalid("This is above your approval limit.");
    // Orders before the account: the laboratory takes them in that order when it starts one.
    if (request.kind === "CANCELLATION") await work.holdRequests(tx, await requestsIn(tx, chargesIn(request.details)));
    if (request.accountId) await lockAccount(tx, request.accountId);
    const { count } = await tx.approvalRequest.updateMany({
      where: { id, version: input.version, status: "PENDING" },
      data: { status: input.approve ? "APPROVED" : "REFUSED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: note, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    const about = request.account ?? { patientId: null, branchId: request.branchId };
    await audit(tx, actor, input.approve ? "approval.approved" : "approval.refused", "approval_request", id, about);
    // A concession and a cancellation take effect at once. A due and a refund wait for the counter.
    if (input.approve && request.accountId) await applyApproval(tx, actor, { ...request, accountId: request.accountId });
    await announce(tx, "approval", request.branchId, id);
    return tx.approvalRequest.findUniqueOrThrow({ where: { id } });
  });
}

/** What a cancellation asks for: { charges: { chargeId: quantity }, started: [chargeId] }. */
const chargesIn = (details: Prisma.JsonValue) => (details as { charges?: Record<string, string> } | null)?.charges ?? {};
const startedIn = (details: Prisma.JsonValue) => (details as { started?: string[] } | null)?.started ?? [];

/** The orders behind these charges. A package stands for the orders it covers. */
async function requestsIn(tx: Tx, charges: Record<string, string>) {
  const rows = await tx.charge.findMany({ where: { id: { in: Object.keys(charges) } }, select: { kind: true, sourceType: true, sourceId: true } });
  const covered = await tx.charge.findMany({
    where: { sourceType: "service_request", reversesId: null, patientPackageId: { in: rows.filter((r) => r.sourceType === "patient_package").map((r) => r.sourceId) } }, select: { sourceId: true },
  });
  return [...rows.filter((r) => r.sourceType === "service_request"), ...covered].map((r) => r.sourceId);
}

/** Of these charges, the ones whose work has begun: an order under way, a consultation, a package with either. */
export async function startedCharges(tx: Tx, chargeIds: string[]): Promise<Set<string>> {
  const rows = await tx.charge.findMany({ where: { id: { in: chargeIds } }, select: { id: true, sourceType: true, sourceId: true } });
  const of = (type: string) => rows.filter((r) => r.sourceType === type).map((r) => r.sourceId);
  const covered = await tx.charge.findMany({ where: { sourceType: "service_request", reversesId: null, patientPackageId: { in: of("patient_package") } }, select: { sourceId: true, patientPackageId: true } });
  const orders = await work.startedRequests(tx, [...of("service_request"), ...covered.map((c) => c.sourceId)]);
  const seen = new Set((await tx.encounter.findMany({ where: { id: { in: of("encounter") }, status: { in: ["IN_PROGRESS", "COMPLETED"] } }, select: { id: true } })).map((e) => e.id));
  return new Set(rows.filter((r) => orders.has(r.sourceId) || seen.has(r.sourceId) || covered.some((c) => c.patientPackageId === r.sourceId && orders.has(c.sourceId))).map((r) => r.id));
}

async function applyCancellation(tx: Tx, actor: Actor, request: { id: string; accountId: string; reason: string; details: Prisma.JsonValue }) {
  const charges = chargesIn(request.details);
  const ids = Object.keys(charges);
  const known = startedIn(request.details);
  const started = await startedCharges(tx, ids);
  if ([...started].some((id) => !known.includes(id))) throw new Invalid("Work has started since this was asked for. Refuse it, so that it can be asked for again.");
  await takeBack(tx, actor.userId, request.accountId, ids.map((chargeId) => ({ chargeId, quantity: charges[chargeId] })), {
    reason: request.reason, source: { type: "approval_request", id: request.id }, approvalId: request.id,
  });
  // The work stops too, so that nobody does what nobody pays for. Work under way is for the department to stop.
  for (const row of await tx.charge.findMany({ where: { id: { in: ids } }, include: { reversals: { select: { quantity: true } } } })) {
    const left = row.quantity.plus(sum(row.reversals.map((r) => r.quantity)));
    if (row.sourceType === "service_request") {
      if (left.gt(0)) await work.reduceRequest(tx, actor, row.sourceId, left);
      else await work.withdrawRequest(tx, actor, row.sourceId, request.reason);
    } else if (row.sourceType === "patient_package" && left.lte(0)) {
      const orders = await requestsIn(tx, { [row.id]: "1" });
      const begun = await work.startedRequests(tx, orders);
      for (const id of orders.filter((o) => !begun.has(o))) await work.withdrawRequest(tx, actor, id, request.reason);
      await tx.patientPackage.updateMany({ where: { id: row.sourceId, cancelledAt: null }, data: { cancelledAt: new Date(), version: { increment: 1 } } });
    }
  }
}

async function applyApproval(tx: Tx, actor: Actor, request: { id: string; kind: ApprovalKind; accountId: string; billId: string | null; amount: Amount; reason: string; details: Prisma.JsonValue }) {
  if (request.kind === "CONCESSION") {
    // Checked again: charges may have been taken back since it was asked for.
    if (request.amount.gt((await balanceOf(request.accountId, tx)).patientCharged)) throw new Invalid("The concession is now more than the patient was charged. Refuse it and ask again.");
    // Asked for on a bill already issued, or billed meanwhile: the bill stands, and a credit note lowers it.
    const billId = await billFor(tx, request.accountId, request.amount, request.billId);
    const charge = await postCharge(tx, actor.userId, {
      accountId: request.accountId, kind: "CONCESSION", heading: "OTHER", description: "Concession", unitPrice: request.amount.negated(),
      source: { type: "approval_request", id: request.id },
    });
    if (billId) {
      const bill = await tx.bill.findUniqueOrThrow({ where: { id: billId }, select: { branchId: true } });
      await tx.creditNote.create({ data: {
        number: await nextNumber(tx, bill.branchId, "CRN"), billId, amount: request.amount, reason: request.reason, approvalId: request.id,
        createdById: actor.userId, creditNoteLines: { create: { chargeId: charge.id } },
      } });
    }
  } else if (request.kind === "CANCELLATION") {
    await applyCancellation(tx, actor, request);
  } else if (request.kind === "CREDIT_LIMIT") {
    await tx.patientAccount.update({ where: { id: request.accountId }, data: { creditLimit: request.amount, version: { increment: 1 }, updatedById: actor.userId } });
  } else return;
  await tx.approvalRequest.update({ where: { id: request.id }, data: { status: "USED", version: { increment: 1 } } });
}

/** The person who asked no longer wants it. */
export async function withdrawApproval(actor: Actor, id: string, version: number) {
  const request = uuid(id) ? await getDb().approvalRequest.findFirst({ where: { id, requestedById: actor.userId }, include: { account: true } }) : null;
  if (!request) throw new Invalid("No such request of yours.");
  await requireAtBranch(actor, "approval", "create", request.branchId);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.approvalRequest.updateMany({ where: { id, version, status: "PENDING" }, data: { status: "WITHDRAWN", version: { increment: 1 } } });
    if (!count) throw new Invalid("This request was already dealt with. Reload.");
    await audit(tx, actor, "approval.withdrawn", "approval_request", id, request.account ?? { patientId: null, branchId: request.branchId });
    await announce(tx, "approval", request.branchId, id);
  });
}

/** Pays out an approved refund. */
export async function payRefund(actor: Actor, approvalId: string, input: { mode: string; reference?: string; requestKey: string }) {
  const request = uuid(approvalId) ? await getDb().approvalRequest.findUnique({ where: { id: approvalId }, include: { account: true } }) : null;
  if (!request?.account || request.kind !== "REFUND") throw new Invalid("No such refund.");
  const account = request.account;
  await requireAtBranch(actor, "payment", "create", request.branchId);
  const mode = PAYMENT_MODES.find((m) => m === input.mode);
  if (!mode) throw new Invalid("Choose how it is paid back.");
  const reference = input.reference?.trim().slice(0, 100) || null;
  if (mode !== "CASH" && !reference) throw new Invalid("Enter the reference number of the payment.");
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, account.id);
    const repeated = await tx.payment.findUnique({ where: { requestKey: `${input.requestKey}:0` } });
    if (repeated) return repeated;
    const current = await tx.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } });
    if (current.status !== "APPROVED") throw new Invalid(current.status === "USED" ? "This refund was already paid." : "This refund is not approved.");
    if (current.amount.gt((await balanceOf(account.id, tx)).patientOwes.negated())) throw new Invalid("The hospital no longer holds that much of the patient's money.");
    const session = await tx.cashierSession.findFirst({ where: { cashierId: actor.userId, branchId: account.branchId, closedAt: null }, select: { id: true } });
    if (mode === "CASH" && !session) throw new Invalid("Open your counter before paying out cash.");
    if (mode === "CASH" && (await cashInHand(tx, session!.id)).lt(current.amount)) throw new Invalid("Your counter does not hold that much cash.");
    const payment = await tx.payment.create({ data: {
      number: await nextNumber(tx, account.branchId, "RFD"), accountId: account.id, branchId: account.branchId, kind: "REFUND", mode, amount: current.amount, reference,
      sessionId: session?.id, approvalId, requestKey: `${input.requestKey}:0`, createdById: actor.userId,
    } });
    await tx.approvalRequest.update({ where: { id: approvalId }, data: { status: "USED", version: { increment: 1 } } });
    await audit(tx, actor, "payment.refunded", "payment", payment.id, account);
    await announce(tx, "billing", account.branchId, account.id);
    return payment;
  });
}

// ───── The cashier's counter ─────

/** Cash that should be in the drawer. */
export async function cashInHand(db: Tx, sessionId: string): Promise<Amount> {
  const [session, payments, entries] = await Promise.all([
    db.cashierSession.findUniqueOrThrow({ where: { id: sessionId }, select: { openingCash: true } }),
    db.payment.groupBy({ by: ["kind"], where: { sessionId, mode: "CASH" }, _sum: { amount: true } }),
    db.cashEntry.groupBy({ by: ["isIncome"], where: { sessionId }, _sum: { amount: true } }),
  ]);
  return session.openingCash
    .plus(sum(payments.map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0)))))
    .plus(sum(entries.map((e) => (e.isIncome ? D(e._sum.amount ?? 0) : D(e._sum.amount ?? 0).negated()))));
}

export const openCounter = (actor: Actor, branchId: string) =>
  getDb().cashierSession.findFirst({ where: { cashierId: actor.userId, branchId, closedAt: null } });

export async function startCounter(actor: Actor, input: { branchId: string; counter: string; openingCash: Numeric }) {
  await requireAtBranch(actor, "payment", "create", input.branchId);
  const data = { cashierId: actor.userId, branchId: input.branchId, counter: text(input.counter, "Counter", 40), openingCash: amountOf(input.openingCash || 0, "Opening cash"), createdById: actor.userId };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `counter:${actor.userId}`);
    if (await tx.cashierSession.findFirst({ where: { cashierId: actor.userId, branchId: input.branchId, closedAt: null } })) throw new Invalid("Your counter is already open.");
    const row = await tx.cashierSession.create({ data });
    await audit(tx, actor, "counter.opened", "cashier_session", row.id, { patientId: null, branchId: input.branchId });
    return row;
  });
}

/** Closes a counter with the money counted. The shortage or excess stays on record. */
export async function closeCounter(actor: Actor, id: string, input: { countedCash: Numeric; handedTo?: string; note?: string; version: number }) {
  const session = uuid(id) ? await getDb().cashierSession.findUnique({ where: { id } }) : null;
  if (!session) throw new Invalid("No such counter.");
  // Someone else's counter is closed only by a person who may approve payments.
  await requireAtBranch(actor, "payment", session.cashierId === actor.userId ? "create" : "approve", session.branchId);
  const countedCash = amountOf(input.countedCash, "Counted cash");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `counter:${session.cashierId}`);
    const expectedCash = await cashInHand(tx, id);
    const note = input.note?.trim().slice(0, 300) || null;
    if (!countedCash.eq(expectedCash) && !note) throw new Invalid(`₹${expectedCash.toFixed(2)} was expected. Say why the counted cash differs.`);
    const { count } = await tx.cashierSession.updateMany({
      where: { id, version: input.version, closedAt: null },
      data: { closedAt: new Date(), expectedCash, countedCash, handedTo: input.handedTo?.trim().slice(0, 120) || null, note, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("This counter is already closed.");
    await audit(tx, actor, "counter.closed", "cashier_session", id, { patientId: null, branchId: session.branchId });
    return tx.cashierSession.findUniqueOrThrow({ where: { id } });
  });
}

/** Money in or out that is no patient's bill. */
export async function addCashEntry(actor: Actor, input: { branchId: string; isIncome: boolean; category: string; personName?: string; amount: Numeric; reason: string; requestKey: string }) {
  await requireAtBranch(actor, "payment", "create", input.branchId);
  const amount = amountOf(input.amount);
  if (amount.lte(0)) throw new Invalid("Enter the amount.");
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const data = { isIncome: input.isIncome, category: text(input.category, "Category", 60), personName: input.personName?.trim().slice(0, 120) || null, amount, reason: text(input.reason, "Reason", 300) };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `counter:${actor.userId}`);
    const repeated = await tx.cashEntry.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
    const session = await tx.cashierSession.findFirst({ where: { cashierId: actor.userId, branchId: input.branchId, closedAt: null } });
    if (!session) throw new Invalid("Open your counter first.");
    if (!input.isIncome && (await cashInHand(tx, session.id)).lt(amount)) throw new Invalid("Your counter does not hold that much cash.");
    const row = await tx.cashEntry.create({ data: { ...data, sessionId: session.id, requestKey: input.requestKey, createdById: actor.userId } });
    await audit(tx, actor, "cash.entry", "cash_entry", row.id, { patientId: null, branchId: input.branchId });
    return row;
  });
}

// ───── Payer ─────

/** The payer an account may have, with the patient's policy. Empty means the patient pays. */
export async function payerFor(
  tx: Tx, hospitalId: string, patientId: string | null, input: { payerId: string; coverageId?: string | null }, inPatient = false,
) {
  const payer = input.payerId ? await tx.payer.findFirst({ where: { id: input.payerId, hospitalId, isActive: true } }) : null;
  if (input.payerId && !payer) throw new Invalid("Choose a payer of this hospital.");
  if (payer && !(inPatient ? payer.allowsIp : payer.allowsOp)) throw new Invalid(`This payer does not pay for ${inPatient ? "in-patients" : "out-patients"}.`);
  const coverage = input.coverageId && patientId ? await tx.patientCoverage.findFirst({
    where: { id: input.coverageId, isActive: true, OR: [{ patientId }, { patient: { mergedIntoId: patientId } }] },
  }) : null;
  if (input.coverageId && !coverage) throw new Invalid("That policy is not on this patient's record.");
  if (coverage?.payerId && coverage.payerId !== payer?.id) throw new Invalid("That policy belongs to another payer.");
  if (payer?.letterRequired && !coverage?.letterNumber) throw new Invalid("This payer needs a letter number on the patient's policy.");
  return payer;
}

/** From now on this payer pays. Charges already made keep the payer and price they had. */
export async function setPayer(tx: Tx, actor: Actor, accountId: string, input: { payerId: string; coverageId?: string | null }) {
  await lockAccount(tx, accountId);
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId }, include: { branch: { select: { hospitalId: true } }, visit: { select: { type: true } } } });
  const payer = await payerFor(tx, account.branch.hospitalId, account.patientId, input, account.visit?.type === "INPATIENT");
  const now = new Date();
  const current = await payerAt(accountId, now, tx);
  if ((current?.payerId ?? "") === (payer && payer.type !== "SELF" ? payer.id : "") && (current?.coverageId ?? "") === (input.coverageId ?? "")) return account;
  await tx.accountPayer.updateMany({ where: { accountId, effectiveTo: null }, data: { effectiveTo: now } });
  if (payer) await tx.accountPayer.create({ data: { accountId, payerId: payer.id, coverageId: input.coverageId || null, effectiveFrom: now, createdById: actor.userId } });
  await audit(tx, actor, "account.payer_changed", "patient_account", accountId, account);
  await announce(tx, "billing", account.branchId, accountId);
  return account;
}

export async function changePayer(actor: Actor, accountId: string, input: { payerId: string; coverageId?: string | null }, given?: Tx) {
  await accountFor(actor, accountId, "billing", "create");
  return given ? setPayer(given, actor, accountId, input) : getDb().$transaction((tx) => setPayer(tx, actor, accountId, input));
}

/** How much an in-patient may owe before the bill shows a warning. Set within the person's own approval limit. */
export async function setCreditLimit(actor: Actor, accountId: string, input: { amount: Numeric; version: number }) {
  const account = await accountFor(actor, accountId, "approval", "approve");
  const amount = amountOf(input.amount, "Credit limit");
  return getDb().$transaction(async (tx) => {
    if (!(await approvalLimits(tx, actor, account.branchId))({ kind: "CREDIT_LIMIT", amount, percent: null })) throw new Invalid("This is above your approval limit.");
    const { count } = await tx.patientAccount.updateMany({
      where: { id: accountId, version: input.version, status: "OPEN" }, data: { creditLimit: amount, version: { increment: 1 }, updatedById: actor.userId },
    });
    if (!count) throw new Invalid("Someone else changed this account, or it is closed. Reload and try again.");
    await audit(tx, actor, "account.credit_limit", "patient_account", accountId, account);
    await announce(tx, "billing", account.branchId, accountId);
  });
}

export { ZERO };

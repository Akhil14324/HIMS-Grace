/** What people do with money: bills, payments, approvals and the cashier's counter. Every function checks. */
import "server-only";

import type { ApprovalKind, PaymentMode, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { balanceOf, lockAccount, payerAt, postCharge, reverseCharge } from "./accounts";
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

async function accountFor(actor: Actor, accountId: string, resource: "billing" | "payment" | "approval", action: "read" | "create" | "update" | "approve") {
  const account = uuid(accountId) ? await getDb().patientAccount.findUnique({ where: { id: accountId } }) : null;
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
    where: { accountId, billLine: null, creditNoteLine: null, ...(input.chargeIds ? { id: { in: input.chargeIds } } : {}) },
    include: { reversals: { select: { total: true, id: true } } },
  });
  // A charge taken back before billing goes on the bill with its reversal, so that the lines explain the total.
  const ids = new Set(open.map((c) => c.id));
  const extra = await tx.charge.findMany({ where: { accountId, billLine: null, creditNoteLine: null, reversesId: { in: [...ids] } } });
  const lines = [...open, ...extra.filter((c) => !ids.has(c.id))];
  const total = sum(lines.map((c) => c.total));
  if (!lines.length) throw new Invalid("There is nothing to bill.");
  if (total.lt(0)) throw new Invalid("The bill would be less than nothing. Refund instead.");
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
}

/**
 * Bills the account and takes the money together, for a counter. What the patient still owes needs
 * an approved due, unless a payer owes it.
 */
export async function billAndPay(tx: Tx, actor: Actor, accountId: string, input: BillAndPay) {
  await lockAccount(tx, accountId);
  const account = await tx.patientAccount.findUniqueOrThrow({ where: { id: accountId } });
  await requireAtBranch(actor, "billing", "create", account.branchId);
  const bill = await issueBill(tx, actor, accountId, input);
  const payments = input.tenders.some((t) => amountOf(t.amount || 0).gt(0)) ? await takePayment(tx, actor, accountId, input) : [];
  if (!payments.length) await allocate(tx, actor.userId, accountId);
  const { patientOwes } = await balanceOf(accountId, tx);
  if (patientOwes.gt(0)) await spendDue(tx, account, patientOwes);
  return { bill, payments, owes: patientOwes };
}

/** An approved due covers what is owed, or the save is refused. */
async function spendDue(tx: Tx, account: { id: string }, owes: Amount) {
  const due = await tx.approvalRequest.findFirst({ where: { accountId: account.id, kind: "DUE", status: { in: ["APPROVED", "USED"] }, amount: { gte: owes } }, orderBy: { createdAt: "desc" } });
  if (!due) throw new Invalid(`₹${owes.toFixed(2)} is still to be paid. Take the payment, or ask for a due to be approved.`);
  if (due.status === "APPROVED") await tx.approvalRequest.update({ where: { id: due.id }, data: { status: "USED", version: { increment: 1 } } });
}

// ───── Approvals ─────

/** What this person may approve, from the limits of the roles they hold at the branch's hospital. */
async function mayApprove(tx: Tx, actor: Actor, request: { branchId: string; kind: ApprovalKind; amount: Amount; percent: Amount | null }) {
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: request.branchId }, select: { hospitalId: true } });
  const roles = [...new Set(actor.grants.filter((g) => g.resource === "approval" && g.action === "approve"
    && (g.scope === "INSTALLATION" || (g.scope === "HOSPITAL" ? g.hospitalId === branch.hospitalId : g.branchId === request.branchId))).map((g) => g.role))];
  const limits = await tx.approvalLimit.findMany({ where: { hospitalId: branch.hospitalId, roleCode: { in: roles }, kind: request.kind } });
  // A role with no row may approve nothing: limits are given, never assumed.
  return limits.some((l) =>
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
  const account = await accountFor(actor, input.accountId, "approval", "create");
  const amount = amountOf(input.amount);
  const reason = text(input.reason, "Reason", 300);
  if (amount.lte(0) && input.kind !== "DISCHARGE_OVERRIDE") throw new Invalid("Enter the amount.");
  const work = async (tx: Tx) => {
    await lockAccount(tx, account.id);
    if (input.requestKey) {
      const repeated = await tx.approvalRequest.findUnique({ where: { requestKey: input.requestKey } });
      if (repeated) return repeated;
    }
    const balance = await balanceOf(account.id, tx);
    if (input.kind === "CONCESSION" && amount.gt(balance.patientCharged)) throw new Invalid("The concession is more than the patient was charged.");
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
    if (input.approve && !(await mayApprove(tx, actor, request))) throw new Invalid("This is above your approval limit.");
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

async function applyApproval(tx: Tx, actor: Actor, request: { id: string; kind: ApprovalKind; accountId: string; billId: string | null; amount: Amount; reason: string; details: Prisma.JsonValue }) {
  if (request.kind === "CONCESSION") {
    // Checked again: charges may have been taken back since it was asked for.
    if (request.amount.gt((await balanceOf(request.accountId, tx)).patientCharged)) throw new Invalid("The concession is now more than the patient was charged. Refuse it and ask again.");
    const charge = await postCharge(tx, actor.userId, {
      accountId: request.accountId, kind: "CONCESSION", heading: "OTHER", description: "Concession", unitPrice: request.amount.negated(),
      source: { type: "approval_request", id: request.id },
    });
    // Asked for on a bill already issued: the bill stands, and a credit note lowers it.
    if (request.billId) {
      const bill = await tx.bill.findUniqueOrThrow({ where: { id: request.billId }, select: { branchId: true } });
      await tx.creditNote.create({ data: {
        number: await nextNumber(tx, bill.branchId, "CRN"), billId: request.billId, amount: request.amount, reason: request.reason, approvalId: request.id,
        createdById: actor.userId, creditNoteLines: { create: { chargeId: charge.id } },
      } });
    }
  } else if (request.kind === "CANCELLATION") {
    // { charges: { chargeId: quantity } }
    const charges = (request.details as { charges?: Record<string, string> } | null)?.charges ?? {};
    for (const [chargeId, quantity] of Object.entries(charges)) {
      await reverseCharge(tx, actor.userId, chargeId, { quantity, reason: request.reason, source: { type: "approval_request", id: request.id, line: chargeId }, approvalId: request.id });
    }
  } else return;
  await tx.approvalRequest.update({ where: { id: request.id }, data: { status: "USED", version: { increment: 1 } } });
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
export async function payerFor(tx: Tx, hospitalId: string, patientId: string | null, input: { payerId: string; coverageId?: string | null }) {
  const payer = input.payerId ? await tx.payer.findFirst({ where: { id: input.payerId, hospitalId, isActive: true } }) : null;
  if (input.payerId && !payer) throw new Invalid("Choose a payer of this hospital.");
  if (input.coverageId && !(await tx.patientCoverage.findFirst({ where: { id: input.coverageId, isActive: true, OR: [{ patientId: patientId ?? undefined }, { patient: { mergedIntoId: patientId ?? undefined } }] } }))) {
    throw new Invalid("That policy is not on this patient's record.");
  }
  if (payer?.letterRequired && !(input.coverageId && (await tx.patientCoverage.findUnique({ where: { id: input.coverageId } }))?.letterNumber)) {
    throw new Invalid("This payer needs a letter number on the patient's policy.");
  }
  return payer;
}

/** From now on this payer pays. Charges already made keep the payer and price they had. */
export async function changePayer(actor: Actor, accountId: string, input: { payerId: string; coverageId?: string | null }, given?: Tx) {
  const account = await accountFor(actor, accountId, "billing", "create");
  const branch = await getDb().branch.findUniqueOrThrow({ where: { id: account.branchId }, select: { hospitalId: true } });
  const work = async (tx: Tx) => {
    await lockAccount(tx, accountId);
    const payer = await payerFor(tx, branch.hospitalId, account.patientId, input);
    const now = new Date();
    const current = await payerAt(accountId, now, tx);
    if ((current?.payerId ?? "") === (payer?.id ?? "") && (current?.coverageId ?? "") === (input.coverageId ?? "")) return account;
    await tx.accountPayer.updateMany({ where: { accountId, effectiveTo: null }, data: { effectiveTo: now } });
    if (payer) await tx.accountPayer.create({ data: { accountId, payerId: payer.id, coverageId: input.coverageId ?? null, effectiveFrom: now, createdById: actor.userId } });
    await audit(tx, actor, "account.payer_changed", "patient_account", accountId, account);
    await announce(tx, "billing", account.branchId, accountId);
    return account;
  };
  return given ? work(given) : getDb().$transaction(work);
}

/** How much an in-patient may owe before the bill shows a warning. Set within the person's own approval limit. */
export async function setCreditLimit(actor: Actor, accountId: string, input: { amount: Numeric; version: number }) {
  const account = await accountFor(actor, accountId, "approval", "approve");
  const amount = amountOf(input.amount, "Credit limit");
  return getDb().$transaction(async (tx) => {
    if (!(await mayApprove(tx, actor, { branchId: account.branchId, kind: "CREDIT_LIMIT", amount, percent: null }))) throw new Invalid("This is above your approval limit.");
    const { count } = await tx.patientAccount.updateMany({
      where: { id: accountId, version: input.version, status: "OPEN" }, data: { creditLimit: amount, version: { increment: 1 }, updatedById: actor.userId },
    });
    if (!count) throw new Invalid("Someone else changed this account, or it is closed. Reload and try again.");
    await audit(tx, actor, "account.credit_limit", "patient_account", accountId, account);
    await announce(tx, "billing", account.branchId, accountId);
  });
}

export { ZERO };

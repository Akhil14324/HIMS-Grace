/**
 * What is asked of insurers and companies. The insurance desk follows the claim; the money that
 * comes in is recorded by billing, as a separate step, because the insurance desk takes no payments.
 */
import "server-only";

import type { ClaimStatus, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { patientLabels } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";
import { nextNumber } from "@/server/db/number";

import { balanceOf, lockAccount, payerAt } from "./accounts";
import { D, sum, ZERO } from "./money";
import { amountOf, issueBill, takePayment } from "./service";

type Tx = Prisma.TransactionClient;
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

const OPEN: ClaimStatus[] = ["PREAUTH_REQUESTED", "PREAUTH_APPROVED", "SUBMITTED"];

const audit = (tx: Tx, actor: Actor, action: string, claim: { id: string }, account: { patientId: string | null; branchId: string }) =>
  recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType: "insurance_claim", entityId: claim.id, patientId: account.patientId, branchId: account.branchId }, tx);

/** Accounts somebody else pays for, newest first, with their latest claims. */
export async function listInsured(actor: Actor, branchId: string) {
  await requireAtBranch(actor, "insurance", "read", branchId);
  const live = { effectiveTo: null, payer: { type: { not: "SELF" as const } } };
  const accounts = await getDb().patientAccount.findMany({
    where: { branchId, OR: [{ accountPayers: { some: live } }, { insuranceClaims: { some: {} } }] },
    select: {
      id: true, number: true, patientId: true, createdAt: true, accountPayers: { where: live, select: { payer: { select: { id: true, name: true } }, coverage: { select: { policyNumber: true, letterNumber: true } } }, take: 1 },
      insuranceClaims: { include: { payer: { select: { name: true } }, claimEnhancements: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" } },
    },
    orderBy: { createdAt: "desc" }, take: 50,
  });
  const ids = accounts.map((a) => a.id);
  const [labels, charged, paid] = await Promise.all([
    patientLabels(actor, accounts.flatMap((a) => a.patientId ?? [])),
    getDb().charge.groupBy({ by: ["accountId"], where: { accountId: { in: ids } }, _sum: { payerAmount: true } }),
    getDb().payment.findMany({ where: { accountId: { in: ids }, payerId: { not: null } }, select: { accountId: true, amount: true, kind: true, requestKey: true } }),
  ]);
  return accounts.map((a) => {
    const label = a.patientId ? labels.get(a.patientId) : undefined;
    const theirs = paid.filter((p) => p.accountId === a.id);
    return {
      ...a, name: label ? `${label.name} · ${label.uhid}` : "Patient not open to your role", payer: a.accountPayers[0] ?? null,
      payerOwes: (charged.find((c) => c.accountId === a.id)?._sum.payerAmount ?? ZERO).minus(sum(theirs.map((p) => (p.kind === "REFUND" ? p.amount.negated() : p.amount)))),
      claims: a.insuranceClaims.map((c) => ({ ...c, posted: theirs.some((p) => p.requestKey === `${c.id}:0`) })),
    };
  });
}

export async function requestPreauth(actor: Actor, accountId: string, input: { amount: string; note: string; requestKey: string }) {
  const account = uuid(accountId) ? await getDb().patientAccount.findUnique({ where: { id: accountId } }) : null;
  if (!account) throw new Invalid("No such account.");
  await requireAtBranch(actor, "insurance", "create", account.branchId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const requestedAmount = amountOf(input.amount);
  if (requestedAmount.lte(0)) throw new Invalid("Enter the amount.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const repeated = await tx.insuranceClaim.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
    const payer = await payerAt(accountId, new Date(), tx);
    if (!payer) throw new Invalid("This patient pays for themselves. The counter sets a payer on the account first.");
    if (await tx.insuranceClaim.count({ where: { accountId, payerId: payer.payerId, status: { in: OPEN } } })) throw new Invalid("This account already has a claim under way with this payer.");
    const claim = await tx.insuranceClaim.create({ data: {
      number: await nextNumber(tx, account.branchId, "CLM"), accountId, payerId: payer.payerId, requestedAmount, note: input.note.trim().slice(0, 300) || null, requestKey: input.requestKey, createdById: actor.userId,
    } });
    await audit(tx, actor, "claim.requested", claim, account);
    await announce(tx, "billing", account.branchId, accountId);
    return claim;
  });
}

export type ClaimStep = "approve" | "submit" | "settle" | "reject";
const STEPS: Record<ClaimStep, { from: ClaimStatus[]; to: ClaimStatus }> = {
  approve: { from: ["PREAUTH_REQUESTED"], to: "PREAUTH_APPROVED" },
  // An out-patient claim is often sent without asking first.
  submit: { from: ["PREAUTH_REQUESTED", "PREAUTH_APPROVED"], to: "SUBMITTED" },
  settle: { from: ["SUBMITTED"], to: "SETTLED" },
  reject: { from: OPEN, to: "REJECTED" },
};
export const claimSteps = (status: ClaimStatus) => (Object.keys(STEPS) as ClaimStep[]).filter((s) => STEPS[s].from.includes(status));

export async function moveClaim(actor: Actor, id: string, input: { step: string; version: number; amount?: string; approvalNumber?: string; note?: string }) {
  const claim = uuid(id) ? await getDb().insuranceClaim.findUnique({ where: { id }, include: { account: true } }) : null;
  if (!claim) throw new Invalid("No such claim.");
  await requireAtBranch(actor, "insurance", "update", claim.account.branchId);
  const step = Object.hasOwn(STEPS, input.step) ? STEPS[input.step as ClaimStep] : null;
  if (!step) throw new Invalid("Unknown step.");
  if (!step.from.includes(claim.status)) throw new Invalid("That step is not possible for this claim now.");
  const note = input.note?.trim().slice(0, 300) || claim.note;
  const amount = step.to === "PREAUTH_APPROVED" || step.to === "SETTLED" ? amountOf(input.amount ?? "") : null;
  if (amount?.lte(0)) throw new Invalid("Enter the amount.");
  await getDb().$transaction(async (tx) => {
    await lockAccount(tx, claim.accountId);
    if (step.to === "SETTLED" && amount!.gt((await balanceOf(claim.accountId, tx)).payerOwes)) throw new Invalid("That is more than the payer owes on this account.");
    if (step.to === "SUBMITTED" && await tx.claimEnhancement.count({ where: { claimId: id, status: "REQUESTED" } })) throw new Invalid("The payer has not answered the request for more money. Record the answer first.");
    if (step.to === "REJECTED") await tx.claimEnhancement.updateMany({ where: { claimId: id, status: "REQUESTED" }, data: { status: "REJECTED", answer: "The claim was rejected", version: { increment: 1 }, updatedById: actor.userId } });
    const { count } = await tx.insuranceClaim.updateMany({ where: { id, version: input.version }, data: {
      status: step.to, note: step.to === "REJECTED" ? text(input.note ?? "", "Why it was rejected", 300) : note, version: { increment: 1 }, updatedById: actor.userId,
      ...(step.to === "PREAUTH_APPROVED" ? { approvedAmount: amount, approvalNumber: text(input.approvalNumber ?? "", "The approval number", 60) } : {}),
      ...(step.to === "SETTLED" ? { settledAmount: amount } : {}),
    } });
    if (!count) throw new Invalid("Someone else changed this claim. Reload and try again.");
    await audit(tx, actor, `claim.${step.to.toLowerCase()}`, claim, claim.account);
    await announce(tx, "billing", claim.account.branchId, claim.accountId);
  });
}

async function claimToChange(actor: Actor, id: string) {
  const claim = uuid(id) ? await getDb().insuranceClaim.findUnique({ where: { id }, include: { account: true } }) : null;
  if (!claim) throw new Invalid("No such claim.");
  await requireAtBranch(actor, "insurance", "update", claim.account.branchId);
  return claim;
}

/** The stay costs more than was approved: the payer is asked for the rest before the patient leaves. One question at a time. */
export async function askForMore(actor: Actor, id: string, input: { amount: string; reason: string; requestKey: string }) {
  const claim = await claimToChange(actor, id);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const requestedAmount = amountOf(input.amount), reason = text(input.reason, "Why more is needed", 300);
  if (requestedAmount.lte(0)) throw new Invalid("Enter the amount.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, claim.accountId);
    const repeated = await tx.claimEnhancement.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
    if ((await tx.insuranceClaim.findUniqueOrThrow({ where: { id }, select: { status: true } })).status !== "PREAUTH_APPROVED") throw new Invalid("More can be asked once the payer has approved the first amount, and before the claim is sent.");
    if (await tx.claimEnhancement.count({ where: { claimId: id, status: "REQUESTED" } })) throw new Invalid("The payer has not answered the last request yet.");
    const row = await tx.claimEnhancement.create({ data: { claimId: id, requestedAmount, reason, requestKey: input.requestKey, createdById: actor.userId } });
    await audit(tx, actor, "claim.more_asked", claim, claim.account);
    await announce(tx, "billing", claim.account.branchId, claim.accountId);
    return row;
  });
}

/** The payer's answer. What is approved is added to the claim's approved amount. */
export async function answerMore(actor: Actor, enhancementId: string, input: { approved: boolean; amount?: string; approvalNumber?: string; note?: string; version: number }) {
  const row = uuid(enhancementId) ? await getDb().claimEnhancement.findUnique({ where: { id: enhancementId } }) : null;
  if (!row) throw new Invalid("No such request.");
  const claim = await claimToChange(actor, row.claimId);
  const approvedAmount = input.approved ? amountOf(input.amount ?? "") : null;
  if (approvedAmount?.lte(0)) throw new Invalid("Enter the amount approved.");
  const data = input.approved
    ? { status: "APPROVED" as const, approvedAmount, approvalNumber: text(input.approvalNumber ?? "", "The approval number", 60), answer: input.note?.trim().slice(0, 300) || null }
    : { status: "REJECTED" as const, answer: text(input.note ?? "", "Why it was refused", 300) };
  await getDb().$transaction(async (tx) => {
    await lockAccount(tx, claim.accountId);
    const { count } = await tx.claimEnhancement.updateMany({ where: { id: row.id, status: "REQUESTED", version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This request was already answered. Reload the page.");
    if (approvedAmount) await tx.insuranceClaim.update({ where: { id: claim.id }, data: { approvedAmount: { increment: approvedAmount }, version: { increment: 1 }, updatedById: actor.userId } });
    await audit(tx, actor, approvedAmount ? "claim.more_approved" : "claim.more_refused", claim, claim.account);
    await announce(tx, "billing", claim.account.branchId, claim.accountId);
  });
}

/** The second step of a settlement: billing records the payer's money. A claim is posted once. */
export async function postSettlement(actor: Actor, id: string, input: { mode: string; reference: string }) {
  const claim = uuid(id) ? await getDb().insuranceClaim.findUnique({ where: { id }, include: { account: true } }) : null;
  if (!claim) throw new Invalid("No such claim.");
  await requireAtBranch(actor, "payment", "create", claim.account.branchId);
  if (claim.status !== "SETTLED" || !claim.settledAmount) throw new Invalid("The insurance desk records the settled amount first.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, claim.accountId);
    const posted = await tx.payment.count({ where: { requestKey: `${claim.id}:0` } });
    if (!posted && claim.settledAmount!.gt((await balanceOf(claim.accountId, tx)).payerOwes)) throw new Invalid("The payer no longer owes that much on this account.");
    return takePayment(tx, actor, claim.accountId, { tenders: [{ mode: input.mode, amount: claim.settledAmount!, reference: input.reference }], payerId: claim.payerId, requestKey: claim.id });
  });
}

/**
 * What the payer refused becomes the patient's to pay. Nothing that was billed changes: a line of
 * nothing in total moves the amount from the payer's side to the patient's, on a bill of its own, so
 * that it shows among the dues. It also works after the discharge, when most refusals arrive.
 */
export async function moveToPatient(actor: Actor, accountId: string, input: { payerId: string; amount: string; reason: string; requestKey: string }) {
  const account = uuid(accountId) ? await getDb().patientAccount.findUnique({ where: { id: accountId } }) : null;
  if (!account) throw new Invalid("No such account.");
  await requireAtBranch(actor, "billing", "create", account.branchId);
  if (!uuid(input.requestKey) || !uuid(input.payerId)) throw new Invalid("Reload the page and try again.");
  const amount = amountOf(input.amount), reason = text(input.reason, "Reason", 300);
  if (amount.lte(0)) throw new Invalid("Enter the amount.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const source = { sourceType: "payer_refusal", sourceId: input.requestKey, sourceLine: "" };
    const repeated = await tx.charge.findFirst({ where: source });
    if (repeated) return repeated;
    if (await tx.insuranceClaim.count({ where: { accountId, payerId: input.payerId, status: { in: OPEN } } })) throw new Invalid("A claim with this payer is still under way. Settle or reject it first.");
    const payer = await tx.payer.findUnique({ where: { id: input.payerId }, select: { name: true } });
    const [charged, paid] = await Promise.all([
      tx.charge.aggregate({ where: { accountId, payerId: input.payerId }, _sum: { payerAmount: true } }),
      tx.payment.findMany({ where: { accountId, payerId: input.payerId }, select: { amount: true, kind: true } }),
    ]);
    const owes = D(charged._sum.payerAmount ?? 0).minus(sum(paid.map((p) => (p.kind === "REFUND" ? p.amount.negated() : p.amount))));
    // A settlement the insurance desk recorded, whose money billing has not entered yet, is still coming.
    const coming = await tx.insuranceClaim.findMany({ where: { accountId, payerId: input.payerId, status: "SETTLED" }, select: { id: true, settledAmount: true } });
    const entered = await tx.payment.findMany({ where: { requestKey: { in: coming.map((c) => `${c.id}:0`) } }, select: { requestKey: true } });
    const left = owes.minus(sum(coming.filter((c) => !entered.some((e) => e.requestKey === `${c.id}:0`)).map((c) => c.settledAmount ?? ZERO)));
    if (!payer || amount.gt(left)) throw new Invalid(`The payer owes ₹${left.lt(0) ? "0.00" : left.toFixed(2)} that can be moved.`);
    const charge = await tx.charge.create({ data: {
      ...source, accountId, kind: "OTHER", heading: "OTHER", description: `Not paid by ${payer.name}: now the patient's part (${amount.toFixed(2)})`.slice(0, 200), quantity: 1, unitPrice: 0, total: 0,
      patientAmount: amount, payerAmount: amount.negated(), payerId: input.payerId, reason, createdById: actor.userId,
    } });
    await issueBill(tx, actor, accountId, { chargeIds: [charge.id], requestKey: input.requestKey });
    await recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: "account.payer_refused", outcome: "SUCCESS", entityType: "patient_account", entityId: accountId, patientId: account.patientId, branchId: account.branchId }, tx);
    await announce(tx, "billing", account.branchId, accountId);
    return charge;
  });
}

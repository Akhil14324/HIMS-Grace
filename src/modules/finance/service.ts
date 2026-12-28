/**
 * What the hospital owes and pays. Goods received are owed by themselves, goods sent back lower it,
 * other expenses are typed in. A payment settles bills of one supplier; somebody other than the
 * person who entered it approves it, and only then it counts as paid. The books themselves are kept
 * by the hospital's accountant, for whom the day book report is made.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { audit, day, dayOf, holdsAt, isId, listed, namesOf, oneOf, optional, optionalDay, saveOnce, STALE, todayAt, type Tx } from "@/modules/access/input";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { addDays } from "@/modules/appointments/policy";
import { sum, ZERO, type Amount } from "@/modules/billing/money";
import { amountOf } from "@/modules/billing/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { PAY_MODES } from "./policy";

export type BillKind = "receipt" | "return" | "expense";
export interface OpenBill { kind: BillKind; id: string; number: string; reference: string; day: string; dueOn: string; vendorId: string | null; payee: string; total: Amount; left: Amount; overdue: boolean }

const COUNTS = { payment: { status: { in: ["REQUESTED", "APPROVED"] } } } satisfies Prisma.SupplierPaymentLineWhereInput;
const settled = (lines: { amount: Amount }[]) => sum(lines.map((l) => l.amount));

/** Everything not settled yet, oldest due first. A payment that waits for approval already holds its bills. */
async function openBills(db: Tx, branch: { id: string; timezone: string }, only: { vendorId?: string; expenseId?: string } = {}): Promise<OpenBill[]> {
  const today = todayAt(branch.timezone), lines = { where: COUNTS, select: { amount: true } }, vendor = only.vendorId ? { vendorId: only.vendorId } : {};
  const receipts = only.expenseId ? [] : await db.goodsReceipt.findMany({ where: { store: { branchId: branch.id }, cancelledAt: null, ...vendor }, select: { id: true, number: true, invoiceNumber: true, invoiceDate: true, total: true, vendor: { select: { id: true, name: true, paymentDays: true } }, supplierPaymentLines: lines } });
  const returns = only.expenseId ? [] : await db.vendorReturn.findMany({ where: { store: { branchId: branch.id }, ...vendor }, select: { id: true, number: true, createdAt: true, total: true, vendor: { select: { id: true, name: true } }, supplierPaymentLines: lines } });
  const expenses = await db.expense.findMany({ where: { branchId: branch.id, cancelledAt: null, ...vendor, ...(only.expenseId ? { id: only.expenseId } : {}) }, include: { supplierPaymentLines: lines } });
  const rows: Omit<OpenBill, "overdue">[] = [
    ...receipts.map((r) => ({ kind: "receipt" as const, id: r.id, number: r.number, reference: `Invoice ${r.invoiceNumber}`, day: dayOf(r.invoiceDate), dueOn: addDays(dayOf(r.invoiceDate), r.vendor.paymentDays ?? 0), vendorId: r.vendor.id, payee: r.vendor.name, total: r.total, left: r.total.minus(settled(r.supplierPaymentLines)) })),
    ...returns.map((r) => ({ kind: "return" as const, id: r.id, number: r.number, reference: "Goods sent back", day: dayOf(r.createdAt), dueOn: dayOf(r.createdAt), vendorId: r.vendor.id, payee: r.vendor.name, total: r.total.negated(), left: r.total.negated().minus(settled(r.supplierPaymentLines)) })),
    ...expenses.map((e) => ({ kind: "expense" as const, id: e.id, number: e.number, reference: [e.category, e.invoiceNumber && `invoice ${e.invoiceNumber}`].filter(Boolean).join(", "), day: dayOf(e.invoiceDate), dueOn: dayOf(e.dueOn), vendorId: e.vendorId, payee: e.payeeName, total: e.amount, left: e.amount.minus(settled(e.supplierPaymentLines)) })),
  ];
  return rows.filter((r) => !r.left.isZero()).map((r) => ({ ...r, overdue: r.kind !== "return" && r.dueOn < today })).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.number.localeCompare(b.number));
}

/** What each supplier is owed, and expenses to people who are no suppliers. */
export async function payables(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "finance", "read", branchId);
  const bills = await openBills(getDb(), branch);
  const groups = Map.groupBy(bills, (b) => b.vendorId ?? b.id);
  const rows = [...groups].map(([key, list]) => ({
    key, vendorId: list[0].vendorId, payee: list[0].payee, bills: list.length, owed: sum(list.map((b) => b.left)), overdue: sum(list.filter((b) => b.overdue).map((b) => b.left)), oldest: list.find((b) => b.kind !== "return")?.dueOn ?? null,
  })).sort((a, b) => b.overdue.comparedTo(a.overdue) || b.owed.comparedTo(a.owed));
  return { rows, owed: sum(rows.map((r) => r.owed)), overdue: sum(rows.map((r) => r.overdue)) };
}

/** One supplier: what is open, and the last payments. */
export async function supplierAccount(actor: Actor, branchId: string, vendorId: string) {
  const branch = await requireAtBranch(actor, "finance", "read", branchId);
  const vendor = isId(vendorId) ? await getDb().vendor.findFirst({ where: { id: vendorId, hospitalId: branch.hospitalId } }) : null;
  if (!vendor) return null;
  const [open, payments] = await Promise.all([openBills(getDb(), branch, { vendorId }), paymentRows(actor, { branchId, vendorId }, 50)]);
  return { vendor, open, owed: sum(open.map((b) => b.left)), payments };
}

const paymentRow = { supplierPaymentLines: { include: { receipt: { select: { number: true } }, expense: { select: { number: true } }, vendorReturn: { select: { number: true } } } } } satisfies Prisma.SupplierPaymentInclude;
async function paymentRows(actor: Actor, where: Prisma.SupplierPaymentWhereInput, take: number) {
  const rows = await getDb().supplierPayment.findMany({ where, orderBy: { createdAt: "desc" }, take, include: { ...paymentRow, branch: { select: { id: true, hospitalId: true } } } });
  const names = await namesOf(rows.flatMap((r) => [r.createdById, r.decidedById]));
  return rows.map((r) => ({
    ...r, enteredBy: names.get(r.createdById ?? "") ?? "", decidedBy: names.get(r.decidedById ?? "") ?? null,
    settles: r.supplierPaymentLines.map((l) => (l.receipt ?? l.expense ?? l.vendorReturn)!.number),
    mayDecide: r.status === "REQUESTED" && r.createdById !== actor.userId && holdsAt(actor, "finance", "approve", r.branch),
    mayCancel: r.status === "APPROVED" ? holdsAt(actor, "finance", "approve", r.branch) : r.status === "REQUESTED" && r.createdById === actor.userId,
  }));
}
export async function supplierPayments(actor: Actor, branchId: string, waiting = false) {
  await requireAtBranch(actor, "finance", "read", branchId);
  return paymentRows(actor, { branchId, ...(waiting ? { status: "REQUESTED" } : {}) }, 100);
}
export async function getPayment(actor: Actor, id: string) {
  const row = isId(id) ? await getDb().supplierPayment.findUnique({ where: { id }, select: { branchId: true } }) : null;
  if (!row) return null;
  await requireAtBranch(actor, "finance", "read", row.branchId);
  return (await paymentRows(actor, { id }, 1))[0];
}
/** For the bell: payments that this person may approve. */
export const paymentsToApprove = (actor: Actor, branch: { id: string; hospitalId: string }) => holdsAt(actor, "finance", "approve", branch)
  ? getDb().supplierPayment.count({ where: { branchId: branch.id, status: "REQUESTED", createdById: { not: actor.userId } } }) : Promise.resolve(0);

// ───── Expenses ─────

export async function expenses(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "finance", "read", branchId);
  const rows = await getDb().expense.findMany({ where: { branchId }, orderBy: { createdAt: "desc" }, take: 100, include: { supplierPaymentLines: { where: COUNTS, select: { amount: true, payment: { select: { status: true } } } } } });
  const names = await namesOf(rows.map((r) => r.createdById));
  const [categories, vendors] = await Promise.all([settingOf("finance.expenseCategories", { hospitalId: branch.hospitalId }), getDb().vendor.findMany({ where: { hospitalId: branch.hospitalId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  return {
    categories, vendors, rows: rows.map(({ supplierPaymentLines: lines, ...e }) => {
      const paid = settled(lines.filter((l) => l.payment.status === "APPROVED")), held = settled(lines);
      return { ...e, by: names.get(e.createdById ?? "") ?? "", paid, left: e.amount.minus(held), state: e.cancelledAt ? "Cancelled" : paid.gte(e.amount) ? "Paid" : held.gte(e.amount) ? "Waiting for approval" : paid.gt(0) ? "Partly paid" : "To pay" };
    }),
  };
}

export interface ExpenseInput { vendorId: string; payeeName: string; category: string; description: string; invoiceNumber: string; invoiceDate: string; dueOn: string; amount: string; taxAmount: string; requestKey: string }
export async function addExpense(actor: Actor, branchId: string, input: ExpenseInput) {
  const branch = await requireAtBranch(actor, "finance", "create", branchId);
  const vendor = input.vendorId ? await getDb().vendor.findFirst({ where: { id: isId(input.vendorId) ? input.vendorId : undefined, hospitalId: branch.hospitalId, isActive: true } }) : null;
  if (input.vendorId && (!vendor || !isId(input.vendorId))) throw new Invalid("Choose a supplier from the list.");
  const amount = amountOf(text(input.amount, "Amount", 20)), taxAmount = input.taxAmount.trim() ? amountOf(input.taxAmount, "Tax") : ZERO;
  if (amount.lte(0)) throw new Invalid("Enter the amount.");
  if (taxAmount.gte(amount)) throw new Invalid("The tax is part of the amount, so it must be less.");
  const invoiceDate = day(input.invoiceDate, "Date of the bill"), dueOn = optionalDay(input.dueOn, "Pay by") ?? invoiceDate;
  if (dayOf(invoiceDate) > todayAt(branch.timezone)) throw new Invalid("The date of the bill is in the future.");
  if (dueOn < invoiceDate) throw new Invalid("It cannot be due before the date of the bill.");
  const data = {
    branchId, vendorId: vendor?.id ?? null, payeeName: vendor?.name ?? text(input.payeeName, "Paid to", 120), category: listed(await settingOf("finance.expenseCategories", { hospitalId: branch.hospitalId }), input.category, "Choose the kind of expense."),
    description: text(input.description, "What it is for", 300), invoiceNumber: optional(input.invoiceNumber, 60), invoiceDate, dueOn, amount, taxAmount, requestKey: input.requestKey, createdById: actor.userId,
  };
  return saveOnce(input.requestKey, (tx) => tx.expense.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    await lock(tx, `expenses:${branchId}`);
    // The same bill typed twice would be paid twice.
    if (data.invoiceNumber && await tx.expense.count({ where: { branchId, cancelledAt: null, payeeName: { equals: data.payeeName, mode: "insensitive" }, invoiceNumber: { equals: data.invoiceNumber, mode: "insensitive" } } })) throw new Invalid(`Invoice ${data.invoiceNumber} of ${data.payeeName} is already entered.`);
    const row = await tx.expense.create({ data: { ...data, number: await nextNumber(tx, branchId, "EXN") } });
    await audit(tx, actor, "expense.added", "expense", row.id, { branchId });
    return row;
  });
}

export async function cancelExpense(actor: Actor, id: string, input: { reason: string; version: number }) {
  const row = isId(id) ? await getDb().expense.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such expense.");
  await requireAtBranch(actor, "finance", "update", row.branchId);
  const cancelReason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `payables:${row.branchId}:${row.vendorId ?? row.id}`);
    if (await tx.supplierPaymentLine.count({ where: { expenseId: id, ...COUNTS } })) throw new Invalid("A payment was made or asked for. Cancel the payment first.");
    const { count } = await tx.expense.updateMany({ where: { id, version: input.version, cancelledAt: null }, data: { cancelledAt: new Date(), cancelReason, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "expense.cancelled", "expense", id, row);
  });
}

// ───── Payments ─────

export interface PaymentInput { vendorId?: string; expenseId?: string; lines: { kind: string; id: string; amount: string }[]; mode: string; reference: string; paidOn: string; note: string; requestKey: string }

/** Enters a payment for one supplier, or for one expense of someone who is none. It waits for approval. */
export async function enterPayment(actor: Actor, branchId: string, input: PaymentInput) {
  const branch = await requireAtBranch(actor, "finance", "create", branchId);
  const mode = oneOf(PAY_MODES, input.mode, "Choose how it is paid."), paidOn = day(input.paidOn, "Paid on");
  if (dayOf(paidOn) > addDays(todayAt(branch.timezone), 31)) throw new Invalid("The day of payment is more than a month ahead.");
  const reference = mode === "CASH" ? optional(input.reference, 100) : text(input.reference, "Reference number", 100);
  const wanted = input.lines.filter((l) => l.amount.trim()).map((l) => ({ ...l, amount: amountOf(l.amount) })).filter((l) => l.amount.gt(0));
  if (!wanted.length) throw new Invalid("Choose at least one bill and enter how much of it is paid.");
  if (new Set(wanted.map((l) => l.id)).size !== wanted.length) throw new Invalid("A bill is listed twice.");
  if (!isId(input.vendorId) && !isId(input.expenseId)) throw new Invalid("Choose what is paid.");
  const only = isId(input.vendorId) ? { vendorId: input.vendorId } : { expenseId: input.expenseId };
  return saveOnce(input.requestKey, (tx) => tx.supplierPayment.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    await lock(tx, `payables:${branchId}:${input.vendorId || input.expenseId}`);
    const open = await openBills(tx, branch, only);
    const lines = wanted.map((w) => {
      const bill = open.find((b) => b.id === w.id && b.kind === w.kind);
      if (!bill) throw new Invalid("One of the bills was settled in the meantime. Reload the page.");
      if (w.amount.gt(bill.left.abs())) throw new Invalid(`${bill.number}: only ₹${bill.left.abs().toFixed(2)} is open.`);
      return { bill, amount: bill.kind === "return" ? w.amount.negated() : w.amount };
    });
    const amount = sum(lines.map((l) => l.amount));
    if (amount.lte(0)) throw new Invalid("The goods sent back are worth more than the bills chosen. Add a bill, or use less of the return.");
    const row = await tx.supplierPayment.create({ data: {
      number: await nextNumber(tx, branchId, "PV"), branchId, vendorId: lines[0].bill.vendorId, payeeName: lines[0].bill.payee, amount, mode, reference, paidOn, note: optional(input.note), requestKey: input.requestKey, createdById: actor.userId,
      supplierPaymentLines: { create: lines.map((l) => ({ amount: l.amount, createdById: actor.userId, ...(l.bill.kind === "receipt" ? { receiptId: l.bill.id } : l.bill.kind === "expense" ? { expenseId: l.bill.id } : { vendorReturnId: l.bill.id }) })) },
    } });
    await audit(tx, actor, "supplier_payment.entered", "supplier_payment", row.id, { branchId });
    return row;
  });
}

async function paymentAt(id: string) {
  const row = isId(id) ? await getDb().supplierPayment.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such payment.");
  return row;
}
export async function decidePayment(actor: Actor, id: string, input: { approve: boolean; note: string; version: number }) {
  const row = await paymentAt(id);
  await requireAtBranch(actor, "finance", "approve", row.branchId);
  if (row.createdById === actor.userId) throw new Invalid("Somebody else has to approve a payment you entered.");
  const decisionNote = input.approve ? optional(input.note) : text(input.note, "Why it is refused", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.supplierPayment.updateMany({ where: { id, version: input.version, status: "REQUESTED" }, data: { status: input.approve ? "APPROVED" : "REFUSED", decidedById: actor.userId, decidedAt: new Date(), decisionNote, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This payment was already decided. Reload the page.");
    await audit(tx, actor, input.approve ? "supplier_payment.approved" : "supplier_payment.refused", "supplier_payment", id, row);
  });
}

/** One's own while it waits; an approved one, such as a cheque that bounced, only by an approver. The bills are open again. */
export async function cancelPayment(actor: Actor, id: string, input: { reason: string; version: number }) {
  const row = await paymentAt(id);
  await requireAtBranch(actor, "finance", row.status === "REQUESTED" && row.createdById === actor.userId ? "create" : "approve", row.branchId);
  const decisionNote = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.supplierPayment.updateMany({ where: { id, version: input.version, status: { in: ["REQUESTED", "APPROVED"] } }, data: { status: "CANCELLED", decisionNote, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "supplier_payment.cancelled", "supplier_payment", id, row);
  });
}

/** Goods whose invoice was paid cannot be taken off the books before the payment is. */
export const receiptIsPaid = async (tx: Tx, receiptId: string) => (await tx.supplierPaymentLine.count({ where: { receiptId, ...COUNTS } })) > 0;

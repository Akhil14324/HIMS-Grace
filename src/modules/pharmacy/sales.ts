/** The pharmacy counter: selling, taking back, discounts and refunds. */
import "server-only";

import { randomUUID } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { AccessDenied, authorize, permits, type Actor } from "@/modules/access/service";
import { balanceOf, openAccount, openCounterAccount, takeBack as reverseCharges } from "@/modules/billing/accounts";
import { D, sum, ZERO, type Amount } from "@/modules/billing/money";
import { amountOf, billAndPay, payRefund, requestApproval, type Tender } from "@/modules/billing/service";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { settingOf } from "@/modules/settings/service";
import { moveStock, type Movement } from "@/modules/stock/service";
import { itemText, today } from "@/modules/stores/policy";
import { isId, namesOf, once, pageOf, quantityOf, saving, type Tx } from "@/modules/stores/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { requireCounter, requireDispenser, saleWhere } from "./access";
import { give, type GiveLine } from "./giving";
import { allergyGroups } from "@/modules/prescribing/allergy-groups";
import { allergyTo, neverReturned } from "./policy";
import { prescriptionById, requireInForce } from "./prescriptions";

export const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, about: { branchId: string; patientId: string | null }, metadata?: Prisma.InputJsonValue) =>
  recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType, entityId, ...about, metadata }, tx);

/** The surviving record, and every record that is the same person. */
export async function personOf(patientId: string) {
  const found = isId(patientId) ? await getDb().patient.findUnique({ where: { id: patientId }, select: { id: true, mergedIntoId: true } }) : null;
  if (!found) throw new Invalid("No such patient.");
  const id = found.mergedIntoId ?? found.id;
  const merged = await getDb().patient.findMany({ where: { mergedIntoId: id }, select: { id: true } });
  return { id, ids: [id, ...merged.map((m) => m.id)] };
}

export const allergiesOf = (patientIds: string[]) => getDb().patientAllergy.findMany({
  where: { patientId: { in: patientIds }, status: "ACTIVE" }, select: { id: true, substance: true, genericName: true, reaction: true, severity: true }, orderBy: { createdAt: "asc" },
});

/** The stay a patient is admitted for in this branch: its account is the running bill. */
export const stayOf = (patientIds: string[], branchId: string, db: Tx = getDb()) => db.admission.findFirst({
  where: { patientId: { in: patientIds }, branchId, status: "ADMITTED" }, select: { id: true, number: true, accountId: true }, orderBy: { admittedAt: "desc" },
});

export interface SaleInput {
  storeId: string;
  prescriptionId?: string;
  patientId?: string;
  customerName?: string;
  customerMobile?: string;
  prescriberName?: string;
  prescriberAddress?: string;
  /** The seller was shown an allergy to one of the medicines and has checked it. */
  allergyChecked?: boolean;
  tenders: Tender[];
  requestKey: string;
  lines: GiveLine[];
}

/**
 * Gives and bills in one step: stock down, charges, bill and payment, or nothing at all. An admitted
 * patient's medicines go on the running bill instead.
 */
export async function sell(actor: Actor, input: SaleInput) {
  const prescription = input.prescriptionId ? (isId(input.prescriptionId) ? await prescriptionById(input.prescriptionId) : null) : null;
  if (input.prescriptionId && !prescription) throw new Invalid("No such prescription.");
  const asked = prescription?.patientId ?? (input.patientId || null);
  const store = await requireCounter(actor, input.storeId, "create");
  if (prescription) requireInForce(prescription, store.branchId);
  if (asked) await requireCounter(actor, input.storeId, "create", asked);
  const person = asked ? await personOf(asked) : null;

  if (person && !input.allergyChecked && await settingOf("clinical.medicineWarnings", { branchId: store.branchId })) {
    const [allergies, batches] = await Promise.all([allergiesOf(person.ids), getDb().itemBatch.findMany({ where: { id: { in: input.lines.map((l) => l.batchId).filter(isId) } }, select: { item: true } })]);
    const groups = allergyGroups(await settingOf("clinical.allergyGroups", { branchId: store.branchId }));
    const match = batches.find((b) => allergyTo(allergies, b.item, groups));
    if (match) throw new Invalid(`The patient has an allergy recorded to ${allergyTo(allergies, match.item, groups)!.substance}. Check with the patient or the doctor, then tick that you have.`);
  }

  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.pharmacySale.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const stay = person ? await stayOf(person.ids, store.branchId, tx) : null;
    let accountId = stay?.accountId;
    if (!accountId && person) {
      const visits = await tx.visit.findMany({ where: { branchId: store.branchId, patientId: { in: person.ids }, status: "OPEN", type: { not: "INPATIENT" } }, orderBy: { startedAt: "desc" }, take: 10 });
      const visit = visits.find((v) => v.id === prescription?.visitId) ?? visits[0];
      const account = visit ? await openAccount(tx, actor.userId, visit) : null;
      if (account?.status === "OPEN") accountId = account.id;
    }
    accountId ??= (await openCounterAccount(tx, actor.userId, store.branchId, person ? { patientId: person.id } : { name: input.customerName, mobile: input.customerMobile })).id;

    const { sale, charges } = await give(tx, actor, {
      store, accountId, patientId: person?.id ?? null, patientIds: person?.ids, prescriptionId: prescription?.id ?? null, requestKey: input.requestKey, lines: input.lines,
      prescriberName: input.prescriberName?.trim().slice(0, 120) || null, prescriberAddress: input.prescriberAddress?.trim().slice(0, 300) || null,
    });
    const paid = sum(input.tenders.map((t) => amountOf(t.amount || 0)));
    if (stay) {
      if (paid.gt(0)) throw new Invalid("This patient is admitted, so the medicines go on the running bill. Take no payment here.");
    } else {
      // Only this sale is collected here; earlier bills and unbilled work stay with the billing counter.
      const balance = await balanceOf(accountId, tx), before = balance.patientOwes.minus(balance.unbilledPatient);
      const due = before.plus(sum(charges.map((c) => c.patientAmount))).minus(before.gt(0) ? before : ZERO);
      if (paid.gt(due.gt(0) ? due : ZERO)) throw new Invalid(`₹${(due.gt(0) ? due : ZERO).toFixed(2)} is to be paid, not ₹${paid.toFixed(2)}. Enter what is kept, not what was handed over.`);
      await billAndPay(tx, actor, accountId, { tenders: input.tenders, chargeIds: charges.map((c) => c.id), series: "PHB", requestKey: input.requestKey, owedBefore: before });
    }
    await audit(tx, actor, "pharmacy.sold", "pharmacy_sale", sale.id, { branchId: store.branchId, patientId: sale.patientId }, { lines: input.lines.length, allergyChecked: !!input.allergyChecked });
    return sale;
  });
}

// ───── Returns ─────

export interface BackLine { saleLineId: string; quantity: string | number; sealed?: boolean }
const saleLines = { pharmacySaleLines: { include: { item: true, batch: true, saleReturnLines: { select: { quantity: true } } } } } satisfies Prisma.PharmacySaleInclude;
export type SaleWithLines = Prisma.PharmacySaleGetPayload<{ include: typeof saleLines }>;
export const saleById = (id: string) => (isId(id) ? getDb().pharmacySale.findUnique({ where: { id }, include: saleLines }) : Promise.resolve(null));

/** Records what came back, puts it where it belongs, and takes the money off the account. */
export async function takeBack(
  tx: Tx, actor: Actor, saleId: string, input: { lines: BackLine[]; reason: string; requestKey: string },
  place: (line: SaleWithLines["pharmacySaleLines"][number], typed: BackLine) => { storeId: string; kind: Movement["kind"]; restocked: boolean },
) {
  await lock(tx, `sale:${saleId}`);
  const sale = await tx.pharmacySale.findUniqueOrThrow({ where: { id: saleId }, include: saleLines });
  const typed = input.lines.filter((l) => Number(l.quantity) !== 0);
  if (!typed.length) throw new Invalid("Enter how many came back.");
  if (new Set(typed.map((l) => l.saleLineId)).size !== typed.length) throw new Invalid("A line is there twice.");
  const lines = typed.map((t) => {
    const line = sale.pharmacySaleLines.find((l) => l.id === t.saleLineId);
    if (!line) throw new Invalid("That line is not on this bill.");
    const quantity = quantityOf(t.quantity, itemText(line.item)), left = line.quantity.minus(sum(line.saleReturnLines.map((r) => r.quantity)));
    if (quantity.gt(left)) throw new Invalid(left.gt(0) ? `${itemText(line.item)}: only ${left} can still come back.` : `${itemText(line.item)} was already returned in full.`);
    return { id: randomUUID(), line, quantity, ...place(line, t) };
  });
  await moveStock(tx, actor.userId, lines.map((l) => ({ storeId: l.storeId, batchId: l.line.batchId, kind: l.kind, quantity: l.quantity, source: { type: "sale_return_line", id: l.id }, reason: input.reason })));
  const back = await tx.saleReturn.create({ data: {
    number: await nextNumber(tx, sale.branchId, "SRT"), saleId, reason: input.reason, requestKey: input.requestKey, createdById: actor.userId,
    saleReturnLines: { create: lines.map((l) => ({ id: l.id, saleLineId: l.line.id, quantity: l.quantity, restocked: l.restocked })) },
  } });
  const charges = new Map((await tx.charge.findMany({ where: { sourceType: "pharmacy_sale_line", sourceId: { in: lines.map((l) => l.line.id) }, reversesId: null }, select: { id: true, sourceId: true } })).map((c) => [c.sourceId, c.id]));
  const wanted = lines.flatMap((l) => (charges.has(l.line.id) ? [{ chargeId: charges.get(l.line.id)!, quantity: l.quantity }] : []));
  if (wanted.length) await reverseCharges(tx, actor.userId, sale.accountId, wanted, { reason: input.reason, source: { type: "sale_return", id: back.id } });
  // Less than the price when a discount had been given: that part is taken back too.
  const credited = await tx.charge.aggregate({ where: { sourceType: "sale_return", sourceId: back.id }, _sum: { patientAmount: true } });
  const patientAmount = D(credited._sum.patientAmount ?? 0).negated();
  await audit(tx, actor, "pharmacy.returned", "sale_return", back.id, { branchId: sale.branchId, patientId: sale.patientId }, { lines: lines.length });
  await announce(tx, "pharmacy", sale.branchId, saleId);
  return { back, sale, patientAmount };
}

/** The store that keeps what may not be sold. */
export async function holdStore(branchId: string) {
  const store = await getDb().store.findFirst({ where: { branchId, kind: "QUARANTINE", isActive: true }, select: { id: true }, orderBy: { code: "asc" } });
  if (!store) throw new Invalid("This branch has no store for goods that are not for sale. An administrator has to add one.");
  return store.id;
}

/**
 * Takes medicines back at the counter. Sealed ones in date go back on the shelf, others to the store
 * that sells nothing. The money becomes a credit note and, unless the patient is admitted, a request
 * for a refund that someone else approves.
 */
export async function returnSale(actor: Actor, saleId: string, input: { lines: BackLine[]; reason: string; requestKey: string }) {
  const sale = await saleById(saleId);
  if (!sale) throw new Invalid("No such sale.");
  await requireCounter(actor, sale.storeId, "update");
  if (sale.isConsumption || sale.medicineRequestId) throw new Invalid("The ward sends these back from its own screen.");
  const reason = text(input.reason, "Reason", 300);
  const days = await settingOf("pharmacy.returnDays", { branchId: sale.branchId });
  if (Date.now() - sale.createdAt.getTime() > days * 86_400_000) throw new Invalid(`Medicines are taken back for ${days} days after the sale only.`);
  for (const l of input.lines.filter((l) => Number(l.quantity) !== 0)) {
    const item = sale.pharmacySaleLines.find((s) => s.id === l.saleLineId)?.item, never = item && neverReturned(item);
    if (never) throw new Invalid(`${itemText(item)}: ${never}`);
  }
  const hold = await holdStore(sale.branchId);
  return saving(async (tx) => {
    const repeated = await once(tx, input.requestKey, () => tx.saleReturn.findUnique({ where: { requestKey: input.requestKey } }));
    if (repeated) return repeated;
    const { back, patientAmount } = await takeBack(tx, actor, saleId, { ...input, reason }, (line, typed) => {
      const good = !!typed.sealed && !line.batch.recalledAt && (!line.batch.expiry || line.batch.expiry >= today());
      return { storeId: good ? sale.storeId : hold, kind: "SALE_RETURN", restocked: good };
    });
    const admitted = await tx.admission.findFirst({ where: { accountId: sale.accountId, status: "ADMITTED" }, select: { id: true } });
    const held = (await balanceOf(sale.accountId, tx)).patientOwes.negated();
    const refund = held.lt(patientAmount) ? held : patientAmount;
    if (!admitted && refund.gt(0)) await requestApproval(actor, { kind: "REFUND", accountId: sale.accountId, amount: refund, reason: `Medicines returned, ${back.number}`, billId: await billOf(tx, saleId), details: { saleReturnId: back.id } }, tx);
    return back;
  });
}

/** The bill a sale is on. A sale to an admitted patient has none until the final bill. */
async function billOf(db: Tx, saleId: string): Promise<string | null> {
  const lines = await db.pharmacySaleLine.findMany({ where: { saleId }, select: { id: true } });
  return (await db.billLine.findFirst({ where: { charge: { sourceType: "pharmacy_sale_line", sourceId: { in: lines.map((l) => l.id) }, reversesId: null } }, select: { billId: true } }))?.billId ?? null;
}

// ───── Discount and refund, both approved by someone else ─────

async function counterSale(actor: Actor, saleId: string) {
  const sale = await saleById(saleId);
  if (!sale) throw new Invalid("No such sale.");
  await requireCounter(actor, sale.storeId, "update");
  const billId = await billOf(getDb(), saleId);
  if (!billId || sale.medicineRequestId) throw new Invalid("This sale is on the running bill. Ask there.");
  return { sale, billId };
}

/** What a discount may still be asked on: the patient's part of items that allow one, less what was asked before. */
async function discountable(saleId: string, billId: string): Promise<Amount> {
  const lines = await getDb().pharmacySaleLine.findMany({ where: { saleId, item: { discountAllowed: true } }, select: { id: true } });
  const charges = await getDb().charge.findMany({ where: { sourceType: "pharmacy_sale_line", sourceId: { in: lines.map((l) => l.id) }, reversesId: null }, include: { reversals: { select: { patientAmount: true } } } });
  const asked = await getDb().approvalRequest.aggregate({ where: { billId, kind: "CONCESSION", status: { in: ["PENDING", "APPROVED", "USED"] } }, _sum: { amount: true } });
  return sum(charges.map((c) => c.patientAmount.plus(sum(c.reversals.map((r) => r.patientAmount))))).minus(asked._sum.amount ?? 0);
}

export async function askDiscount(actor: Actor, saleId: string, input: { amount: string; reason: string; requestKey: string }) {
  const { sale, billId } = await counterSale(actor, saleId);
  const amount = amountOf(input.amount), most = await discountable(saleId, billId);
  if (amount.gt(most)) throw new Invalid(most.gt(0) ? `A discount can be asked on ₹${most.toFixed(2)} of this bill. Some items allow none.` : "No item on this bill allows a discount.");
  return requestApproval(actor, { kind: "CONCESSION", accountId: sale.accountId, billId, amount, reason: input.reason, requestKey: input.requestKey });
}

/** Asks for the patient's own money that the hospital still holds after a discount or return. */
export async function askRefund(actor: Actor, saleId: string, input: { reason: string; requestKey: string }) {
  const { sale, billId } = await counterSale(actor, saleId);
  const held = (await balanceOf(sale.accountId)).patientOwes.negated();
  const asked = await getDb().approvalRequest.aggregate({ where: { accountId: sale.accountId, kind: "REFUND", status: { in: ["PENDING", "APPROVED"] } }, _sum: { amount: true } });
  const amount = held.minus(asked._sum.amount ?? 0);
  if (amount.lte(0)) throw new Invalid("There is nothing more to pay back.");
  return requestApproval(actor, { kind: "REFUND", accountId: sale.accountId, billId, amount, reason: input.reason, requestKey: input.requestKey });
}

export async function payBack(actor: Actor, saleId: string, approvalId: string, input: { mode: string; reference?: string; requestKey: string }) {
  const { sale } = await counterSale(actor, saleId);
  if (!isId(approvalId) || !(await getDb().approvalRequest.findFirst({ where: { id: approvalId, accountId: sale.accountId, kind: "REFUND" }, select: { id: true } }))) throw new Invalid("No such refund.");
  return payRefund(actor, approvalId, input);
}

// ───── Reading ─────

const personName = { select: { id: true, givenName: true, familyName: true, uhid: true } } as const;
export const nameOf = (p: { givenName: string; familyName: string | null }) => [p.givenName, p.familyName].filter(Boolean).join(" ");

/** One sale with its money. Null when there is none or it is not open to this person. */
export async function getSale(actor: Actor, id: string) {
  const access = await authorize(actor, "dispensing", "read");
  const db = getDb();
  const sale = isId(id) ? await db.pharmacySale.findFirst({ where: { AND: [{ id }, saleWhere(access)] }, include: {
    store: { select: { name: true, id: true } }, branch: { select: { name: true, timezone: true } }, patient: personName, account: { select: { id: true, number: true, customerName: true, customerMobile: true, admission: { select: { status: true } } } },
    prescription: { select: { id: true, number: true, doctor: { select: { name: true } } } }, medicineRequest: { select: { id: true, number: true } },
    pharmacySaleLines: { include: { item: true, batch: true, prescriptionLine: true, saleReturnLines: { select: { quantity: true } } }, orderBy: { id: "asc" } },
    saleReturns: { include: { saleReturnLines: { include: { saleLine: { select: { item: { select: { name: true, strength: true } } } } } } }, orderBy: { createdAt: "asc" } },
  } }) : null;
  if (!sale) return null;
  const billId = await billOf(db, id);
  const [charges, bill, approvals, balance, people] = await Promise.all([
    db.charge.findMany({ where: { sourceType: "pharmacy_sale_line", sourceId: { in: sale.pharmacySaleLines.map((l) => l.id) }, reversesId: null } }),
    billId ? db.bill.findUnique({ where: { id: billId }, include: { creditNotes: { select: { number: true, amount: true } }, paymentAllocations: { include: { payment: { select: { number: true, mode: true } } } } } }) : null,
    billId ? db.approvalRequest.findMany({ where: { billId }, orderBy: { createdAt: "asc" } }) : [],
    billId ? balanceOf(sale.accountId) : null, namesOf([sale.createdById, ...sale.pharmacySaleLines.map((l) => l.checkedById), ...sale.saleReturns.map((r) => r.createdById)]),
  ]);
  return {
    ...sale, bill, approvals, balance, by: people.get(sale.createdById ?? ""), admitted: sale.account.admission?.status === "ADMITTED",
    who: sale.patient ? { name: nameOf(sale.patient), detail: sale.patient.uhid } : { name: sale.account.customerName ?? "Customer", detail: sale.account.customerMobile },
    lines: sale.pharmacySaleLines.map((l) => ({
      ...l, charge: charges.find((c) => c.sourceId === l.id) ?? null, checkedBy: people.get(l.checkedById ?? ""), left: l.quantity.minus(sum(l.saleReturnLines.map((r) => r.quantity))), never: neverReturned(l.item),
    })),
    returns: sale.saleReturns.map((r) => ({ ...r, by: people.get(r.createdById ?? "") })), total: sum(charges.map((c) => c.total)),
    discountable: billId && permits(actor, "dispensing", "update") ? await discountable(id, billId) : D(0),
  };
}

const PAGE_SIZE = 30;
/** The counter's own list, newest first, with bills not paid in full above it. */
export async function listSales(actor: Actor, branchId: string, requested: unknown) {
  await requireDispenser(actor);
  const access = await authorize(actor, "dispensing", "read"), page = pageOf(requested), db = getDb();
  const rows = await db.pharmacySale.findMany({
    where: { AND: [{ branchId, isConsumption: false }, saleWhere(access)] },
    include: { patient: personName, account: { select: { customerName: true } }, medicineRequest: { select: { number: true } }, pharmacySaleLines: { select: { id: true } }, _count: { select: { saleReturns: true } } },
    orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE + 1,
  });
  const shown = rows.slice(0, PAGE_SIZE);
  const totals = await db.charge.findMany({ where: { sourceType: "pharmacy_sale_line", sourceId: { in: shown.flatMap((r) => r.pharmacySaleLines.map((l) => l.id)) }, reversesId: null }, select: { sourceId: true, total: true } });
  const byLine = new Map(totals.map((t) => [t.sourceId, t.total]));
  return { page, more: rows.length > PAGE_SIZE, rows: shown.map((r) => ({ ...r, who: r.patient ? `${nameOf(r.patient)} · ${r.patient.uhid}` : r.account.customerName ?? "Customer", total: sum(r.pharmacySaleLines.map((l) => byLine.get(l.id) ?? 0)) })) };
}

/** Accounts with a pharmacy bill on which the patient still owes. */
export async function pharmacyDues(actor: Actor, branchId: string) {
  await requireDispenser(actor);
  if (!(await authorize(actor, "dispensing", "create")).grants.some((g) => g.scope === "INSTALLATION" || g.branchId === branchId)) throw new AccessDenied();
  return getDb().$queryRaw<{ accountId: string; number: string; who: string; owes: Amount; since: Date }[]>`
    SELECT a."id" AS "accountId", a."number", coalesce(nullif(concat_ws(' ', p."givenName", p."familyName", p."uhid"), ''), a."customerName") AS who, b.since,
      c.charged - coalesce(y.paid, 0) AS owes
    FROM (SELECT "accountId", min("createdAt") AS since FROM bill WHERE "branchId" = ${branchId}::uuid AND "series" = 'PHB' GROUP BY "accountId") b
    JOIN patient_account a ON a."id" = b."accountId" LEFT JOIN patient p ON p."id" = a."patientId"
    JOIN LATERAL (SELECT sum("patientAmount") AS charged FROM charge WHERE "accountId" = a."id") c ON true
    LEFT JOIN LATERAL (SELECT sum(CASE WHEN "kind" = 'REFUND' THEN -"amount" ELSE "amount" END) AS paid FROM payment WHERE "accountId" = a."id" AND "payerId" IS NULL) y ON true
    WHERE c.charged > coalesce(y.paid, 0) ORDER BY b.since LIMIT 50`;
}

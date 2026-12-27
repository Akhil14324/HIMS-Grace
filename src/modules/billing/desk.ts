/** What the billing counter does in one press: a new visit with its money, added services, packages, cancellations, estimates. */
import "server-only";

import type { ConsultationKind, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { bookingChoices, departmentAt } from "@/modules/appointments/availability";
import { recordAudit } from "@/modules/audit/service";
import { visitInReach } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { patientLabels } from "@/modules/patients/service";
import { pricesOf } from "@/modules/pricing/service";
import * as queue from "@/modules/queue/service";
import { settingOf } from "@/modules/settings/service";
import { raiseRequest } from "@/modules/work/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { balanceOf, lockAccount, openAccount, payerAt, postCharge } from "./accounts";
import { consultationFee } from "./consultation";
import { D, lineAmounts, paise, reversalAmounts, sum, ZERO, type Amount } from "./money";
import { COUNTER_KINDS } from "./policy";
import { amountOf, billAndPay, requestApproval, startedCharges, takePayment, type Tender } from "./service";
import { accountInReach } from "./views";

type Tx = Prisma.TransactionClient;
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const paidIn = (tenders: Tender[]) => sum(tenders.map((t) => amountOf(t.amount || 0)));

/** A percentage of what is owed, or an amount in rupees. */
function concessionOf(typed: string, owed: Amount): Amount {
  const percent = /^\s*([\d.]+)\s*%\s*$/.exec(typed);
  if (!percent) return amountOf(typed, "Concession");
  const value = amountOf(percent[1], "Concession");
  if (value.gt(100)) throw new Invalid("A concession is at most 100%.");
  return paise(owed.times(value).div(100));
}

// ───── A new visit ─────

/** What the counter screen offers. */
export async function counterChoices(actor: Actor, patientId: string) {
  const all = await bookingChoices(actor);
  const branches = all.branches.filter((b) => permits(actor, "visit", "create", { branchId: b.id }) && permits(actor, "billing", "create", { branchId: b.id }));
  const hospitalId = { in: branches.map((b) => b.hospital.id) };
  const today = new Date(new Date().toISOString().slice(0, 10));
  const [payers, coverages, referrers, origins, current] = await Promise.all([
    getDb().payer.findMany({ where: { hospitalId, isActive: true, allowsOp: true, type: { not: "SELF" } }, select: { id: true, name: true, hospitalId: true, letterRequired: true }, orderBy: { name: "asc" } }),
    getDb().patientCoverage.findMany({
      where: { isActive: true, OR: [{ patientId }, { patient: { mergedIntoId: patientId } }], AND: [{ OR: [{ validTo: null }, { validTo: { gte: today } }] }] },
      select: { id: true, payerId: true, payerName: true, policyNumber: true, letterNumber: true }, orderBy: { createdAt: "desc" },
    }),
    getDb().referrer.findMany({ where: { hospitalId, isActive: true }, select: { id: true, name: true, hospitalId: true }, orderBy: { name: "asc" }, take: 200 }),
    settingOf("registration.origins", { hospitalId: branches[0]?.hospital.id }),
    getDb().queueEntry.findFirst({
      where: { patientId, branchId: { in: branches.map((b) => b.id) }, status: { in: ["WAITING", "CALLED", "ON_HOLD", "IN_SERVICE"] }, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
      select: { tokenNumber: true, tokenPrefix: true, department: { select: { name: true } }, visit: { select: { patientAccount: { select: { id: true } } } } }, orderBy: { createdAt: "desc" },
    }),
  ]);
  return { branches, departments: all.departments, doctors: all.doctors, payers, coverages, referrers, origins, current };
}
export type CounterChoices = Awaited<ReturnType<typeof counterChoices>>;

export interface Quote {
  suggested: ConsultationKind;
  kind: ConsultationKind;
  free: boolean;
  /** Rupees as text, or null when no fee is set. */
  fee: string | null;
  patient: string | null;
  payer: string | null;
}

/** The fee shown while the form is filled in. The same rules charge it when the visit is saved. */
export async function quoteVisit(actor: Actor, input: { patientId: string; departmentId: string; providerId: string; type: string; kind: string; payerId: string }): Promise<Quote> {
  const department = await departmentAt(input.departmentId);
  await requireAtBranch(actor, "billing", "create", department.branchId);
  if (!uuid(input.patientId)) throw new Invalid("Choose a patient.");
  const payer = uuid(input.payerId) ? await getDb().payer.findFirst({ where: { id: input.payerId, hospitalId: department.branch.hospitalId, isActive: true } }) : null;
  const fee = await consultationFee({
    patientId: input.patientId, hospitalId: department.branch.hospitalId, branchId: department.branchId, departmentId: department.id,
    doctorId: uuid(input.providerId) ? input.providerId : null, visitType: input.type === "EMERGENCY" ? "EMERGENCY" : "OUTPATIENT",
    kind: COUNTER_KINDS.find((k) => k === input.kind), payerId: payer?.id,
  });
  const line = fee.amount && lineAmounts({ quantity: D(1), unitPrice: fee.amount, taxPercent: ZERO, taxIncluded: false, payerDiscountPercent: payer?.discountPercent, payerSharePercent: payer?.payerSharePercent });
  return {
    suggested: fee.suggested, kind: fee.kind, free: fee.free, fee: fee.amount?.toFixed(2) ?? null,
    patient: line ? line.patientAmount.toFixed(2) : null, payer: line ? line.payerAmount.toFixed(2) : null,
  };
}

export interface NewVisit {
  patientId: string;
  /** Set when a booking is checked in; its place and doctor then come from the booking. */
  appointmentId?: string;
  departmentId: string;
  providerId: string;
  type: string;
  kind: string;
  caseType: string;
  reason: string;
  origin: string;
  referrerId: string;
  isConfidential: boolean;
  payerId: string;
  coverageId: string;
  tenders: Tender[];
  concession: string;
  due: string;
  approvalReason: string;
  /** Only for an emergency: the money is collected afterwards. */
  payLater: boolean;
  requestKey: string;
}

export interface SavedVisit {
  token: string;
  accountId: string;
  encounterId: string | null;
  billId: string | null;
  /** The patient was in the queue before, so nothing was made and no money was taken. */
  already: boolean;
  /** Why there is no bill yet. */
  waiting: "APPROVAL" | "LATER" | "NO_PRICE" | null;
}

/** One transaction: visit, encounter, token, account, consultation charge, bill and payments. */
export async function saveVisit(actor: Actor, input: NewVisit): Promise<SavedVisit> {
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const kind = COUNTER_KINDS.find((k) => k === input.kind) ?? null;
  const emergency = input.type === "EMERGENCY";
  const place = input.appointmentId
    ? uuid(input.appointmentId) && uuid(input.patientId) ? await getDb().appointment.findFirst({ where: { id: input.appointmentId, patientId: input.patientId }, select: { departmentId: true } }) : null
    : { departmentId: input.departmentId };
  if (!place) throw new Invalid("No such appointment of this patient.");
  const department = await departmentAt(place.departmentId);
  await requireAtBranch(actor, "billing", "create", department.branchId);
  if (!input.appointmentId && !input.providerId && !emergency) throw new Invalid("Choose the doctor: the consultation fee is the doctor's. Only an emergency can be saved without one.");
  if (input.referrerId && !(uuid(input.referrerId) && await getDb().referrer.count({ where: { id: input.referrerId, hospitalId: department.branch.hospitalId, isActive: true } }))) throw new Invalid("Choose a referrer from the list.");
  const extras: queue.ArrivalExtras = {
    consultationKind: kind, payer: { payerId: input.payerId, coverageId: input.coverageId || null },
    about: {
      caseType: input.caseType === "MEDICO_LEGAL" ? "MEDICO_LEGAL" : "GENERAL", reason: input.reason.trim().slice(0, 200) || null, origin: input.origin.trim().slice(0, 60) || null,
      referrerId: input.referrerId || null, isConfidential: input.isConfidential,
    },
  };
  const arrive = input.appointmentId ? await queue.planCheckIn(actor, input.appointmentId, extras) : await queue.planWalkIn(actor, input, extras);
  const asking = !!(input.concession.trim() || input.due.trim());
  if (asking) text(input.approvalReason, "Reason for the concession or due", 300);

  return getDb().$transaction(async (tx) => {
    const ticket = await arrive(tx);
    const { patientId } = await tx.visit.findUniqueOrThrow({ where: { id: ticket.visitId }, select: { patientId: true } });
    const account = await openAccount(tx, actor.userId, { id: ticket.visitId, patientId, branchId: department.branchId });
    const saved = { token: ticket.token, accountId: account.id, encounterId: ticket.encounterId };
    if (ticket.already) {
      // A second press finds what the first one made.
      const bill = await tx.bill.findUnique({ where: { requestKey: input.requestKey }, select: { id: true } });
      const asked = await tx.approvalRequest.count({ where: { requestKey: { in: [`${input.requestKey}:concession`, `${input.requestKey}:due`] } } });
      return { ...saved, billId: bill?.id ?? null, already: !bill && !asked, waiting: asked ? "APPROVAL" as const : null };
    }
    const charge = await tx.charge.findFirst({ where: { sourceType: "encounter", sourceId: ticket.encounterId!, reversesId: null }, select: { id: true } });
    const paying = paidIn(input.tenders).gt(0);
    if (!charge) {
      if (paying) throw new Invalid("No consultation fee is set for this doctor and kind of visit, so there is nothing to pay. Clear the amount, or ask an administrator to set the fee.");
      return { ...saved, billId: null, already: false, waiting: "NO_PRICE" as const };
    }
    if (asking) {
      const { patientOwes } = await balanceOf(account.id, tx);
      const concession = input.concession.trim() ? concessionOf(input.concession, patientOwes) : ZERO;
      if (concession.gt(0)) await requestApproval(actor, { kind: "CONCESSION", accountId: account.id, amount: concession, reason: input.approvalReason, requestKey: `${input.requestKey}:concession` }, tx);
      const due = input.due.trim() ? amountOf(input.due, "Due") : ZERO;
      if (due.gt(0)) await requestApproval(actor, { kind: "DUE", accountId: account.id, amount: due, reason: input.approvalReason, requestKey: `${input.requestKey}:due` }, tx);
      if (concession.lte(0) && due.lte(0)) throw new Invalid("Enter the concession or the due.");
      // What was paid now is held on the account until the bill can be made.
      if (paying) await takePayment(tx, actor, account.id, { tenders: input.tenders, kind: "ADVANCE", requestKey: input.requestKey });
      return { ...saved, billId: null, already: false, waiting: "APPROVAL" as const };
    }
    if (input.payLater && emergency && !paying) return { ...saved, billId: null, already: false, waiting: "LATER" as const };
    const { bill } = await billExactly(tx, actor, account.id, { tenders: input.tenders, chargeIds: [charge.id], requestKey: input.requestKey });
    return { ...saved, billId: bill.id, already: false, waiting: null };
  });
}

/** Bills chosen lines and takes no more than is owed: anything above that has to be called an advance. */
async function billExactly(tx: Tx, actor: Actor, accountId: string, input: { tenders: Tender[]; chargeIds?: string[]; requestKey: string }) {
  const result = await billAndPay(tx, actor, accountId, input);
  if (result.payments.length && result.owes.lt(0)) throw new Invalid(`That is ₹${result.owes.abs().toFixed(2)} more than is owed. Enter the exact amount, or take an advance.`);
  return result;
}

export async function billNow(actor: Actor, accountId: string, input: { tenders: Tender[]; chargeIds: string[]; requestKey: string }) {
  const account = await accountInReach(actor, accountId);
  await requireAtBranch(actor, "billing", "create", account.branchId);
  if (!input.chargeIds.length) throw new Invalid("Choose what to bill.");
  return getDb().$transaction((tx) => billExactly(tx, actor, accountId, input));
}

/** Money for bills already issued. */
export async function collectDue(actor: Actor, accountId: string, input: { tenders: Tender[]; requestKey: string }) {
  await accountInReach(actor, accountId);
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const { patientOwes, unbilledPatient } = await balanceOf(accountId, tx);
    const repeated = uuid(input.requestKey) && await tx.payment.count({ where: { requestKey: `${input.requestKey}:0` } });
    if (!repeated && paidIn(input.tenders).gt(patientOwes.minus(unbilledPatient))) throw new Invalid(`Only ₹${patientOwes.minus(unbilledPatient).toFixed(2)} is owed on issued bills.`);
    return takePayment(tx, actor, accountId, input);
  });
}

// ───── Services and packages added at the counter ─────

/** Orders go to a department by themselves, so the person has to be allowed to raise one. */
const mayOrder = (actor: Actor, branchId: string) => permits(actor, "work-item", "create", { branchId });

/** Services with a price, for the search box on an account. Beds and medicines have their own screens. */
export async function findServices(actor: Actor, accountId: string, query: string) {
  const account = await accountInReach(actor, accountId);
  const branch = await requireAtBranch(actor, "billing", "create", account.branchId);
  const words = query.trim().slice(0, 60);
  if (words.length < 2) return [];
  const services = await getDb().service.findMany({
    where: { isActive: true, billHeading: { notIn: ["BED", "PHARMACY"] }, OR: [{ name: { contains: words, mode: "insensitive" } }, { code: { startsWith: words, mode: "insensitive" } }] },
    select: { id: true, code: true, name: true, priceEditable: true, quantityEditable: true, billHeading: true }, orderBy: { name: "asc" }, take: 20,
  });
  const payer = await payerAt(accountId);
  const prices = await pricesOf({ serviceIds: services.map((s) => s.id) }, { hospitalId: branch.hospitalId, branchId: branch.id, payerId: payer?.payerId });
  return services.map((s) => ({ ...s, price: prices.get(s.id)?.toFixed(2) ?? null }));
}

export async function addService(actor: Actor, accountId: string, input: { serviceId: string; quantity: string; unitPrice?: string; discount?: string; requestKey: string }) {
  const account = await accountInReach(actor, accountId);
  const branch = await requireAtBranch(actor, "billing", "create", account.branchId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const service = uuid(input.serviceId) ? await getDb().service.findFirst({ where: { id: input.serviceId, isActive: true, billHeading: { notIn: ["BED", "PHARMACY"] } } }) : null;
  if (!service) throw new Invalid("Choose a service.");
  const quantity = Number(input.quantity || 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new Invalid("Quantity must be a whole number from 1 to 1000.");
  if (!service.quantityEditable && quantity !== 1) throw new Invalid("The quantity of this service is always 1.");
  const payer = await payerAt(accountId);
  const listed = (await pricesOf({ serviceIds: [service.id] }, { hospitalId: branch.hospitalId, branchId: branch.id, payerId: payer?.payerId })).get(service.id);
  const typed = input.unitPrice?.trim() ? amountOf(input.unitPrice, "Price") : undefined;
  const discount = input.discount?.trim() ? amountOf(input.discount, "Discount") : ZERO;
  if (!service.priceEditable && (discount.gt(0) || (typed && !(listed && typed.eq(listed))))) throw new Invalid("The price of this service cannot be changed at the counter. Ask for a concession instead.");
  const unitPrice = typed ?? listed;
  if (!unitPrice) throw new Invalid("No price is set for this service. An administrator sets it.");
  if (discount.gt(unitPrice.times(quantity))) throw new Invalid("The discount is more than the price.");
  const performed = await getDb().serviceDepartment.count({ where: { serviceId: service.id, branchId: branch.id, isActive: true } })
    + await getDb().routingRule.count({ where: { serviceId: service.id, branchId: branch.id, isActive: true } });
  if (performed && account.visitId && mayOrder(actor, branch.id)) {
    const request = await raiseRequest(actor, { serviceId: service.id, priority: service.defaultPriority, key: input.requestKey, visitId: account.visitId, quantity, charge: { unitPrice, discount } });
    if (request.status === "UNROUTED") return `${request.number} is saved, but no department can perform it yet, so it is not charged. An administrator has to set that up.`;
    return `${service.name} added and sent to its department.`;
  }
  if (service.billHeading === "INVESTIGATION") {
    throw new Invalid(account.visitId ? "A test is ordered by a doctor or added by a receptionist, so that the department receives it." : "A test needs a visit. Start one at the counter.");
  }
  await getDb().$transaction(async (tx) => {
    const charge = await postCharge(tx, actor.userId, {
      accountId, kind: "SERVICE", heading: service.billHeading, description: service.name, serviceId: service.id, quantity, unitPrice, discount, taxPercent: service.taxPercent,
      source: { type: "counter_service", id: input.requestKey },
    });
    await recordAudit({ ...by(actor), action: "charge.added", outcome: "SUCCESS", entityType: "charge", entityId: charge.id, patientId: account.patientId, branchId: branch.id }, tx);
  });
  return `${service.name} added.`;
}

/** Packages of tests on sale at a branch. */
export async function testPackages(actor: Actor, branchId: string, payerId?: string | null) {
  const branch = await requireAtBranch(actor, "billing", "read", branchId);
  const packages = await getDb().package.findMany({
    where: { hospitalId: branch.hospitalId, isActive: true, kind: "TESTS" }, orderBy: { name: "asc" },
    select: { id: true, name: true, packageItems: { where: { isActive: true, serviceId: { not: null } }, select: { service: { select: { name: true } } } } },
  });
  const prices = await pricesOf({ packageIds: packages.map((p) => p.id) }, { hospitalId: branch.hospitalId, branchId, payerId });
  return packages.flatMap((p) => (prices.has(p.id) ? [{ id: p.id, name: p.name, price: prices.get(p.id)!.toFixed(2), tests: p.packageItems.map((i) => i.service!.name) }] : []));
}

/** Sells a package of tests: one charge for the package, and an order for each of its tests, which the package covers. */
export async function orderPackage(actor: Actor, accountId: string, input: { packageId: string; requestKey: string }) {
  const account = await accountInReach(actor, accountId);
  const branch = await requireAtBranch(actor, "billing", "create", account.branchId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  if (!account.visitId) throw new Invalid("A package of tests needs a visit. Start one at the counter.");
  if (!mayOrder(actor, branch.id)) throw new Invalid("A package sends orders to departments, so a receptionist has to add it.");
  const sold = uuid(input.packageId) ? await getDb().package.findFirst({
    where: { id: input.packageId, hospitalId: branch.hospitalId, kind: "TESTS", isActive: true }, include: { packageItems: { where: { isActive: true, serviceId: { not: null } }, include: { service: { select: { defaultPriority: true, isActive: true } } } } },
  }) : null;
  if (!sold) throw new Invalid("Choose a package.");
  const tests = sold.packageItems.filter((i) => i.service!.isActive);
  if (!tests.length) throw new Invalid("This package has no tests. An administrator sets them.");
  if (!(await visitInReach(actor, account.visitId))?.encounter) throw new Invalid("This visit has ended.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `package:${input.requestKey}`);
    // The form's key is the row's ID, so a second press finds it.
    const repeated = await tx.patientPackage.findUnique({ where: { id: input.requestKey } });
    if (repeated) return repeated;
    const payer = await payerAt(accountId, new Date(), tx);
    const price = (await pricesOf({ packageIds: [sold.id] }, { hospitalId: branch.hospitalId, branchId: branch.id, payerId: payer?.payerId }, tx)).get(sold.id);
    if (!price) throw new Invalid("No price is set for this package. An administrator sets it.");
    const held = await tx.patientPackage.create({ data: { id: input.requestKey, accountId, packageId: sold.id, startsAt: new Date(), createdById: actor.userId } });
    await postCharge(tx, actor.userId, {
      accountId, kind: "PACKAGE", heading: "PACKAGE", description: sold.name, packageId: sold.id, unitPrice: price, source: { type: "patient_package", id: held.id },
    });
    for (const [i, item] of tests.entries()) {
      await raiseRequest(actor, {
        serviceId: item.serviceId!, priority: item.service!.defaultPriority, visitId: account.visitId!, quantity: Number(item.maxQuantity ?? 1),
        // One key for each test, made from the form's.
        key: input.requestKey.slice(0, 24) + (parseInt(input.requestKey.slice(24), 16) + i + 1).toString(16).padStart(12, "0").slice(-12),
      }, tx);
    }
    await recordAudit({ ...by(actor), action: "package.sold", outcome: "SUCCESS", entityType: "patient_package", entityId: held.id, patientId: account.patientId, branchId: branch.id }, tx);
    return held;
  });
}

// ───── Cancellation ─────

/** Asks for chosen charges, or part of them, to be taken back. The approver sees whether the work has begun. */
export async function requestCancellation(actor: Actor, accountId: string, input: { lines: Record<string, string>; reason: string; requestKey: string }) {
  const account = await accountInReach(actor, accountId);
  await requireAtBranch(actor, "approval", "create", account.branchId);
  const ids = Object.keys(input.lines).filter(uuid);
  if (!ids.length) throw new Invalid("Choose what to cancel.");
  return getDb().$transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const repeated = await tx.approvalRequest.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return repeated;
    const rows = await tx.charge.findMany({ where: { accountId, id: { in: ids }, reversesId: null }, include: { reversals: true } });
    if (rows.length !== ids.length) throw new Invalid("No such charge.");
    const waiting = await tx.approvalRequest.findMany({ where: { accountId, kind: "CANCELLATION", status: "PENDING" }, select: { details: true } });
    const asked = new Set(waiting.flatMap((w) => Object.keys((w.details as { charges?: object } | null)?.charges ?? {})));
    const started = await startedCharges(tx, ids);
    const totals: Amount[] = [];
    for (const row of rows) {
      if (row.kind === "ITEM") throw new Invalid("Medicines and items are returned at the pharmacy or the ward, so that the stock is right.");
      if (row.kind === "CONCESSION") throw new Invalid("A concession is taken back with the charge it was given on.");
      if (row.kind === "CONSULTATION" && row.sourceType === "encounter" && !started.has(row.id)) throw new Invalid("Cancel the patient's place in the queue instead. The fee is then taken back by itself.");
      if (asked.has(row.id)) throw new Invalid("A cancellation of this was already asked for.");
      const quantity = amountQuantity(input.lines[row.id]);
      const left = row.quantity.plus(sum(row.reversals.map((r) => r.quantity)));
      if (quantity.lte(0) || quantity.gt(left)) throw new Invalid(left.gt(0) ? `At most ${left} of ${row.description} can be cancelled.` : `${row.description} was already cancelled.`);
      totals.push(reversalAmounts(row, row.reversals, quantity).total.negated());
    }
    return requestApproval(actor, {
      kind: "CANCELLATION", accountId, amount: sum(totals), reason: input.reason, requestKey: input.requestKey,
      details: { charges: Object.fromEntries(ids.map((id) => [id, input.lines[id].trim()])), started: [...started] },
    }, tx);
  });
}

function amountQuantity(typed: string): Amount {
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(typed.trim())) throw new Invalid("Enter the quantity to cancel as a number.");
  return D(typed.trim());
}

// ───── Estimate ─────

/** What a stay or a package may cost, given to the patient on paper. It charges nothing. */
export async function giveEstimate(actor: Actor, accountId: string, input: { packageId: string; amount: string; details: string; requestKey: string }) {
  const account = await accountInReach(actor, accountId);
  const branch = await requireAtBranch(actor, "billing", "create", account.branchId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  if (!account.patientId) throw new Invalid("An estimate is given to a registered patient.");
  const packageId = uuid(input.packageId) ? input.packageId : null;
  if (packageId && !(await getDb().package.count({ where: { id: packageId, hospitalId: branch.hospitalId } }))) throw new Invalid("Choose a package.");
  const listed = packageId ? (await pricesOf({ packageIds: [packageId] }, { hospitalId: branch.hospitalId, branchId: branch.id, payerId: (await payerAt(accountId))?.payerId })).get(packageId) : undefined;
  const amount = input.amount.trim() ? amountOf(input.amount) : listed;
  if (!amount?.gt(0)) throw new Invalid("Enter the amount.");
  const details = input.details.trim().slice(0, 500) || null;
  if (!packageId && !details) throw new Invalid("Say what the estimate is for.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `estimate:${input.requestKey}`);
    const repeated = await tx.estimate.findUnique({ where: { id: input.requestKey } });
    if (repeated) return repeated;
    const row = await tx.estimate.create({ data: { id: input.requestKey, patientId: account.patientId!, branchId: branch.id, visitId: account.visitId, packageId, amount, details, createdById: actor.userId } });
    await recordAudit({ ...by(actor), action: "estimate.given", outcome: "SUCCESS", entityType: "estimate", entityId: row.id, patientId: account.patientId, branchId: branch.id }, tx);
    await announce(tx, "billing", branch.id, accountId);
    return row;
  });
}

/** For the counter's heading. Null when the person may not open the patient. */
export const counterPatient = async (actor: Actor, id: string) => (uuid(id) ? (await patientLabels(actor, [id])).get(id) ?? null : null);

/** What an in-patient is charged for: bed days, ward services and doctors' visits; and the running bill. */
import "server-only";

import type { BillHeading } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { balanceOf, payerAt, postCharge, reverseCharge } from "@/modules/billing/accounts";
import { sum } from "@/modules/billing/money";
import { openCounter, payAccount, setCreditLimit, type Tender } from "@/modules/billing/service";
import { openDepartments } from "@/modules/organization/service";
import { feeOf, pricesOf } from "@/modules/pricing/service";
import { settingOf } from "@/modules/settings/service";
import { doctorsIn } from "@/modules/users/service";
import { raiseRequest } from "@/modules/work/service";
import { getDb } from "@/server/db/client";

import { bedDays, HEADING_LABEL } from "./policy";
import { addEvent, admissionInReach, auditAdmission, by, lockAdmission, uuid, writableAdmission, type Tx } from "./reach";

// ───── Bed days ─────

const BED_DAY = "bed_stay";

/**
 * Charges every bed day begun before a moment and not charged yet, at the price and payer of the
 * day it began. The hospital's rule is the one in force on admission, so a later change of rule never
 * recounts days. A day belongs to the bed held when it began, and once charged to a stay it stays with
 * that one: moving the same day, or two workers at once, cannot charge it twice. Reversed days are not
 * charged again. Call it before the final bill, with the time of discharge.
 */
export async function chargeBedDays(tx: Tx, admissionId: string, upTo = new Date(), actorId: string | null = null) {
  await lockAdmission(tx, admissionId);
  const admission = await tx.admission.findUniqueOrThrow({
    where: { id: admissionId },
    select: {
      admittedAt: true, dischargedAt: true, branchId: true, accountId: true, account: { select: { status: true } }, branch: { select: { hospitalId: true, timezone: true } },
      bedStays: { orderBy: { fromAt: "asc" }, select: { id: true, fromAt: true, toAt: true, bed: { select: {
        location: { select: { departmentId: true } }, bedType: { select: { bedTypeCharges: { where: { isActive: true, service: { isActive: true } }, select: { service: true } } } },
      } } } },
    },
  });
  const result = { posted: 0, unpriced: [] as string[] };
  if (admission.account.status !== "OPEN" || !admission.bedStays.length) return result;
  const place = { hospitalId: admission.branch.hospitalId, branchId: admission.branchId };
  const until = admission.dischargedAt && admission.dischargedAt < upTo ? admission.dischargedAt : upTo;
  const rule = await settingOf("beds.dayRule", place, tx, admission.admittedAt);
  const startsAt = parseClock(await settingOf("beds.dayStartsAt", place, tx, admission.admittedAt)) ?? 0;
  const charged = await tx.charge.findMany({ where: { sourceType: BED_DAY, sourceId: { in: admission.bedStays.map((s) => s.id) }, reversesId: null }, select: { sourceId: true, sourceLine: true } });
  const done = new Set(charged.map((c) => c.sourceLine));
  const owner = new Map(charged.map((c) => [c.sourceLine.split(":")[1], c.sourceId]));

  for (const { number, start } of bedDays(admission.admittedAt, until, { rule, startsAt, timeZone: admission.branch.timezone })) {
    const day = String(number);
    const stay = admission.bedStays.find((s) => s.id === owner.get(day)) ?? admission.bedStays.find((s) => s.fromAt <= start && (!s.toAt || s.toAt > start));
    const services = stay?.bed.bedType.bedTypeCharges.map((c) => c.service).filter((s) => !done.has(`${s.id}:${day}`)) ?? [];
    if (!stay || !services.length) continue;
    const payer = await payerAt(admission.accountId, start, tx);
    const prices = await pricesOf({ serviceIds: services.map((s) => s.id) }, { ...place, payerId: payer?.payerId, at: start }, tx);
    for (const service of services) {
      const unitPrice = prices.get(service.id);
      if (!unitPrice) {
        if (!result.unpriced.includes(service.name)) result.unpriced.push(service.name);
        continue;
      }
      await postCharge(tx, actorId, {
        accountId: admission.accountId, kind: "BED", heading: "BED", description: `${service.name}, day ${day}`, serviceId: service.id, unitPrice, taxPercent: service.taxPercent,
        departmentId: stay.bed.location.departmentId, at: start, source: { type: BED_DAY, id: stay.id, line: `${service.id}:${day}` },
      });
      result.posted += 1;
    }
  }
  return result;
}

/** Bed days of every open admission. One that fails does not hold up the others. For the worker. */
export async function chargeAllBedDays(upTo = new Date()) {
  const open = await getDb().admission.findMany({ where: { status: "ADMITTED", account: { status: "OPEN" } }, select: { id: true }, orderBy: { admittedAt: "asc" } });
  const result = { admissions: open.length, posted: 0, failed: [] as string[] };
  for (const { id } of open) {
    try {
      result.posted += (await getDb().$transaction((tx) => chargeBedDays(tx, id, upTo), { timeout: 60_000 })).posted;
    } catch {
      result.failed.push(id);
    }
  }
  return result;
}

// ───── Tests and ward services ─────

/** Tests, scans and similar that a doctor orders. Ward services, bed days and surgery have their own places. */
export async function orderChoices(actor: Actor, id: string) {
  const admission = await writableAdmission(actor, id);
  const [services, people] = await Promise.all([
    getDb().service.findMany({
      where: { isActive: true, module: { isActive: true }, category: { notIn: ["WARD_SERVICE", "BED_DAY", "THEATRE", "SURGERY"] } }, select: { id: true, name: true }, orderBy: { name: "asc" },
    }),
    getDb().admission.findUniqueOrThrow({ where: { id: admission.id }, select: { mainDoctor: { select: { id: true, name: true } }, secondDoctor: { select: { id: true, name: true } } } }),
  ]);
  return { services, doctors: isDoctor(actor) ? [] : [people.mainDoctor, people.secondDoctor].filter((d) => !!d) };
}

const isDoctor = (actor: Actor) => actor.grants.some((g) => g.role === "DOCTOR");

/** Orders a test from the admission. A nurse names the patient's doctor who asked for it. */
export async function orderService(actor: Actor, id: string, input: { serviceId: string; priority: string; note: string; orderedById: string; key: string; cautionSeen?: boolean }) {
  const admission = await writableAdmission(actor, id);
  if (!isDoctor(actor) && !(input.orderedById && [admission.mainDoctorId, admission.secondDoctorId].includes(input.orderedById))) throw new Invalid("Choose the doctor who asked for it.");
  return raiseRequest(actor, {
    encounterId: admission.encounterId!, serviceId: input.serviceId, priority: input.priority, note: input.note, key: input.key, cautionSeen: input.cautionSeen, orderedById: isDoctor(actor) ? undefined : input.orderedById,
  });
}

/** Things the ward itself does and charges for: oxygen, a dressing. */
export const wardServices = (db: Tx = getDb()) => db.service.findMany({
  where: { isActive: true, category: "WARD_SERVICE", billHeading: { not: "ADMISSION" } }, orderBy: { name: "asc" }, select: { id: true, name: true, quantityEditable: true },
});

function chargeKey(key: string) {
  if (!uuid(key)) throw new Invalid("Reload the page and try again.");
  return key;
}

/** Charges a service the ward has given, by number or hours. Pressing twice charges once. */
export async function giveWardService(actor: Actor, id: string, input: { serviceId: string; quantity: string; key: string }) {
  const admission = await writableAdmission(actor, id);
  const key = chargeKey(input.key);
  const quantity = Number(input.quantity);
  if (!(quantity > 0 && quantity <= 1000) || Math.round(quantity * 1000) !== quantity * 1000) throw new Invalid("Quantity: more than 0, up to 1000, with up to 3 decimals.");
  const service = uuid(input.serviceId) ? await getDb().service.findFirst({ where: { id: input.serviceId, isActive: true, category: "WARD_SERVICE", billHeading: { not: "ADMISSION" } } }) : null;
  if (!service) throw new Invalid("Choose a ward service.");
  if (!service.quantityEditable && quantity !== 1) throw new Invalid("This service is given one at a time.");
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const at = new Date();
    const payer = await payerAt(admission.accountId, at, tx);
    const unitPrice = (await pricesOf({ serviceIds: [service.id] }, { hospitalId: admission.branch.hospitalId, branchId: admission.branchId, payerId: payer?.payerId, at }, tx)).get(service.id);
    if (!unitPrice) throw new Invalid(`${service.name} has no price yet. An administrator has to set one.`);
    const charge = await postCharge(tx, actor.userId, {
      accountId: admission.accountId, kind: "SERVICE", heading: service.billHeading, description: service.name, serviceId: service.id, quantity, unitPrice, taxPercent: service.taxPercent,
      departmentId: admission.departmentId, at, source: { type: "ward_service", id: key },
    });
    if (charge.accountId !== admission.accountId) throw new Invalid("Reload the page and try again.");
    await auditAdmission(tx, actor, "admission.service_given", admission);
    return charge;
  });
}

// ───── Doctors' visits ─────

export async function visitChoices(actor: Actor, id: string) {
  const admission = await writableAdmission(actor, id);
  const departments = await openDepartments([admission.branchId]);
  const doctors = await doctorsIn(departments.map((d) => d.id));
  return { departments: departments.filter((d) => doctors.some((x) => x.departmentId === d.id)), doctors, today: localParts(new Date(), admission.branch.timezone).date };
}

/** Records and charges a doctor's visit to the bedside, or a visiting specialist's, at that doctor's fee. */
export async function recordDoctorVisit(actor: Actor, id: string, input: { doctor: string; kind: string; date: string; again?: boolean; key: string }) {
  const admission = await writableAdmission(actor, id);
  const key = chargeKey(input.key);
  if (input.kind !== "INPATIENT" && input.kind !== "CROSS") throw new Invalid("Choose the kind of visit.");
  const kind = input.kind;
  const [departmentId, doctorId] = input.doctor.split(":");
  const inBranch = (await openDepartments([admission.branchId])).some((d) => d.id === departmentId);
  const doctor = inBranch ? (await doctorsIn([departmentId])).find((d) => d.id === doctorId) : undefined;
  if (!doctor) throw new Invalid("Choose a doctor of this branch.");
  const zone = admission.branch.timezone;
  const now = new Date();
  const today = localParts(now, zone).date;
  if (!isDate(input.date) || input.date > today || input.date < localParts(admission.admittedAt, zone).date) throw new Invalid("Choose a day of this stay, up to today.");
  const from = zonedTime(input.date, 0, zone);
  // An earlier day has no known hour: noon, but within the stay.
  const at = input.date === today ? now : new Date(Math.max(zonedTime(input.date, 720, zone).getTime(), admission.admittedAt.getTime()));
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const repeated = await tx.charge.findFirst({ where: { sourceType: "doctor_visit", sourceId: key, accountId: admission.accountId, reversesId: null } });
    if (repeated) return repeated;
    const next = new Date(from.getTime() + 86_400_000);
    if (!input.again && await tx.charge.count({ where: { accountId: admission.accountId, sourceType: "doctor_visit", doctorId, reversesId: null, reversals: { none: {} }, occurredAt: { gte: from, lt: next } } })) {
      throw new Invalid(`${doctor.name} already has a visit on that day. Tick "Another visit the same day" if there were two.`);
    }
    const payer = await payerAt(admission.accountId, at, tx);
    const fee = await feeOf(doctorId, kind, { hospitalId: admission.branch.hospitalId, branchId: admission.branchId, payerId: payer?.payerId, at }, tx);
    if (!fee) throw new Invalid(`${doctor.name} has no fee for this kind of visit. An administrator has to set one.`);
    const charge = await postCharge(tx, actor.userId, {
      accountId: admission.accountId, kind: "CONSULTATION", heading: kind === "CROSS" ? "CROSS_CONSULTATION" : "CONSULTATION",
      description: `${kind === "CROSS" ? "Specialist's visit" : "Doctor's visit"}, ${doctor.name}`, unitPrice: fee.amount, doctorSharePercent: fee.sharePercent, doctorId, departmentId, at,
      source: { type: "doctor_visit", id: key },
    });
    if (charge.accountId !== admission.accountId) throw new Invalid("Reload the page and try again.");
    await auditAdmission(tx, actor, "admission.doctor_visit", admission);
    return charge;
  });
}

/** What the ward entered by mistake is taken back while it is on no bill; after that the billing desk cancels it. */
export async function cancelWardCharge(actor: Actor, id: string, input: { chargeId: string; reason: string }) {
  const admission = await writableAdmission(actor, id);
  const reason = text(input.reason, "Reason", 300);
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const charge = uuid(input.chargeId)
      ? await tx.charge.findFirst({ where: { id: input.chargeId, accountId: admission.accountId, reversesId: null, sourceType: { in: ["ward_service", "doctor_visit"] } }, include: { billLine: true, reversals: { select: { id: true } } } }) : null;
    if (!charge) throw new Invalid("No such entry.");
    if (charge.reversals.length) throw new Invalid("This was already taken back.");
    if (charge.billLine) throw new Invalid("This is already on a bill. Ask the billing desk to cancel it.");
    const done = await reverseCharge(tx, actor.userId, charge.id, { reason, source: { type: `${charge.sourceType}_cancelled`, id: charge.id } });
    await auditAdmission(tx, actor, "admission.charge_cancelled", admission);
    return done;
  });
}

/** The ward's own entries of one kind. Amounts are on the bill, for those who may see them. */
export async function wardEntries(actor: Actor, id: string, type: "ward_service" | "doctor_visit") {
  const admission = await admissionInReach(actor, id);
  const rows = await getDb().charge.findMany({
    where: { accountId: admission.accountId, sourceType: type, reversesId: null }, orderBy: { occurredAt: "desc" }, take: 100,
    select: { id: true, description: true, quantity: true, occurredAt: true, heading: true, createdById: true, billLine: { select: { id: true } }, reversals: { select: { reason: true } } },
  });
  const people = await getDb().user.findMany({ where: { id: { in: rows.flatMap((r) => r.createdById ?? []) } }, select: { id: true, name: true } });
  return rows.map((r) => ({ ...r, by: people.find((p) => p.id === r.createdById)?.name ?? "—", billed: !!r.billLine, cancelled: r.reversals[0]?.reason ?? null }));
}

// ───── The running bill ─────

const atBranch = (a: { branchId: string; branch: { hospitalId: string } }) => ({ hospitalId: a.branch.hospitalId, branchId: a.branchId });

/** What the patient owes, for the page's heading. Billing roles only; null for others. */
export async function admissionBalance(actor: Actor, id: string) {
  const admission = await admissionInReach(actor, id);
  if (!permits(actor, "billing", "read", atBranch(admission))) return null;
  return balanceOf(admission.accountId);
}

/** Doctors and nurses see what was charged, and the amounts only where the hospital says so. */
async function seesAmounts(actor: Actor, a: { branchId: string; branch: { hospitalId: string } }) {
  if (permits(actor, "billing", "read", atBranch(a))) return true;
  const here = actor.grants.filter((g) => g.resource === "admission" && g.action === "read" && g.branchId === a.branchId).map((g) => g.role);
  return (here.includes("DOCTOR") && await settingOf("clinical.doctorsSeePrices", atBranch(a))) || (here.includes("NURSE") && await settingOf("nursing.showAmounts", atBranch(a)));
}

/** Everything charged so far by heading. Opening it as someone who bills first adds bed days that are due. */
export async function runningBill(actor: Actor, id: string) {
  const admission = await admissionInReach(actor, id);
  const place = atBranch(admission);
  const mayCharge = permits(actor, "billing", "create", place);
  let unpriced: string[] = [];
  if (mayCharge && admission.status === "ADMITTED") {
    ({ unpriced } = await getDb().$transaction((tx) => chargeBedDays(tx, id, new Date(), actor.userId), { timeout: 60_000 }));
  }
  const showBalance = permits(actor, "billing", "read", place);
  const [showAmounts, charges, account, balance, payments, counter] = await Promise.all([
    seesAmounts(actor, admission),
    getDb().charge.findMany({
      where: { accountId: admission.accountId }, orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }], take: 2000,
      select: { id: true, heading: true, description: true, quantity: true, unitPrice: true, discountAmount: true, coveredAmount: true, taxAmount: true, total: true, payerAmount: true, patientAmount: true, occurredAt: true, reason: true, billLine: { select: { bill: { select: { number: true } } } } },
    }),
    getDb().patientAccount.findUniqueOrThrow({ where: { id: admission.accountId }, select: { number: true, creditLimit: true, version: true, status: true } }),
    showBalance ? balanceOf(admission.accountId) : null,
    showBalance ? getDb().payment.findMany({ where: { accountId: admission.accountId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, number: true, kind: true, mode: true, amount: true, createdAt: true } }) : [],
    permits(actor, "payment", "create", place) ? openCounter(actor, admission.branchId) : null,
  ]);
  await recordAudit({ ...by(actor), action: "admission.bill_view", outcome: "SUCCESS", entityType: "admission", entityId: id, patientId: admission.patientId, branchId: admission.branchId });
  const headings = (Object.keys(HEADING_LABEL) as BillHeading[]).map((heading) => {
    const lines = charges.filter((c) => c.heading === heading);
    // Without the right to see them, amounts do not leave the server.
    return { heading, label: HEADING_LABEL[heading], total: showAmounts ? sum(lines.map((l) => l.total)) : null, lines: lines.map((l) => ({
      id: l.id, description: l.description, quantity: l.quantity, at: l.occurredAt, reason: l.reason, bill: l.billLine?.bill.number ?? null,
      amounts: showAmounts ? { unitPrice: l.unitPrice, discount: l.discountAmount, covered: l.coveredAmount, tax: l.taxAmount, total: l.total } : null,
    })) };
  }).filter((h) => h.lines.length);
  return {
    headings, showAmounts, balance, payments, unpriced, account,
    overLimit: !!balance && account.creditLimit !== null && balance.patientOwes.gt(account.creditLimit),
    mayCharge: mayCharge && admission.status === "ADMITTED",
    mayPay: permits(actor, "payment", "create", place) && account.status === "OPEN", counterOpen: !!counter,
    mayLimit: permits(actor, "approval", "approve", place) && account.status === "OPEN",
  };
}

/** Money taken during the stay, kept against the final bill. */
export async function payAdvance(actor: Actor, id: string, input: { tender: Tender; key: string }) {
  const admission = await admissionInReach(actor, id);
  return payAccount(actor, admission.accountId, { tenders: [input.tender], kind: "ADVANCE", requestKey: input.key });
}

export async function limitCredit(actor: Actor, id: string, input: { amount: string; version: number }) {
  const admission = await admissionInReach(actor, id);
  await requireAtBranch(actor, "approval", "approve", admission.branchId);
  if (!input.amount.trim()) throw new Invalid("Enter the credit limit.");
  await setCreditLimit(actor, admission.accountId, input);
  await getDb().$transaction((tx) => addEvent(tx, actor, id, "credit_limit_changed"));
}

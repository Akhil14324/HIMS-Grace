/**
 * Leaving the hospital: the doctor's decision, what has to be cleared, the final bill, the discharge
 * itself and undoing it. The summary is in summary.ts.
 */
import "server-only";

import type { DischargeOutcome, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { localParts, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { balanceOf, lockAccount, payerAt, UNBILLED } from "@/modules/billing/accounts";
import { D, sum, ZERO, type Amount } from "@/modules/billing/money";
import { HEADING_LABEL } from "@/modules/billing/policy";
import { allocate, issueBill, openCounter, payAccount, payRefund, requestApproval, type Tender } from "@/modules/billing/service";
import { changeEncounter, endVisit, joinDepartment, reopenVisit } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import {
  addEvent, admissionInReach, admissionWhere, chargeBedDays, lockAdmission, lockBed, occupyBed, touchAdmission, vacantBeds, vacateBed, writableAdmission,
} from "@/modules/inpatient/service";
import { auditOf, namesOf, requireDoctorOf, uuid, type Tx } from "@/modules/nursing/service";
import { deathAtDischarge, patientLabels } from "@/modules/patients/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { refusedBy } from "@/server/db/lock";

import { begun, onlyReportMissing } from "./summary";
import { localTime, NINE_HEADINGS, STEP_KEYS, STEPS, type Step } from "./policy";

export * from "./summary";

type AdmissionRow = Awaited<ReturnType<typeof admissionInReach>>;
const at = (a: AdmissionRow) => ({ hospitalId: a.branch.hospitalId, branchId: a.branchId });
/** Bills are for the billing desk and cashiers, who hold the whole branch; a pharmacist's own counter is not enough. */
const mayBill = (actor: Actor, a: AdmissionRow) => permits(actor, "billing", "create", at(a));
const requireBiller = (actor: Actor, a: AdmissionRow) => requirePermission(actor, "billing", "create", at(a));

// ───── What is still open ─────

export interface StepState { step: Step; label: string; done: boolean; detail: string; delayReason: string | null }
export interface Progress { steps: StepState[]; owes: Amount; due: Amount; /** The final bill is issued and nothing was charged since. */
  billed: boolean; override: boolean }

/** Every step of several admissions, worked out from the records. The number of questions does not grow with the list. */
export async function progressOf(admissions: { id: string; branchId: string; visitId: string; accountId: string; dischargeDecidedAt: Date | null }[], db: Tx = getDb()): Promise<Map<string, Progress>> {
  const ids = admissions.map((a) => a.id);
  const visitId = { in: admissions.map((a) => a.visitId) };
  const accountId = { in: admissions.map((a) => a.accountId) };
  // One after another: inside a transaction there is only one connection.
  const clearances = await db.dischargeClearance.findMany({ where: { admissionId: { in: ids } } });
  const tests = await db.serviceRequest.findMany({ where: { visitId, status: { in: ["ROUTED", "UNROUTED"] } }, select: { visitId: true, service: { select: { name: true } }, ...begun } });
  const mayWait = admissions.length > 0 && await settingOf("beds.leaveWithPendingReports", { branchId: admissions[0].branchId }, db);
  const operations = await db.surgeryBooking.groupBy({ by: ["visitId"], where: { visitId, status: { in: ["BOOKED", "IN_THEATRE", "RECOVERY"] } }, _count: true });
  const blood = await db.bloodRequest.groupBy({ by: ["visitId"], where: { visitId, status: "REQUESTED" }, _count: true });
  const requests = await db.medicineRequest.groupBy({ by: ["visitId"], where: { visitId, status: { in: ["REQUESTED", "PART_ISSUED", "ISSUED"] } }, _count: true });
  const issues = await db.pharmacySale.groupBy({ by: ["accountId"], where: { accountId, medicineRequestId: { not: null } }, _max: { createdAt: true } });
  const drafts = await db.clinicalRecord.findMany({ where: { admissionId: { in: ids }, type: "DISCHARGE_SUMMARY" }, select: { admissionId: true, clinicalRecordVersions: { select: { status: true } } } });
  const charged = await db.charge.groupBy({ by: ["accountId"], where: { accountId }, _sum: { patientAmount: true } });
  const unbilled = await db.charge.groupBy({ by: ["accountId"], where: { accountId, ...UNBILLED }, _sum: { total: true } });
  const paid = await db.payment.groupBy({ by: ["accountId", "kind"], where: { accountId, payerId: null }, _sum: { amount: true } });
  const approvals = await db.approvalRequest.findMany({ where: { accountId, kind: { in: ["DUE", "DISCHARGE_OVERRIDE"] }, status: { in: ["APPROVED", "USED"] } }, select: { accountId: true, kind: true, amount: true, createdAt: true } });

  return new Map(admissions.map((a) => {
    const row = (step: Step) => clearances.find((c) => c.admissionId === a.id && c.step === step);
    const unfinished = tests.filter((t) => t.visitId === a.visitId);
    const open = unfinished.filter((t) => !mayWait || !onlyReportMissing(t));
    const names = (rows: typeof tests) => [...new Set(rows.map((t) => t.service.name))];
    const awaited = names(unfinished.filter((t) => !open.includes(t)));
    const theatre = operations.find((o) => o.visitId === a.visitId)?._count ?? 0;
    const bags = blood.some((b) => b.visitId === a.visitId);
    const asked = requests.find((r) => r.visitId === a.visitId)?._count ?? 0;
    const lastIssue = issues.find((i) => i.accountId === a.accountId)?._max.createdAt;
    const returned = row("MEDICINES")?.doneAt;
    const checked = !lastIssue || (!!returned && returned >= lastIssue);
    const draft = drafts.find((d) => d.admissionId === a.id)?.clinicalRecordVersions.some((v) => v.status === "DRAFT");
    const owes = D(charged.find((c) => c.accountId === a.accountId)?._sum.patientAmount ?? 0)
      .minus(sum(paid.filter((p) => p.accountId === a.accountId).map((p) => D(p._sum.amount ?? 0).times(p.kind === "REFUND" ? -1 : 1))));
    const mine = approvals.filter((x) => x.accountId === a.accountId);
    const due = mine.filter((x) => x.kind === "DUE").reduce((m, x) => (x.amount.gt(m) ? x.amount : m), ZERO);
    const rest = D(unbilled.find((u) => u.accountId === a.accountId)?._sum.total ?? 0);
    const issued = !!row("BILL")?.doneAt && rest.lte(0);
    const states: Record<Step, [boolean, string]> = {
      MEDICINES: [!asked && checked, asked ? `${asked} request${asked > 1 ? "s" : ""} to the pharmacy still open` : checked ? "" : "A nurse has to confirm that nothing unused is left"],
      TESTS: [!open.length && !theatre && !bags, [...names(open), ...(theatre ? ["an operation"] : []), ...(bags ? ["a blood request"] : [])].join(", ")],
      SUMMARY: [!!row("SUMMARY")?.doneAt, draft ? "Written, not signed" : "Not signed"],
      BILL: [issued && owes.lte(due), !issued ? (row("BILL")?.doneAt ? "Something was charged after the final bill" : "Final bill not issued") : "Waiting for payment"],
      ROOM: [!!row("ROOM")?.doneAt, "Belongings, lines and room to be checked"],
    };
    return [a.id, {
      steps: STEP_KEYS.map((step) => ({ step, label: STEPS[step], done: states[step][0], detail: !states[step][0] ? states[step][1] : step === "TESTS" && awaited.length ? `Reports still to come: ${awaited.join(", ")}` : "", delayReason: row(step)?.delayReason ?? null })),
      owes, due, billed: issued, override: mine.some((x) => x.kind === "DISCHARGE_OVERRIDE" && !!a.dischargeDecidedAt && x.createdAt >= a.dischargeDecidedAt),
    }];
  }));
}

const setStep = (tx: Tx, actor: Actor, admissionId: string, step: Step, data: Prisma.DischargeClearanceUncheckedUpdateInput) =>
  tx.dischargeClearance.upsert({
    where: { admissionId_step: { admissionId, step } }, update: data,
    create: { admissionId, step, createdById: actor.userId, ...(data as Pick<Prisma.DischargeClearanceUncheckedCreateInput, "doneAt" | "doneById" | "delayReason">) },
  });

// ───── The decision ─────

/** A doctor decides that the patient may leave. The clock starts here. */
export async function decideDischarge(actor: Actor, id: string, version: number) {
  const a = await writableAdmission(actor, id);
  await requireDoctorOf(actor, a);
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    if ((await tx.admission.findUniqueOrThrow({ where: { id } })).dischargeDecidedAt) throw new Invalid("The discharge was already decided.");
    await touchAdmission(tx, actor, id, version, { dischargeDecidedAt: new Date(), dischargeDecidedById: actor.userId });
    await tx.dischargeClearance.createMany({ data: STEP_KEYS.map((step) => ({ admissionId: id, step, createdById: actor.userId })), skipDuplicates: true });
    await addEvent(tx, actor, id, "discharge_decided");
    await auditOf(tx, actor, "discharge.decided", "admission", id, a);
    await tell(tx, a);
  });
}

export async function withdrawDecision(actor: Actor, id: string, input: { reason: string; version: number }) {
  const a = await writableAdmission(actor, id);
  await requireDoctorOf(actor, a);
  const reason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    if (!(await tx.admission.findUniqueOrThrow({ where: { id } })).dischargeDecidedAt) throw new Invalid("No discharge is planned.");
    await touchAdmission(tx, actor, id, input.version, { dischargeDecidedAt: null, dischargeDecidedById: null });
    await resetSteps(tx, id);
    await addEvent(tx, actor, id, "discharge_withdrawn", {}, reason);
    await auditOf(tx, actor, "discharge.withdrawn", "admission", id, a);
    await tell(tx, a);
  });
}

/** The stay goes on, so what was cleared has to be cleared again, the summary read again and the rest billed. */
const resetSteps = (tx: Tx, admissionId: string) => tx.dischargeClearance.updateMany({ where: { admissionId }, data: { doneAt: null, doneById: null, delayReason: null } });

async function tell(tx: Tx, a: { id: string; branchId: string }) {
  await announce(tx, "ward", a.branchId, a.id);
  await announce(tx, "bed", a.branchId, a.id);
}

/** What only a person on the ward can say: nothing unused is left, or the patient and room are ready. */
export async function confirmStep(actor: Actor, id: string, step: string) {
  const a = await writableAdmission(actor, id);
  if (step !== "MEDICINES" && step !== "ROOM") throw new Invalid("This step is worked out from the records.");
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    if (step === "MEDICINES" && await tx.medicineRequest.count({ where: { visitId: a.visitId, status: { in: ["REQUESTED", "PART_ISSUED", "ISSUED"] } } })) {
      throw new Invalid("Receive or withdraw the open requests to the pharmacy first.");
    }
    await setStep(tx, actor, id, step, { doneAt: new Date(), doneById: actor.userId });
    await auditOf(tx, actor, `discharge.${step.toLowerCase()}_cleared`, "admission", id, a);
    await tell(tx, a);
  });
}

/** Whoever is waiting says why it takes longer. */
export async function explainDelay(actor: Actor, id: string, step: string, reason: string) {
  const a = await admissionInReach(actor, id);
  if (!mayBill(actor, a)) await writableAdmission(actor, id);
  if (!Object.hasOwn(STEPS, step)) throw new Invalid("Reload the page and try again.");
  if (a.status !== "ADMITTED" || !a.dischargeDecidedAt) throw new Invalid("No discharge is in progress.");
  const delayReason = text(reason, "Reason for the delay", 300);
  await getDb().$transaction(async (tx) => {
    await setStep(tx, actor, id, step as Step, { delayReason });
    await auditOf(tx, actor, "discharge.delay_explained", "admission", id, a);
    await tell(tx, a);
  });
}

// ───── The bill ─────

/** The same bill for the screen and for paper: headings with their lines, and who pays what. */
export async function finalBill(actor: Actor, id: string) {
  const a = await admissionInReach(actor, id);
  await requirePermission(actor, "billing", "read", at(a));
  const [charges, balance, bills, payments, payer, refunds, session] = await Promise.all([
    getDb().charge.findMany({
      where: { accountId: a.accountId }, orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      select: { id: true, heading: true, kind: true, description: true, quantity: true, unitPrice: true, discountAmount: true, coveredAmount: true, taxAmount: true, total: true, payerAmount: true, patientAmount: true, occurredAt: true, reversesId: true },
    }),
    balanceOf(a.accountId),
    getDb().bill.findMany({ where: { accountId: a.accountId }, orderBy: { createdAt: "asc" }, select: { id: true, number: true, isFinal: true, total: true, createdAt: true, creditNotes: { select: { number: true, amount: true } } } }),
    getDb().payment.findMany({ where: { accountId: a.accountId }, orderBy: { createdAt: "asc" }, select: { id: true, number: true, kind: true, mode: true, amount: true, createdAt: true, payerId: true } }),
    payerAt(a.accountId),
    getDb().approvalRequest.findMany({ where: { accountId: a.accountId, kind: { in: ["REFUND", "DUE", "DISCHARGE_OVERRIDE"] }, status: { in: ["PENDING", "APPROVED"] } }, orderBy: { createdAt: "desc" }, select: { id: true, number: true, kind: true, status: true, amount: true } }),
    permits(actor, "payment", "create", at(a)) ? openCounter(actor, a.branchId) : null,
  ]);
  const shown = [...NINE_HEADINGS, ...(["PACKAGE", "OTHER"] as const).filter((h) => charges.some((c) => c.heading === h))];
  const total = (rows: typeof charges, name: "total" | "coveredAmount" | "payerAmount" | "patientAmount" | "discountAmount") => sum(rows.map((c) => c[name]));
  const totals = (rows: typeof charges) => ({ total: total(rows, "total"), covered: total(rows, "coveredAmount"), payer: total(rows, "payerAmount"), patient: total(rows, "patientAmount"), discount: total(rows, "discountAmount") });
  return {
    headings: shown.map((heading) => { const lines = charges.filter((c) => c.heading === heading); return { heading, label: HEADING_LABEL[heading], lines, ...totals(lines) }; }),
    totals: totals(charges), balance, bills, payments, payer: payer?.payer.name ?? null, approvals: refunds, counterOpen: !!session,
    advances: sum(payments.filter((p) => p.kind === "ADVANCE").map((p) => p.amount)),
    final: bills.findLast((b) => b.isFinal) ?? null,
    mayBill: mayBill(actor, a), mayPay: permits(actor, "payment", "create", at(a)), mayAsk: permits(actor, "approval", "create", at(a)),
  };
}

/** A bill for what has been charged so far, whenever the patient or payer asks. */
export async function issueInterimBill(actor: Actor, id: string, requestKey: string) {
  const a = await admissionInReach(actor, id);
  await requireBiller(actor, a);
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    if ((await tx.admission.findUniqueOrThrow({ where: { id } })).status !== "ADMITTED") throw new Invalid("This admission has ended.");
    if (!uuid(requestKey)) throw new Invalid("Reload the page and try again.");
    const repeated = await tx.bill.findUnique({ where: { requestKey } });
    if (repeated) return repeated;
    await chargeBedDays(tx, id, new Date(), actor.userId);
    const bill = await issueBill(tx, actor, a.accountId, { series: "IPB", requestKey });
    await allocate(tx, actor.userId, a.accountId);
    return bill;
  }, { timeout: 30_000 });
}

/** Tests, medicines and anything without a price: a final bill now would miss them. */
function openWork(progress: Progress, unpriced: string[] = []) {
  const steps = progress.steps.filter((s) => (s.step === "TESTS" || s.step === "MEDICINES") && !s.done).map((s) => `${s.label.toLowerCase()} (${s.detail})`);
  return [...steps, ...unpriced.map((name) => `${name} has no price`)];
}

/**
 * Charges the bed days up to now and bills everything not billed yet, once. It is refused while
 * work is open, unless the Billing Head or an administrator approved going on without it.
 */
export async function issueFinalBill(actor: Actor, id: string, requestKey: string) {
  const a = await admissionInReach(actor, id);
  await requireBiller(actor, a);
  if (!uuid(requestKey)) throw new Invalid("Reload the page and try again.");
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const now = await tx.admission.findUniqueOrThrow({ where: { id } });
    if (now.status !== "ADMITTED") throw new Invalid("This admission has ended.");
    if (!now.dischargeDecidedAt) throw new Invalid("The doctor has not decided the discharge yet. An interim bill can be issued any time.");
    const repeated = await tx.bill.findUnique({ where: { requestKey } });
    if (repeated) return repeated;
    const { unpriced } = await chargeBedDays(tx, id, new Date(), actor.userId);
    const progress = (await progressOf([now], tx)).get(id)!;
    const open = openWork(progress, unpriced);
    if (open.length && !progress.override) throw new Invalid(`Still open: ${open.join("; ")}. Finish it, or ask for approval to bill without it.`);
    if (open.length) await tx.approvalRequest.updateMany({ where: { accountId: a.accountId, kind: "DISCHARGE_OVERRIDE", status: "APPROVED" }, data: { status: "USED", version: { increment: 1 } } });
    await lockAccount(tx, a.accountId);
    // Everything may be on interim bills already; then there is nothing to add, and the bill is closed all the same.
    const bill = await tx.charge.count({ where: { accountId: a.accountId, ...UNBILLED, reversesId: null, kind: { not: "CONCESSION" }, reversals: { none: {} } } }) ? await issueBill(tx, actor, a.accountId, { series: "IPB", isFinal: true, requestKey }) : null;
    await allocate(tx, actor.userId, a.accountId);
    await setStep(tx, actor, id, "BILL", { doneAt: new Date(), doneById: actor.userId });
    await addEvent(tx, actor, id, "final_bill", { billId: bill?.id ?? null });
    await tell(tx, a);
    return bill;
  }, { timeout: 30_000 });
}

/** Takes what is owed, through the cashier's own counter. */
export async function takeBalance(actor: Actor, id: string, input: { tender: Tender; requestKey: string }) {
  const a = await admissionInReach(actor, id);
  await payAccount(actor, a.accountId, { tenders: [input.tender], kind: "SETTLEMENT", requestKey: input.requestKey });
  await getDb().$transaction((tx) => tell(tx, a));
}

/** Asks to pay back what is left of an advance, to let a due stand, or to bill with work still open. */
export async function askApproval(actor: Actor, id: string, input: { kind: string; amount: string; reason: string; requestKey: string }) {
  const a = await admissionInReach(actor, id);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  if (input.kind !== "REFUND" && input.kind !== "DUE" && input.kind !== "DISCHARGE_OVERRIDE") throw new Invalid("Choose what to ask for.");
  if (input.kind === "DISCHARGE_OVERRIDE" && !a.dischargeDecidedAt) throw new Invalid("No discharge is in progress.");
  return requestApproval(actor, { kind: input.kind, accountId: a.accountId, amount: input.kind === "DISCHARGE_OVERRIDE" ? 0 : input.amount, reason: input.reason, requestKey: input.requestKey });
}

export async function payBackBalance(actor: Actor, id: string, input: { approvalId: string; mode: string; reference: string; requestKey: string }) {
  const a = await admissionInReach(actor, id);
  if (!uuid(input.approvalId) || !(await getDb().approvalRequest.count({ where: { id: input.approvalId, accountId: a.accountId } }))) throw new Invalid("No such refund.");
  return payRefund(actor, input.approvalId, input);
}

// ───── Leaving ─────

interface SignedSummary { outcome?: DischargeOutcome; causeOfDeath?: string; diedAt?: string }

/**
 * The patient leaves. In this order, because each step depends on the one before: the admission ends,
 * the bed is freed, the encounters close (they cannot while the patient is admitted), then the visit
 * and the account. All of it, or none.
 */
export async function discharge(actor: Actor, id: string, version: number) {
  const a = await writableAdmission(actor, id);
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const now = await tx.admission.findUniqueOrThrow({ where: { id } });
    if (now.status !== "ADMITTED") throw new Invalid("This patient has already been discharged.");
    if (!now.dischargeDecidedAt) throw new Invalid("The doctor has to decide the discharge first.");
    // Holds back a charge, bill or payment being made at this moment.
    await lockAccount(tx, a.accountId);
    const progress = (await progressOf([now], tx)).get(id)!;
    const step = (name: Step) => progress.steps.find((s) => s.step === name)!;
    if (!step("SUMMARY").done) throw new Invalid("The discharge summary is not signed yet.");
    const open = openWork(progress);
    if (open.length && !progress.override) throw new Invalid(`Still open: ${open.join("; ")}.`);
    if (!step("BILL").done && (await settingOf("beds.dischargeNeedsSettledBill", at(a), tx) || !progress.billed)) throw new Invalid(`The bill is not settled: ${step("BILL").detail.toLowerCase()}.`);

    const summary = await tx.clinicalRecordVersion.findFirstOrThrow({ where: { record: { admissionId: id, type: "DISCHARGE_SUMMARY" }, status: "SIGNED" }, orderBy: { number: "desc" }, select: { content: true } });
    const { outcome, causeOfDeath, diedAt } = summary.content as SignedSummary;
    if (!outcome) throw new Invalid("The summary does not say how the patient left. The doctor has to correct it.");
    const left = new Date();
    await touchAdmission(tx, actor, id, version, { status: "DISCHARGED", dischargedAt: left, outcome, causeOfDeath: outcome === "DIED" ? causeOfDeath : null });
    const stay = await vacateBed(tx, actor, id, left);
    const encounters = await tx.encounter.findMany({ where: { visitId: a.visitId, status: { in: ["PLANNED", "IN_PROGRESS"] } } });
    for (const e of encounters) await changeEncounter(tx, actor, e, e.status === "PLANNED" ? "CANCELLED" : "COMPLETED", "Discharged");
    await endVisit(tx, actor, a.visitId);
    await tx.careOrder.updateMany({ where: { admissionId: id, stoppedAt: null }, data: { stoppedAt: left, stoppedById: actor.userId, stopReason: "Discharged" } });
    await tx.patientAccount.update({ where: { id: a.accountId }, data: { status: "CLOSED", version: { increment: 1 }, updatedById: actor.userId } });
    await tx.dischargeClearance.updateMany({ where: { admissionId: id, doneAt: null }, data: { doneAt: left, doneById: actor.userId } });
    if (outcome === "DIED") await deathAtDischarge(tx, actor, a, diedAt ? localTime(diedAt, a.branch.timezone) : left);
    await addEvent(tx, actor, id, "discharged", { bedId: stay?.bedId ?? null, encounterIds: encounters.filter((e) => e.status === "IN_PROGRESS").map((e) => e.id).join(",") });
    await auditOf(tx, actor, "admission.discharged", "admission", id, a);
    await tell(tx, a);
    await announce(tx, "billing", a.branchId, a.accountId);
    return { minutes: Math.round((left.getTime() - now.dischargeDecidedAt.getTime()) / 60_000) };
  }, { timeout: 30_000 });
}

/**
 * Takes back a discharge made by mistake. Closed encounters stay closed, so each department that was
 * caring for the patient starts a new one. What was billed stays billed; the doctor decides the
 * discharge again, corrects the summary, and the rest goes on another final bill.
 */
export async function undoDischarge(actor: Actor, id: string, input: { bedId: string; reason: string }) {
  const a = await admissionInReach(actor, id);
  await requirePermission(actor, "admission", "approve", { ...at(a), patientId: a.patientId });
  const reason = text(input.reason, "Reason", 300);
  if (!uuid(input.bedId)) throw new Invalid("Choose a bed.");
  const visit = { id: a.visitId, patientId: a.patientId, branchId: a.branchId };
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const old = await tx.admission.findUniqueOrThrow({ where: { id } });
    if (old.status !== "DISCHARGED") throw new Invalid("This patient is not discharged.");
    const now = new Date();
    const day = (d: Date) => localParts(d, a.branch.timezone).date;
    if (await settingOf("beds.revokeSameDayOnly", { hospitalId: a.branch.hospitalId }, tx) && day(old.dischargedAt!) !== day(now)) throw new Invalid("A discharge can be undone on the same day only.");
    if (old.outcome === "DIED") await deathAtDischarge(tx, actor, a, null);
    const last = await tx.admissionEvent.findFirst({ where: { admissionId: id, type: "discharged" }, orderBy: { createdAt: "desc" } });
    const closed = (last?.details as { encounterIds?: string } | null)?.encounterIds?.split(",").filter(Boolean) ?? [];
    await reopenVisit(tx, actor, visit);
    await tx.patientAccount.update({ where: { id: a.accountId }, data: { status: "OPEN", version: { increment: 1 }, updatedById: actor.userId } });
    let encounterId = a.encounterId;
    for (const e of await tx.encounter.findMany({ where: { id: { in: closed } }, orderBy: { startedAt: "asc" } })) {
      const next = await joinDepartment(tx, actor, visit, e.departmentId, e.providerId);
      if (e.id === a.encounterId) encounterId = next.id;
    }
    await tx.admission.update({ where: { id }, data: {
      status: "ADMITTED", dischargedAt: null, outcome: null, causeOfDeath: null, dischargeDecidedAt: null, dischargeDecidedById: null, encounterId, version: { increment: 1 }, updatedById: actor.userId,
    } });
    await lockBed(tx, input.bedId);
    // Back to the bed just left, although nobody has cleaned it yet.
    const stay = await tx.bedStay.findFirst({ where: { admissionId: id }, orderBy: { fromAt: "desc" }, select: { bedId: true } });
    if (stay?.bedId === input.bedId) await tx.bed.updateMany({ where: { id: input.bedId, state: "CLEANING", bedStays: { none: { toAt: null } } }, data: { state: "READY", version: { increment: 1 } } });
    const bed = await occupyBed(tx, actor, { admissionId: id, patientId: a.patientId, bedId: input.bedId, branchId: a.branchId, at: now, reason: "Discharge undone" });
    if (bed.location.departmentId) await joinDepartment(tx, actor, visit, bed.location.departmentId, null);
    await tx.careOrder.updateMany({ where: { admissionId: id, stoppedAt: old.dischargedAt, stopReason: "Discharged" }, data: { stoppedAt: null, stoppedById: null, stopReason: null } });
    await resetSteps(tx, id);
    await addEvent(tx, actor, id, "discharge_undone", { bedId: input.bedId }, reason);
    await auditOf(tx, actor, "admission.discharge_undone", "admission", id, a);
    await tell(tx, a);
  }, { timeout: 30_000 }).catch((error) => {
    if (refusedBy(error, "admission_one_open_per_patient")) throw new Invalid("This patient has been admitted again since.");
    if (refusedBy(error, "bed_stay_one_patient")) throw new Invalid("Someone else has just taken that bed. Choose another one.");
    throw error;
  });
}

// ───── Screens ─────

/** What the discharge tab shows, each part only to those it is for. */
export async function dischargeView(actor: Actor, id: string) {
  const a = await admissionInReach(actor, id);
  const more = await getDb().admission.findUniqueOrThrow({ where: { id }, select: { outcome: true, dischargeDecidedById: true, bedStays: { orderBy: { fromAt: "desc" }, take: 1, select: { bed: { select: { id: true, code: true, location: { select: { name: true } }, bedStays: { where: { toAt: null }, select: { id: true } } } } } } } });
  const sameDay = !!a.dischargedAt && localParts(a.dischargedAt, a.branch.timezone).date === localParts(new Date(), a.branch.timezone).date;
  const mayUndo = a.status === "DISCHARGED" && permits(actor, "admission", "approve", at(a)) && (sameDay || !(await settingOf("beds.revokeSameDayOnly", { hospitalId: a.branch.hospitalId })));
  const [progress, names, beds] = await Promise.all([
    progressOf([a]), namesOf([more.dischargeDecidedById]), mayUndo ? vacantBeds(actor, a.branchId, a.patientId) : [],
  ]);
  const last = more.bedStays[0]?.bed;
  const ward = a.status === "ADMITTED" && permits(actor, "admission", "update", at(a));
  return {
    admission: a, outcome: more.outcome, decidedBy: names.get(more.dischargeDecidedById ?? "") ?? null, progress: progress.get(id)!,
    beds: [...(last && !last.bedStays.length ? [{ id: last.id, code: last.code, ward: last.location.name }] : []), ...beds.filter((b) => b.id !== last?.id)],
    may: { ward, doctor: ward && permits(actor, "encounter", "approve", at(a)), read: permits(actor, "clinical-history", "read"), bill: permits(actor, "billing", "read", at(a)), delay: ward || mayBill(actor, a), undo: mayUndo },
  };
}

/** Discharges under way with how long since the doctor's decision, and today's finished ones. */
export async function dischargesInProgress(actor: Actor, branchId: string) {
  const access = await authorize(actor, "admission", "read");
  const branch = await getDb().branch.findUnique({ where: { id: branchId }, select: { timezone: true } });
  if (!branch) throw new Invalid("Choose a branch.");
  const now = new Date();
  const today = zonedTime(localParts(now, branch.timezone).date, 0, branch.timezone);
  const rows = await getDb().admission.findMany({
    where: { AND: [admissionWhere(access), { branchId, dischargeDecidedAt: { not: null }, OR: [{ status: "ADMITTED" }, { dischargedAt: { gte: today } }] }] },
    select: {
      id: true, number: true, branchId: true, patientId: true, visitId: true, accountId: true, status: true, dischargeDecidedAt: true, dischargedAt: true, mainDoctor: { select: { name: true } },
      bedStays: { orderBy: { fromAt: "desc" }, take: 1, select: { bed: { select: { code: true, location: { select: { name: true } } } } } },
    }, orderBy: { dischargeDecidedAt: "asc" }, take: 100,
  });
  const waiting = rows.filter((r) => r.status === "ADMITTED");
  const [labels, progress] = await Promise.all([patientLabels(actor, rows.map((r) => r.patientId)), progressOf(waiting)]);
  await recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: "discharge.list", outcome: "SUCCESS", entityType: "admission", branchId, metadata: { results: rows.length } });
  const view = rows.map((r) => ({
    id: r.id, number: r.number, patient: labels.get(r.patientId) ?? null, doctor: r.mainDoctor.name, bed: r.bedStays[0]?.bed ?? null, decidedAt: r.dischargeDecidedAt!, dischargedAt: r.dischargedAt,
    waitsFor: progress.get(r.id)?.steps.filter((s) => !s.done) ?? [],
  }));
  return { waiting: view.filter((r) => !r.dischargedAt), done: view.filter((r) => r.dischargedAt), now, timezone: branch.timezone };
}

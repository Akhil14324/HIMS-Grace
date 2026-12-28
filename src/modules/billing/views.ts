/** What the billing screens and prints show. Every read is limited in SQL to the caller's reach. */
import "server-only";

import type { BillHeading, Prisma } from "@/generated/prisma/client";
import { everywhere, type Access } from "@/modules/access/policy";
import { Invalid } from "@/modules/access/errors";
import { auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { localParts, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { patientLabels, searchPatients } from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

import { balanceOf, payerAt, UNBILLED } from "./accounts";
import { D, sum, ZERO, type Amount } from "./money";
import { approvalLimits, cashInHand, openCounter } from "./service";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const person = { select: { name: true } } as const;

/** Billing people see their branch or hospital. A pharmacist sees only accounts the pharmacy charged. */
function accountWhere(access: Access): Prisma.PatientAccountWhereInput {
  if (everywhere(access.grants)) return {};
  return { OR: access.grants.map((g): Prisma.PatientAccountWhereInput => {
    switch (g.scope) {
      case "HOSPITAL": return { branch: { hospitalId: g.hospitalId! } };
      case "BRANCH": return { branchId: g.branchId! };
      default: return { branchId: g.branchId!, OR: [{ pharmacySales: { some: {} } }, { charges: { some: { departmentId: g.departmentId! } } }] };
    }
  }) };
}

/** An account the caller may open, or a refusal that looks the same as a missing one. */
export async function accountInReach(actor: Actor, id: string) {
  const access = await authorize(actor, "billing", "read");
  const account = uuid(id) ? await getDb().patientAccount.findFirst({ where: { AND: [{ id }, accountWhere(access)] } }) : null;
  if (!account) {
    await auditDenied(actor, "billing", "read");
    throw new Invalid("No such account.");
  }
  return account;
}

const nameOf = (labels: Awaited<ReturnType<typeof patientLabels>>, account: { patientId: string | null; customerName: string | null } | null) => {
  if (!account) return "—";
  if (!account.patientId) return account.customerName ?? "Customer";
  const label = labels.get(account.patientId);
  return label ? `${label.name} · ${label.uhid}` : "Patient not open to your role";
};
const labelsFor = (actor: Actor, accounts: ({ patientId: string | null } | null)[]) => patientLabels(actor, accounts.flatMap((a) => a?.patientId ?? []));

/** What is left of each line after what was taken back. */
const leftOf = <T extends { quantity: Amount; total: Amount; patientAmount: Amount; reversals: { quantity: Amount; total: Amount; patientAmount: Amount }[] }>(row: T) => ({
  ...row, left: row.quantity.plus(sum(row.reversals.map((r) => r.quantity))), net: row.total.plus(sum(row.reversals.map((r) => r.total))),
  patientNet: row.patientAmount.plus(sum(row.reversals.map((r) => r.patientAmount))),
});
const lineSelect = {
  id: true, kind: true, heading: true, description: true, quantity: true, unitPrice: true, discountAmount: true, coveredAmount: true, taxAmount: true, taxPercent: true, total: true,
  patientAmount: true, payerAmount: true, occurredAt: true, sourceType: true, reversals: { select: { quantity: true, total: true, patientAmount: true } }, billLine: { select: { bill: { select: { number: true } } } },
} satisfies Prisma.ChargeSelect;

export async function getAccount(actor: Actor, id: string, heading?: string) {
  await accountInReach(actor, id);
  const db = getDb();
  const account = await db.patientAccount.findUniqueOrThrow({
    where: { id },
    include: {
      branch: { select: { name: true, hospitalId: true, timezone: true } },
      visit: { select: { id: true, visitNumber: true, type: true, status: true, startedAt: true, caseType: true, isConfidential: true, department: person, provider: person } },
    },
  });
  const [labels, balance, payer, groups, unbilled, bills, payments, credits] = await Promise.all([
    labelsFor(actor, [account]), balanceOf(id), payerAt(id),
    db.charge.groupBy({ by: ["heading"], where: { accountId: id }, _sum: { total: true, patientAmount: true, payerAmount: true } }),
    db.charge.findMany({ where: { accountId: id, reversesId: null, ...UNBILLED }, select: lineSelect, orderBy: { occurredAt: "asc" }, take: 500 }),
    db.bill.findMany({ where: { accountId: id }, include: { creditNotes: { select: { amount: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.payment.findMany({ where: { accountId: id }, include: { payer: person }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.creditNote.findMany({ where: { bill: { accountId: id } }, include: { bill: { select: { number: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const counts = await db.charge.groupBy({ by: ["heading"], where: { accountId: id, reversesId: null }, _count: true });
  // A short account shows its lines at once; a long one waits for a click.
  const shown = groups.find((g) => g.heading === heading)?.heading ?? null;
  const all = sum(counts.map((c) => c._count)).lte(50);
  const lines = all || shown ? await db.charge.findMany({
    where: { accountId: id, reversesId: null, ...(shown ? { heading: shown } : {}) }, select: lineSelect, orderBy: { occurredAt: "asc" }, take: 1000,
  }) : [];
  await recordAudit({ ...by(actor), action: "account.view", outcome: "SUCCESS", entityType: "patient_account", entityId: id, patientId: account.patientId, branchId: account.branchId });
  return {
    ...account, name: nameOf(labels, account), balance, payer: payer && { id: payer.payerId, name: payer.payer.name, policy: payer.coverage?.policyNumber ?? null, coverageId: payer.coverageId },
    groups: groups.map((g) => ({ heading: g.heading, count: counts.find((c) => c.heading === g.heading)?._count ?? 0, total: g._sum.total ?? ZERO, patient: g._sum.patientAmount ?? ZERO, payer: g._sum.payerAmount ?? ZERO })),
    unbilled: unbilled.map(leftOf).filter((c) => c.left.gt(0)), lines: lines.map(leftOf), shown, all, bills, payments, credits,
  };
}
export type AccountView = Awaited<ReturnType<typeof getAccount>>;

/** Payers and the patient's policies, for changing who pays. */
export async function payerChoices(actor: Actor, accountId: string) {
  const account = await accountInReach(actor, accountId);
  const { hospitalId } = await getDb().branch.findUniqueOrThrow({ where: { id: account.branchId }, select: { hospitalId: true } });
  const [payers, policies] = await Promise.all([
    getDb().payer.findMany({ where: { hospitalId, isActive: true, type: { not: "SELF" } }, select: { id: true, name: true, letterRequired: true }, orderBy: { name: "asc" } }),
    account.patientId ? getDb().patientCoverage.findMany({
      where: { isActive: true, OR: [{ patientId: account.patientId }, { patient: { mergedIntoId: account.patientId } }] }, select: { id: true, payerId: true, payerName: true, policyNumber: true, letterNumber: true },
    }) : [],
  ]);
  return { payers, policies };
}

// ───── Home and lists ─────

/** The first moment of today at a branch. */
export const startOfDay = (timeZone: string, date = localParts(new Date(), timeZone).date) => zonedTime(date, 0, timeZone);

/** Charges of the day that nobody has billed, for out-patients. */
export async function unpaidToday(actor: Actor, branch: { id: string; timezone: string }) {
  const access = await authorize(actor, "billing", "read");
  const rows = await getDb().charge.groupBy({
    by: ["accountId"], where: { ...UNBILLED, occurredAt: { gte: startOfDay(branch.timezone) }, account: { AND: [accountWhere(access), { branchId: branch.id, visit: { type: { not: "INPATIENT" } } }] } },
    _sum: { patientAmount: true }, _max: { occurredAt: true }, having: { patientAmount: { _sum: { gt: 0 } } }, orderBy: { _max: { occurredAt: "desc" } }, take: 30,
  });
  const accounts = await getDb().patientAccount.findMany({ where: { id: { in: rows.map((r) => r.accountId) } }, select: { id: true, number: true, patientId: true, customerName: true } });
  const labels = await labelsFor(actor, accounts);
  return rows.map((r) => {
    const account = accounts.find((a) => a.id === r.accountId)!;
    return { id: r.accountId, number: account.number, name: nameOf(labels, account), amount: r._sum.patientAmount ?? ZERO, at: r._max.occurredAt! };
  });
}

/** Patients who owe money on issued bills, the largest first. */
export async function listDues(actor: Actor, branchId: string, page = 1) {
  await authorize(actor, "billing", "read");
  await requireAtBranch(actor, "billing", "read", branchId);
  const size = 50;
  const rows = await getDb().$queryRaw<{ id: string; owes: Prisma.Decimal; billedAt: Date }[]>`
    SELECT a."id", c.billed - coalesce(p.paid, 0) AS owes, c."billedAt"
    FROM patient_account a
    JOIN LATERAL (
      SELECT sum(c."patientAmount") AS billed, max(b."createdAt") AS "billedAt" FROM charge c
      LEFT JOIN bill_line l ON l."chargeId" = c."id" LEFT JOIN bill b ON b."id" = l."billId" LEFT JOIN credit_note_line n ON n."chargeId" = c."id"
      WHERE c."accountId" = a."id" AND (l."id" IS NOT NULL OR n."id" IS NOT NULL)
    ) c ON c.billed > 0
    LEFT JOIN LATERAL (
      SELECT sum(CASE WHEN p."kind" = 'REFUND' THEN -p."amount" ELSE p."amount" END) AS paid FROM payment p WHERE p."accountId" = a."id" AND p."payerId" IS NULL
    ) p ON true
    WHERE a."branchId" = ${branchId}::uuid AND c.billed - coalesce(p.paid, 0) > 0
    ORDER BY owes DESC, a."id" LIMIT ${size + 1} OFFSET ${(Math.max(1, page) - 1) * size}`;
  const access = await authorize(actor, "billing", "read");
  const accounts = await getDb().patientAccount.findMany({
    where: { AND: [accountWhere(access), { id: { in: rows.map((r) => r.id) } }] },
    select: { id: true, number: true, patientId: true, customerName: true, visit: { select: { type: true } }, approvalRequests: { where: { kind: "DUE", status: { in: ["APPROVED", "USED"] } }, include: { decidedBy: person }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const labels = await labelsFor(actor, accounts);
  return {
    more: rows.length > size,
    rows: rows.slice(0, size).flatMap((r) => {
      const account = accounts.find((a) => a.id === r.id);
      return account ? [{ id: r.id, number: account.number, name: nameOf(labels, account), type: account.visit?.type ?? null, owes: D(r.owes), billedAt: r.billedAt, approvedBy: account.approvalRequests[0]?.decidedBy?.name ?? null }] : [];
    }),
  };
}

export type ApprovalList = "waiting" | "pay" | "mine" | "done";

/** Requests of one branch. `waiting` can be decided; `pay` are refunds approved and not yet paid. */
export async function listApprovals(actor: Actor, branchId: string, list: ApprovalList, take = 50) {
  const branch = await requireAtBranch(actor, "approval", "read", branchId);
  const access = await authorize(actor, "approval", "read");
  // Whoever may decide sees everyone's; the others see their own.
  const everyone = permits(actor, "approval", "approve", { branchId, hospitalId: branch.hospitalId }) || access.grants.some((g) => g.scope === "BRANCH" || g.scope === "HOSPITAL");
  const wanted: Record<ApprovalList, Prisma.ApprovalRequestWhereInput> = {
    waiting: { status: "PENDING" }, pay: { kind: "REFUND", status: "APPROVED" }, mine: { requestedById: actor.userId }, done: { status: { notIn: ["PENDING"] } },
  };
  const waiting = list === "waiting" || list === "pay";
  return approvalRows(actor, branch, { AND: [{ branchId }, wanted[list], everyone ? {} : { requestedById: actor.userId }] }, waiting ? "asc" : "desc", take);
}

export async function accountApprovals(actor: Actor, accountId: string) {
  const account = await accountInReach(actor, accountId);
  const branch = await requireAtBranch(actor, "approval", "read", account.branchId);
  return approvalRows(actor, branch, { accountId }, "desc", 50);
}

async function approvalRows(actor: Actor, branch: { id: string; hospitalId: string }, where: Prisma.ApprovalRequestWhereInput, order: "asc" | "desc", take: number) {
  const rows = await getDb().approvalRequest.findMany({
    where, include: { requestedBy: person, decidedBy: person, bill: { select: { number: true } }, account: { select: { id: true, number: true, patientId: true, customerName: true } } },
    orderBy: { createdAt: order }, take,
  });
  const labels = await labelsFor(actor, rows.map((r) => r.account));
  // What a cancellation would take back, in words.
  const detail = (r: (typeof rows)[number]) => (r.details ?? {}) as { charges?: Record<string, string>; started?: string[] };
  const charges = await getDb().charge.findMany({ where: { id: { in: rows.flatMap((r) => Object.keys(detail(r).charges ?? {})) } }, select: { id: true, description: true, quantity: true } });
  const mayDecide = permits(actor, "approval", "approve", { branchId: branch.id, hospitalId: branch.hospitalId });
  const within = mayDecide ? await approvalLimits(getDb(), actor, branch.id) : null;
  return rows.map((r) => {
    const { charges: asked = {}, started = [] } = detail(r);
    return {
      ...r, details: undefined, name: nameOf(labels, r.account), own: r.requestedById === actor.userId,
      lines: charges.filter((c) => asked[c.id]).map((c) => ({ text: `${asked[c.id]} of ${c.quantity} × ${c.description}`, started: started.includes(c.id) })),
      withinLimit: r.status === "PENDING" && r.requestedById !== actor.userId && !!within?.(r),
    };
  });
}
export type ApprovalRow = Awaited<ReturnType<typeof approvalRows>>[number];

/** How many requests this person could decide, for the home screen. */
export async function approvalsForMe(actor: Actor, branchId: string) {
  if (!permits(actor, "approval", "approve")) return 0;
  await requireAtBranch(actor, "approval", "approve", branchId);
  return getDb().approvalRequest.count({ where: { branchId, status: "PENDING", requestedById: { not: actor.userId } } });
}

export async function myCounter(actor: Actor, branchId: string) {
  if (!permits(actor, "payment", "create")) return null;
  await requireAtBranch(actor, "payment", "create", branchId);
  const session = await openCounter(actor, branchId);
  return { session, expected: session ? await cashInHand(getDb(), session.id) : ZERO };
}

export interface Hit {
  href: string;
  label: string;
  note: string;
}

/** Finds a patient's accounts, or a bill, receipt, credit note or account by its number. */
export async function findBilling(actor: Actor, query: string): Promise<Hit[]> {
  const access = await authorize(actor, "billing", "read");
  const words = query.trim().slice(0, 80);
  if (words.length < 2) return [];
  const scope = accountWhere(access);
  const select = { id: true, number: true, patientId: true, customerName: true, createdAt: true } satisfies Prisma.PatientAccountSelect;
  if (/^[A-Z]{3}-/i.test(words)) {
    const number = { equals: words, mode: "insensitive" as const };
    const account = await getDb().patientAccount.findFirst({
      where: { AND: [scope, { OR: [{ number }, { bills: { some: { OR: [{ number }, { creditNotes: { some: { number } } }] } } }, { payments: { some: { number } } }] }] }, select,
    });
    if (account) return [{ href: `/billing/accounts/${account.id}`, label: words.toUpperCase(), note: nameOf(await labelsFor(actor, [account]), account) }];
  }
  const patients = await searchPatients(actor, words);
  const accounts = await getDb().patientAccount.findMany({
    where: { AND: [scope, { OR: [{ patientId: { in: patients.map((p) => p.id) } }, { customerName: { contains: words, mode: "insensitive" } }] }] }, select, orderBy: { createdAt: "desc" }, take: 20,
  });
  const labels = await labelsFor(actor, accounts);
  const hits = accounts.map((a) => ({ href: `/billing/accounts/${a.id}`, label: nameOf(labels, a), note: `${a.number} · ${a.createdAt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}` }));
  if (!permits(actor, "visit", "create")) return hits;
  return [...patients.slice(0, 5).map((p) => ({ href: `/billing/counter?patient=${p.id}`, label: `New visit: ${[p.givenName, p.familyName].filter(Boolean).join(" ")} · ${p.uhid}`, note: "Open the counter" })), ...hits];
}

export async function listBills(actor: Actor, branch: { id: string; timezone: string }, date: string) {
  const access = await authorize(actor, "billing", "read");
  const from = startOfDay(branch.timezone, date);
  const rows = await getDb().bill.findMany({
    where: { branchId: branch.id, createdAt: { gte: from, lt: new Date(from.getTime() + 86_400_000) }, account: accountWhere(access) },
    include: { account: { select: { id: true, number: true, patientId: true, customerName: true } }, creditNotes: { select: { amount: true } } }, orderBy: { createdAt: "desc" }, take: 200,
  });
  const labels = await labelsFor(actor, rows.map((r) => r.account));
  return rows.map((r) => ({ ...r, name: nameOf(labels, r.account), credited: sum(r.creditNotes.map((n) => n.amount)) }));
}

// ───── Cash ─────

/** Billing Executives, the Billing Head and administrators see every counter; others their own. */
const seesAllCash = (actor: Actor, branch: { id: string; hospitalId: string }) => {
  const at = { branchId: branch.id, hospitalId: branch.hospitalId };
  return permits(actor, "payment", "approve", at) || permits(actor, "billing", "update", at)
    || actor.grants.some((g) => g.resource === "payment" && g.action === "read" && ((g.scope === "HOSPITAL" && g.hospitalId === branch.hospitalId) || g.scope === "INSTALLATION"));
};

export async function listCounters(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "payment", "read", branchId);
  const all = seesAllCash(actor, branch);
  const rows = await getDb().cashierSession.findMany({
    where: { branchId, ...(all ? {} : { cashierId: actor.userId }) }, include: { cashier: person }, orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }], take: 30,
  });
  const result = [];
  // Only open counters are added up, and there are few.
  for (const r of rows) result.push({ ...r, expected: r.expectedCash ?? await cashInHand(getDb(), r.id), mine: r.cashierId === actor.userId, mayClose: !r.closedAt && (r.cashierId === actor.userId || permits(actor, "payment", "approve", { branchId, hospitalId: branch.hospitalId })) });
  return { all, rows: result };
}

export async function listCashEntries(actor: Actor, branch: { id: string; timezone: string }) {
  const place = await requireAtBranch(actor, "payment", "read", branch.id);
  return getDb().cashEntry.findMany({
    where: { createdAt: { gte: startOfDay(branch.timezone) }, session: { branchId: branch.id, ...(seesAllCash(actor, place) ? {} : { cashierId: actor.userId }) } },
    include: { session: { select: { counter: true, cashier: person } } }, orderBy: { createdAt: "desc" }, take: 50,
  });
}

/** Collections of a period: by mode, kind and cashier, and other money. A cashier gets only their own. */
export async function scroll(actor: Actor, input: { branchId: string; from: Date; to: Date; cashierId?: string }) {
  const branch = await requireAtBranch(actor, "payment", "read", input.branchId);
  const cashierId = seesAllCash(actor, branch) ? input.cashierId : actor.userId;
  const createdAt = { gte: input.from, lt: input.to };
  const mine = cashierId ? { createdById: cashierId } : {};
  const [payments, entries] = await Promise.all([
    getDb().payment.groupBy({ by: ["mode", "kind", "createdById"], where: { branchId: branch.id, createdAt, ...mine }, _sum: { amount: true }, _count: true }),
    getDb().cashEntry.groupBy({ by: ["isIncome", "category"], where: { createdAt, ...mine, session: { branchId: branch.id } }, _sum: { amount: true } }),
  ]);
  const people = new Map((await getDb().user.findMany({ where: { id: { in: payments.flatMap((p) => p.createdById ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const signed = (p: (typeof payments)[number]) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0));
  const group = (key: (p: (typeof payments)[number]) => string) => [...Map.groupBy(payments, key)].map(([name, rows]) => ({
    name, received: sum(rows.filter((r) => r.kind !== "REFUND").map(signed)), refunded: sum(rows.filter((r) => r.kind === "REFUND").map(signed)).negated(), net: sum(rows.map(signed)), count: rows.reduce((t, r) => t + r._count, 0),
  }));
  const other = entries.map((e) => ({ category: e.category, isIncome: e.isIncome, amount: D(e._sum.amount ?? 0) }));
  const otherIn = sum(other.filter((e) => e.isIncome).map((e) => e.amount));
  const otherOut = sum(other.filter((e) => !e.isIncome).map((e) => e.amount));
  const collected = sum(payments.map(signed));
  return {
    byMode: group((p) => p.mode), byKind: group((p) => p.kind), byCashier: group((p) => people.get(p.createdById ?? "") ?? "—"),
    other, otherIn, otherOut, collected, net: collected.plus(otherIn).minus(otherOut),
  };
}
export type Scroll = Awaited<ReturnType<typeof scroll>>;

// ───── Prints ─────

const headed = <T extends { heading: BillHeading }>(lines: T[]) => [...Map.groupBy(lines, (l) => l.heading)];

async function payees(actor: Actor, account: { patientId: string | null; customerName: string | null; visitId: string | null; id: string }) {
  const [labels, patient, visit, payer] = await Promise.all([
    labelsFor(actor, [account]),
    account.patientId ? getDb().patient.findUnique({ where: { id: account.patientId }, select: { sex: true, dateOfBirth: true, mobile: true } }) : null,
    account.visitId ? getDb().visit.findUnique({ where: { id: account.visitId }, select: { visitNumber: true, type: true, startedAt: true, department: person, provider: { select: { name: true, doctorProfile: { select: { qualification: true, registrationNumber: true } } } } } }) : null,
    payerAt(account.id),
  ]);
  return { name: nameOf(labels, account), patient: labels.has(account.patientId ?? "") ? patient : null, visit, payer: payer?.payer.name ?? null };
}

export async function printedBill(actor: Actor, id: string) {
  const access = await authorize(actor, "billing", "read");
  const bill = uuid(id) ? await getDb().bill.findFirst({ where: { id, account: accountWhere(access) }, include: { account: true, creditNotes: true, branch: { select: { timezone: true } }, paymentAllocations: { include: { payment: true }, orderBy: { createdAt: "asc" } } } }) : null;
  if (!bill) return null;
  const lines = (await getDb().billLine.findMany({ where: { billId: id }, select: { charge: { select: { ...lineSelect, reversesId: true } } } })).map((l) => l.charge).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const taxes = [...Map.groupBy(lines.filter((l) => !l.taxAmount.isZero()), (l) => l.taxPercent.toString())].map(([percent, rows]) => ({
    percent, taxable: sum(rows.map((l) => l.total.minus(l.taxAmount))), tax: sum(rows.map((l) => l.taxAmount)),
  }));
  const madeBy = bill.createdById ? await getDb().user.findUnique({ where: { id: bill.createdById }, select: { name: true } }) : null;
  return { ...bill, lines, taxes, groups: headed(lines).map(([heading, rows]) => ({ heading, count: rows.length, total: sum(rows.map((r) => r.total)) })), about: await payees(actor, bill.account), by: madeBy?.name ?? "—", balance: await balanceOf(bill.accountId) };
}

export async function printedPayment(actor: Actor, id: string) {
  const access = await authorize(actor, "billing", "read");
  const payment = uuid(id) ? await getDb().payment.findFirst({ where: { id, account: accountWhere(access) }, include: { account: true, payer: person, branch: { select: { timezone: true } }, paymentAllocations: { include: { bill: { select: { number: true } } } } } }) : null;
  if (!payment) return null;
  const madeBy = payment.createdById ? await getDb().user.findUnique({ where: { id: payment.createdById }, select: { name: true } }) : null;
  return { ...payment, about: await payees(actor, payment.account), by: madeBy?.name ?? "—" };
}

export async function printedCredit(actor: Actor, id: string) {
  const access = await authorize(actor, "billing", "read");
  const note = uuid(id) ? await getDb().creditNote.findFirst({
    where: { id, bill: { account: accountWhere(access) } },
    include: { bill: { include: { account: true, branch: { select: { timezone: true } } } }, creditNoteLines: { select: { charge: { select: lineSelect } } }, approval: { select: { number: true, decidedBy: person } } },
  }) : null;
  return note && { ...note, about: await payees(actor, note.bill.account) };
}

export async function printedEstimate(actor: Actor, id: string) {
  await authorize(actor, "billing", "read");
  const estimate = uuid(id) ? await getDb().estimate.findUnique({ where: { id }, include: { package: { include: { packageItems: { where: { isActive: true }, include: { service: person, item: person } } } }, branch: { select: { timezone: true } } } }) : null;
  if (!estimate) return null;
  await requireAtBranch(actor, "billing", "read", estimate.branchId);
  const label = (await patientLabels(actor, [estimate.patientId])).get(estimate.patientId);
  return { ...estimate, name: label ? `${label.name} · ${label.uhid}` : "Patient not open to your role" };
}

/** The slip an out-patient carries to the doctor's room. */
export async function opCard(actor: Actor, visitId: string) {
  const access = await authorize(actor, "billing", "read");
  const place = uuid(visitId) ? await getDb().queueEntry.findFirst({
    where: { visitId, status: { not: "CANCELLED" }, visit: { patientAccount: accountWhere(access) } }, orderBy: { createdAt: "desc" },
    select: {
      encounterId: true, tokenNumber: true, tokenPrefix: true, createdAt: true, patientId: true, branchId: true, department: { select: { name: true, branch: { select: { timezone: true } } } }, provider: { select: { name: true, doctorProfile: { select: { qualification: true, registrationNumber: true } } } },
      encounter: { select: { encounterNumber: true, consultationKind: true } }, visit: { select: { visitNumber: true, patient: { select: { sex: true, dateOfBirth: true, mobile: true } } } },
    },
  }) : null;
  if (!place?.encounterId) return null;
  const label = (await patientLabels(actor, [place.patientId])).get(place.patientId);
  return { ...place, encounterId: place.encounterId, patient: label ? place.visit.patient : null, name: label ? `${label.name} · ${label.uhid}` : "Patient not open to your role" };
}

/** A patient's accounts, newest first, each with what the patient owes or has paid in advance, and who pays now. */
export async function accountsOfPatient(actor: Actor, patientId: string, take = 50) {
  const access = await authorize(actor, "billing", "read");
  if (!uuid(patientId)) return [];
  const now = new Date();
  const accounts = await getDb().patientAccount.findMany({
    where: { AND: [accountWhere(access), { OR: [{ patientId }, { patient: { mergedIntoId: patientId } }] }] },
    select: {
      id: true, number: true, status: true, createdAt: true, branch: { select: { name: true, timezone: true } }, visit: { select: { id: true, type: true, visitNumber: true } },
      accountPayers: { where: { effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] }, select: { payer: { select: { name: true, type: true } } }, orderBy: { effectiveFrom: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "desc" }, take,
  });
  const accountId = { in: accounts.map((a) => a.id) };
  const [charged, paid] = accounts.length ? await Promise.all([
    getDb().charge.groupBy({ by: ["accountId"], where: { accountId }, _sum: { total: true, patientAmount: true } }),
    getDb().payment.groupBy({ by: ["accountId", "kind"], where: { accountId, payerId: null }, _sum: { amount: true } }),
  ]) : [[], []];
  return accounts.map(({ accountPayers, ...a }) => {
    const own = charged.find((c) => c.accountId === a.id)?._sum;
    const payer = accountPayers[0]?.payer;
    return {
      ...a, payer: payer && payer.type !== "SELF" ? payer.name : null, charged: D(own?.total ?? 0),
      owes: D(own?.patientAmount ?? 0).minus(sum(paid.filter((p) => p.accountId === a.id).map((p) => (p.kind === "REFUND" ? D(p._sum.amount ?? 0).negated() : D(p._sum.amount ?? 0))))),
    };
  });
}

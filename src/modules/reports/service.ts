/** Runs reports. Every call checks who asks, where, and which rows and columns they may have. */
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, auditDenied, type Actor } from "@/modules/access/service";
import { addDays, isDate, localParts, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { PAYMENT_MODES } from "@/modules/billing/service";
import { myBranches } from "@/modules/organization/service";
import { getDb } from "@/server/db/client";

import { REPORTS, reportOf } from "./catalogue";
import { columnsOf, S, type Column, type Query, type Report, type Row } from "./define";
import { mayAtBranch, reachOf } from "./reach";

export const PAGE_ROWS = 100;
export const PRINT_ROWS = 2_000;
export const EXPORT_ROWS = 50_000;
const LONGEST_DAYS = 1_100;
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

/** What an address may hold: dates, IDs of places, staff and payers, and fixed words. Never anything about a patient. */
export const PARAMS = ["branch", "from", "to", "department", "doctor", "payer", "staff", "mode", "by"] as const;
export type Params = Partial<Record<(typeof PARAMS)[number], string>>;
type Asked = Record<string, string | string[] | undefined>;
export const paramsOf = (asked: Asked): Params => Object.fromEntries(PARAMS.flatMap((p) => (typeof asked[p] === "string" && asked[p] ? [[p, asked[p]]] : [])));

type Branch = Awaited<ReturnType<typeof myBranches>>[number];
const place = (branch: Branch) => ({ id: branch.id, hospitalId: branch.hospital.id });

/** The reports a person may open in at least one of their branches. */
export async function myReports(actor: Actor): Promise<Report[]> {
  const branches = await myBranches(actor);
  return REPORTS.filter((r) => branches.some((b) => reachOf(actor.grants, r.who, place(b))));
}

/** The report and the branches it may be opened for. Refusals are recorded. */
export async function openReport(actor: Actor, key: string): Promise<{ report: Report; branches: Branch[] }> {
  const report = reportOf(key);
  if (!report) throw new Invalid("There is no such report.");
  const branches = (await myBranches(actor)).filter((b) => reachOf(actor.grants, report.who, place(b)));
  if (!branches.length) {
    await auditDenied(actor, ...report.who[0].needs[0]);
    throw new AccessDenied();
  }
  return { report, branches };
}

/** Choices for the form: places, staff and payers of one branch. */
export async function filterChoices(actor: Actor, key: string, branchId: string) {
  const { report, branches } = await openReport(actor, key);
  const branch = branches.find((b) => b.id === branchId);
  if (!branch) throw new AccessDenied();
  const reach = reachOf(actor.grants, report.who, place(branch))!;
  const has = (f: Report["filters"][number]) => report.filters.includes(f);
  const name = { id: true, name: true };
  const [departments, doctors, payers, staff] = await Promise.all([
    has("department") || has("asking") ? getDb().department.findMany({ where: { branchId, ...(reach.departments && !has("asking") ? { id: { in: reach.departments } } : {}) }, select: name, orderBy: { name: "asc" } }) : [],
    has("doctor") ? getDb().user.findMany({ where: { userRoles: { some: { role: { code: "DOCTOR" }, OR: [{ branchId }, { department: { branchId } }] } } }, select: name, orderBy: { name: "asc" } }) : [],
    has("payer") ? getDb().payer.findMany({ where: { hospitalId: branch.hospital.id }, select: name, orderBy: { name: "asc" } }) : [],
    has("staff") && !reach.own ? getDb().user.findMany({ where: { cashierSessions: { some: { branchId } } }, select: name, orderBy: { name: "asc" } }) : [],
  ]);
  return { departments, doctors, payers, staff, own: reach.own };
}

/** Checks everything asked for and turns it into what a query needs. */
async function plan(actor: Actor, key: string, asked: Params) {
  const { report, branches } = await openReport(actor, key);
  const branch = branches.find((b) => b.id === asked.branch);
  if (!branch) {
    await auditDenied(actor, ...report.who[0].needs[0]);
    throw new AccessDenied();
  }
  const reach = reachOf(actor.grants, report.who, place(branch))!;
  const today = localParts(new Date(), branch.timezone).date;
  const dated = report.filters.includes("dates");
  const fromDay = dated ? asked.from ?? today : today, toDay = dated ? asked.to ?? today : today;
  if (!isDate(fromDay) || !isDate(toDay)) throw new Invalid("Enter both dates.");
  if (fromDay > toDay) throw new Invalid("The first date is after the last.");
  if (addDays(fromDay, LONGEST_DAYS) < toDay) throw new Invalid("Choose three years or less.");
  const chosen = (name: "department" | "doctor" | "payer" | "staff", use: boolean) => {
    if (!use || !asked[name]) return null;
    if (!uuid(asked[name])) throw new Invalid("Choose from the list.");
    return asked[name];
  };
  const has = (f: Report["filters"][number]) => report.filters.includes(f);
  const mode = has("mode") && asked.mode ? asked.mode : null;
  if (mode && !(PAYMENT_MODES as string[]).includes(mode)) throw new Invalid("Choose how it was paid from the list.");
  const by = asked.by ?? Object.keys(report.by ?? { "": "" })[0];
  if (report.by ? !Object.hasOwn(report.by, by) : by) throw new Invalid("Choose how to group it from the list.");
  const query: Query = {
    branchId: branch.id, hospitalId: branch.hospital.id, tz: branch.timezone, fromDay, toDay, today,
    from: zonedTime(fromDay, 0, branch.timezone).toISOString(), to: zonedTime(addDays(toDay, 1), 0, branch.timezone).toISOString(),
    departments: reach.departments, own: reach.own ? actor.userId : null,
    departmentId: chosen("department", has("department") || has("asking")), doctorId: chosen("doctor", has("doctor")), payerId: chosen("payer", has("payer")), staffId: chosen("staff", has("staff")), mode, by,
  };
  const columns = columnsOf(report, by).filter((c) => !c.needs || mayAtBranch(actor.grants, c.needs, place(branch)));
  return { report, branch, query, columns };
}

/** One statement gives the totals and the rows, so that they always agree. */
async function run(report: Report, query: Query, columns: Column[], limit: number, offset = 0) {
  const totals = columns.filter((c) => c.total);
  const order = (typeof report.order === "function" ? report.order(query.by) : report.order) ?? "1, 2, 3";
  // Only names and order written in the catalogue are ever put in as they are.
  const summed = Prisma.raw(totals.map((c) => `, sum("${c.key}") AS "_${c.key}"`).join(""));
  const rows = await getDb().$queryRaw<Row[]>(S`WITH q AS MATERIALIZED (${await report.sql(query)}), t AS (SELECT count(*) AS "_count"${summed} FROM q)
    SELECT t.*, true AS "_total", r.* FROM t LEFT JOIN (SELECT row_number() OVER () AS "_row", o.* FROM (SELECT * FROM q ORDER BY ${Prisma.raw(order)} LIMIT ${limit} OFFSET ${offset}) o) r ON true ORDER BY r."_row"`);
  return {
    count: Number(rows[0]._count), rows: rows.filter((r) => r._row !== null),
    totals: totals.map((c) => ({ ...c, value: rows[0][`_${c.key}`] ?? 0 })),
  };
}

const recorded = (actor: Actor, action: string, report: Report, branch: Branch, columns: Column[], rows: number) => recordAudit({
  action, outcome: "SUCCESS", entityType: "report", entityId: report.key, branchId: branch.id, actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId,
  metadata: { rows, names: columns.some((c) => c.key === "patient") },
});

export async function viewReport(actor: Actor, key: string, asked: Params, input: { page?: number; print?: boolean } = {}) {
  const { report, branch, query, columns } = await plan(actor, key, asked);
  const page = Math.max(1, Math.min(100_000, Math.trunc(input.page ?? 1) || 1));
  const result = await run(report, query, columns, input.print ? PRINT_ROWS : PAGE_ROWS, input.print ? 0 : (page - 1) * PAGE_ROWS);
  await recorded(actor, input.print ? "report.printed" : "report.viewed", report, branch, columns, result.count);
  const open = new Set((await myReports(actor)).map((r) => r.key));
  const may = { account: mayAtBranch(actor.grants, ["billing", "read"], place(branch)), visit: mayAtBranch(actor.grants, ["visit", "read"], place(branch)) };
  return { report, branch, query, columns, page, ...result, linkOf: linker(query, open, may) };
}

/** Where a figure leads, or null when there is nothing to open or the person may not. */
const linker = (q: Query, open: Set<string>, may: { account: boolean; visit: boolean }) => (column: Column, row: Row): string | null => {
  const link = column.link;
  if (!link) return null;
  if (link.to === "account") return may.account && row.accountId ? `/billing/accounts/${row.accountId}` : null;
  if (link.to === "visit") return may.visit && row.visitId ? `/opd/visits/${row.visitId}` : null;
  const key = link.key(row);
  const target = key && open.has(key) ? reportOf(key) : null;
  if (!target) return null;
  const extra = link.with?.(row) ?? {};
  if (Object.values(extra).some((v) => v === null)) return null;
  const { month, ...rest } = extra;
  const period = { from: q.fromDay, to: q.toDay };
  if (month) {
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    period.from = `${month}-01` > q.fromDay ? `${month}-01` : q.fromDay;
    period.to = last < q.toDay ? last : q.toDay;
  }
  const same: Record<string, string | null> = { ...period, department: q.departmentId, doctor: q.doctorId, payer: q.payerId, staff: q.staffId, mode: q.mode, ...rest };
  const params = new URLSearchParams({ show: "1", branch: q.branchId });
  for (const [name, value] of Object.entries(same)) if (value) params.set(name, value);
  return `/reports/${target.key}?${params}`;
};

/** All rows for a file. More than the limit is refused, never cut short without saying so. */
export async function exportReport(actor: Actor, key: string, asked: Params) {
  const { report, branch, query, columns } = await plan(actor, key, asked);
  const result = await run(report, query, columns, EXPORT_ROWS + 1);
  if (result.count > EXPORT_ROWS) throw new Invalid(`This report has ${result.count.toLocaleString("en-IN")} rows. A file holds up to ${EXPORT_ROWS.toLocaleString("en-IN")}: choose fewer days, or a grouped view.`);
  await recorded(actor, "report.exported", report, branch, columns, result.count);
  return { report, branch, query, columns, ...result };
}

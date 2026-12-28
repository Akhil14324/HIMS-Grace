/** What a report is, and the pieces of SQL the reports share. */
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import type { Action, Resource } from "@/modules/access/catalogue";

export type Sql = Prisma.Sql;
export const S = Prisma.sql;
export const NONE = Prisma.empty;

/**
 * Where the permission must be held, and what it then opens:
 * hospital: at the hospital, the whole branch. branch: at the branch or above, the whole branch.
 * department: as branch, or in a department, whose rows only. counter: in any part of the branch,
 * the whole branch. own: anywhere in the branch, only what the person recorded.
 */
export type Level = "hospital" | "branch" | "department" | "counter" | "own";

export interface Who {
  needs: [Resource, Action][];
  at: Level;
}

const HEAD: Who[] = [{ needs: [["payment", "approve"]], at: "branch" }, { needs: [["payment", "read"]], at: "hospital" }];
/** One of these must hold. Whoever reads staff accounts as well as visits runs a hospital or a department. */
export const WHO = {
  money: HEAD,
  // The same people as on the cash screen: whoever corrects bills sees every counter.
  counter: [...HEAD, { needs: [["payment", "read"], ["billing", "update"]], at: "branch" }, { needs: [["payment", "read"]], at: "own" }],
  manage: [{ needs: [["visit", "read"], ["user", "read"]], at: "department" }],
  hospital: [{ needs: [["admission", "read"], ["user", "read"]], at: "hospital" }],
  beds: [{ needs: [["admission", "read"]], at: "branch" }],
  tests: [{ needs: [["visit", "read"], ["user", "read"]], at: "department" }, { needs: [["result", "approve"]], at: "department" }],
  sales: [...HEAD, { needs: [["dispensing", "update"]], at: "counter" }],
  stock: [{ needs: [["stock", "read"]], at: "counter" }],
  blood: [{ needs: [["blood", "update"]], at: "counter" }, { needs: [["quality", "update"]], at: "branch" }],
  quality: [{ needs: [["quality", "update"]], at: "branch" }],
  staff: [{ needs: [["staff", "read"]], at: "department" }],
  finance: [{ needs: [["finance", "read"]], at: "branch" }],
  feedback: [{ needs: [["feedback", "update"]], at: "department" }],
} satisfies Record<string, Who[]>;

/** Everything a query may depend on. All of it is checked before it gets here. */
export interface Query {
  branchId: string;
  hospitalId: string;
  tz: string;
  /** First and last day, as the branch's calendar shows them. */
  fromDay: string;
  toDay: string;
  today: string;
  /** The same as moments: from the first, up to but not including the second. */
  from: string;
  to: string;
  /** Null: the whole branch. */
  departments: string[] | null;
  own: string | null;
  departmentId: string | null;
  doctorId: string | null;
  payerId: string | null;
  staffId: string | null;
  mode: string | null;
  by: string;
}

export type Row = Record<string, unknown>;
export type Filter = "dates" | "department" | "asking" | "doctor" | "payer" | "mode" | "staff";

export interface Column {
  key: string;
  label: string;
  /** time is a moment, shown as date and time. */
  type: "text" | "number" | "money" | "date" | "time";
  /** Added up on top. */
  total?: boolean;
  /** Left out, on screen and in files, for people without this permission in the whole branch. */
  needs?: [Resource, Action];
  /** What is behind the figure: another report with these filters, an account or a visit. */
  link?: { to: "account" } | { to: "visit" } | { to: "report"; key: (row: Row) => string | null; with?: (row: Row) => Record<string, string | null> };
}

export interface Report {
  key: string;
  title: string;
  group: string;
  about: string;
  who: Who[];
  filters: Filter[];
  /** Ways to view it; the first is the usual one. */
  by?: Record<string, string>;
  columns: Column[] | ((by: string) => Column[]);
  /** One SELECT. Its first three columns tell rows apart. */
  sql: (q: Query) => Sql | Promise<Sql>;
  /** ORDER BY list, fixed text only. Usually the first three columns. */
  order?: string | ((by: string) => string);
}

export const columnsOf = (report: Report, by: string) => (typeof report.columns === "function" ? report.columns(by) : report.columns);
export const count = (key: string, label: string): Column => ({ key, label, type: "number", total: true });
export const number = (key: string, label: string): Column => ({ key, label, type: "number" });
export const money = (key: string, label: string): Column => ({ key, label, type: "money", total: true });
export const text = (key: string, label: string): Column => ({ key, label, type: "text" });
export const date = (key: string, label: string): Column => ({ key, label, type: "date" });
export const time = (key: string, label: string): Column => ({ key, label, type: "time" });
/** Patients' names, for those who may read the branch's patients. */
export const PERSON: Column[] = [
  { key: "patient", label: "Patient", type: "text", needs: ["patient", "read"] },
  { key: "uhid", label: "Patient ID", type: "text", needs: ["patient", "read"] },
];
export const ACCOUNT: Column = { key: "account", label: "Account", type: "text", link: { to: "account" } };
export const VISIT: Column = { key: "visit", label: "Visit", type: "text", link: { to: "visit" } };

/** Turns a grouped figure into the list behind it, for the same filters. */
export const drill = (key: string, withRow?: (row: Row) => Record<string, string | null>): Column["link"] =>
  ({ to: "report", key: () => key, with: withRow });

// ───── SQL ─────

export const inPeriod = (q: Query, column: Sql) => S`(${column} >= ${q.from}::timestamptz AND ${column} < ${q.to}::timestamptz)`;
export const dayOf = (q: Query, column: Sql) => S`(${column} AT TIME ZONE ${q.tz})::date`;
export const monthOf = (q: Query, column: Sql) => S`to_char(${column} AT TIME ZONE ${q.tz}, 'YYYY-MM')`;
export const minutes = (from: Sql, to: Sql) => S`(extract(epoch FROM (${to} - ${from})) / 60)`;
export const is = (column: Sql, id: string | null) => (id ? S`AND ${column} = ${id}::uuid` : NONE);
/** The departments the person may see. */
export const within = (q: Query, column: Sql) => (q.departments ? S`AND ${column} = ANY(${q.departments}::uuid[])` : NONE);
/** The same for an order, which is seen by the department doing it. */
export const requestWithin = (q: Query, request: Sql) => (q.departments
  ? S`AND EXISTS (SELECT 1 FROM work_item w WHERE w."requestId" = ${request} AND w."destinationDepartmentId" = ANY(${q.departments}::uuid[]))` : NONE);

/** Joins the patient of `id` as p; a merged record shows the one it was merged into. */
export const joinPatient = (id: Sql) => S`LEFT JOIN patient p0 ON p0."id" = ${id} LEFT JOIN patient p ON p."id" = coalesce(p0."mergedIntoId", p0."id")`;
export const PATIENT = S`concat_ws(' ', p."givenName", p."familyName") AS "patient", p."uhid"`;
/** For an account `a`, which may belong to a customer who is not a patient. */
export const CUSTOMER = S`coalesce(nullif(concat_ws(' ', p."givenName", p."familyName"), ''), a."customerName") AS "patient", p."uhid"`;

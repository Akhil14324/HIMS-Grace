/** Cash, income and tax. Everything is added up from charges, payments, bills and credit notes. */
import "server-only";

import {
  ACCOUNT, count, CUSTOMER, date, dayOf, drill, inPeriod, is, joinPatient, money, monthOf, NONE, number, PERSON, S, text, time, WHO, type Column, type Query, type Report, type Row, type Sql,
} from "../define";

const day = (row: Row) => (row.label instanceof Date ? row.label.toISOString().slice(0, 10) : null);
const sameDay = (row: Row) => ({ from: day(row), to: day(row) });
const id = (name: string) => (row: Row) => ({ [name]: (row.id as string | null) ?? null });

// ───── Cash ─────

const mode = (q: Query) => (q.mode ? S`AND y."mode" = ${q.mode}::"PaymentMode"` : NONE);
const paidBy = (q: Query) => S`${q.own ? S`AND y."createdById" = ${q.own}::uuid` : NONE} ${is(S`y."createdById"`, q.staffId)}`;
const signed = S`CASE WHEN y."kind" = 'REFUND' THEN -y."amount" ELSE y."amount" END`;
const PAYMENTS = (q: Query) => S`y."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`y."createdAt"`)} ${mode(q)} ${paidBy(q)}`;

const collections: Report = {
  key: "collections", title: "Collections", group: "Cash", who: WHO.counter, filters: ["dates", "mode", "staff"],
  about: "Money received less money paid back. Cashiers see their own.",
  by: { day: "Day", month: "Month", cashier: "Cashier", mode: "Way of paying", kind: "Kind" },
  columns: (by) => [
    { key: "label", label: { day: "Day", month: "Month", cashier: "Cashier", mode: "Way of paying", kind: "Kind" }[by]!, type: by === "day" ? "date" : "text" },
    count("payments", "Payments"), money("advances", "Advances"), money("settlements", "Bill payments"), { ...money("refunds", "Refunds"), link: drill("refunds", behind(by)) },
    { ...money("net", "Net"), link: drill("receipts", behind(by)) },
  ],
  sql: (q) => {
    const label = { day: dayOf(q, S`y."createdAt"`), month: monthOf(q, S`y."createdAt"`), cashier: S`coalesce(u."name", '—')`, mode: S`y."mode"::text`, kind: S`y."kind"::text` }[q.by]!;
    return S`SELECT ${label} AS "label", ${q.by === "cashier" ? S`y."createdById"` : q.by === "mode" ? S`y."mode"::text` : S`NULL::text`} AS "id", count(*) AS "payments",
        coalesce(sum(y."amount") FILTER (WHERE y."kind" = 'ADVANCE'), 0) AS "advances", coalesce(sum(y."amount") FILTER (WHERE y."kind" = 'SETTLEMENT'), 0) AS "settlements",
        coalesce(sum(y."amount") FILTER (WHERE y."kind" = 'REFUND'), 0) AS "refunds", sum(${signed}) AS "net"
      FROM payment y LEFT JOIN "user" u ON u."id" = y."createdById" WHERE ${PAYMENTS(q)} GROUP BY 1, 2`;
  },
};
function behind(by: string) {
  if (by === "day") return sameDay;
  if (by === "month") return (row: Row) => ({ month: row.label as string });
  if (by === "cashier") return id("staff");
  if (by === "mode") return id("mode");
  return (row: Row) => ({ by: row.label as string });
}

const receipts: Report = {
  key: "receipts", title: "Payments, one by one", group: "Cash", who: WHO.counter, filters: ["dates", "mode", "staff"],
  about: "Each receipt and refund, newest first.",
  by: { all: "All", ADVANCE: "Advances", SETTLEMENT: "Bill payments", REFUND: "Refunds" },
  columns: [time("at", "Time"), text("number", "Receipt"), ACCOUNT, ...PERSON, text("kind", "Kind"), text("mode", "Way of paying"), text("payer", "Paid by payer"), text("cashier", "Cashier"), money("amount", "Amount")],
  sql: (q) => S`SELECT y."createdAt" AS "at", y."number", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, y."kind"::text, y."mode"::text, r."name" AS "payer", u."name" AS "cashier", ${signed} AS "amount"
    FROM payment y JOIN patient_account a ON a."id" = y."accountId" ${joinPatient(S`a."patientId"`)} LEFT JOIN payer r ON r."id" = y."payerId" LEFT JOIN "user" u ON u."id" = y."createdById"
    WHERE ${PAYMENTS(q)} ${q.by === "all" ? NONE : S`AND y."kind" = ${q.by}::"PaymentKind"`}`,
  order: "1 DESC, 2 DESC",
};

const refunds: Report = {
  key: "refunds", title: "Refunds", group: "Cash", who: WHO.counter, filters: ["dates", "mode", "staff"], about: "Money paid back, and who approved it.",
  columns: [time("at", "Time"), text("number", "Number"), ACCOUNT, ...PERSON, text("mode", "Way of paying"), text("cashier", "Paid out by"), text("approver", "Approved by"), text("reason", "Reason"), money("amount", "Amount")],
  sql: (q) => S`SELECT y."createdAt" AS "at", y."number", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, y."mode"::text, u."name" AS "cashier", d."name" AS "approver", t."reason", y."amount"
    FROM payment y JOIN patient_account a ON a."id" = y."accountId" ${joinPatient(S`a."patientId"`)} LEFT JOIN approval_request t ON t."id" = y."approvalId"
      LEFT JOIN "user" u ON u."id" = y."createdById" LEFT JOIN "user" d ON d."id" = t."decidedById"
    WHERE y."kind" = 'REFUND' AND ${PAYMENTS(q)}`,
  order: "1 DESC, 2 DESC",
};

const otherMoney: Report = {
  key: "other-money", title: "Other money in and out", group: "Cash", who: WHO.counter, filters: ["dates", "staff"], about: "Cash at the counters that is no patient's bill.",
  by: { entry: "Each entry", category: "Category" },
  columns: (by) => [
    ...(by === "entry" ? [time("at", "Time"), text("category", "Category"), text("person", "Person"), text("reason", "Reason"), text("cashier", "Cashier")] : [text("category", "Category"), count("entries", "Entries")]),
    money("moneyIn", "In"), money("moneyOut", "Out"),
  ],
  sql: (q) => {
    const rows = S`FROM cash_entry e JOIN cashier_session s ON s."id" = e."sessionId" JOIN "user" u ON u."id" = s."cashierId"
      WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`e."createdAt"`)} ${is(S`s."cashierId"`, q.own)} ${is(S`s."cashierId"`, q.staffId)}`;
    return q.by === "category"
      ? S`SELECT e."category", count(*) AS "entries", coalesce(sum(e."amount") FILTER (WHERE e."isIncome"), 0) AS "moneyIn", coalesce(sum(e."amount") FILTER (WHERE NOT e."isIncome"), 0) AS "moneyOut" ${rows} GROUP BY 1`
      : S`SELECT e."createdAt" AS "at", e."id", e."category", e."personName" AS "person", e."reason", u."name" AS "cashier",
          CASE WHEN e."isIncome" THEN e."amount" ELSE 0 END AS "moneyIn", CASE WHEN e."isIncome" THEN 0 ELSE e."amount" END AS "moneyOut" ${rows}`;
  },
  order: (by) => (by === "entry" ? "1 DESC, 2" : "1"),
};

const counters: Report = {
  key: "counters", title: "Cashiers' counters and shortages", group: "Cash", who: WHO.counter, filters: ["dates", "staff"],
  about: "Counters opened in the period. A difference below zero is a shortage.",
  columns: [time("opened", "Opened"), text("counter", "Counter"), text("cashier", "Cashier"), time("closed", "Closed"), money("opening", "Opening cash"), money("received", "Cash received"), money("refunded", "Cash refunded"),
    money("otherIn", "Other in"), money("otherOut", "Other out"), money("expected", "Should be"), money("counted", "Counted"), money("difference", "Difference"), text("note", "Note")],
  sql: (q) => S`SELECT s."createdAt" AS "opened", s."id", s."counter", u."name" AS "cashier", s."closedAt" AS "closed", s."openingCash" AS "opening", y."received", y."refunded", e."otherIn", e."otherOut",
      s."openingCash" + y."received" - y."refunded" + e."otherIn" - e."otherOut" AS "expected", s."countedCash" AS "counted", s."countedCash" - s."expectedCash" AS "difference", s."note"
    FROM cashier_session s JOIN "user" u ON u."id" = s."cashierId"
      CROSS JOIN LATERAL (SELECT coalesce(sum("amount") FILTER (WHERE "kind" <> 'REFUND'), 0) AS "received", coalesce(sum("amount") FILTER (WHERE "kind" = 'REFUND'), 0) AS "refunded"
        FROM payment WHERE "sessionId" = s."id" AND "mode" = 'CASH') y
      CROSS JOIN LATERAL (SELECT coalesce(sum("amount") FILTER (WHERE "isIncome"), 0) AS "otherIn", coalesce(sum("amount") FILTER (WHERE NOT "isIncome"), 0) AS "otherOut" FROM cash_entry WHERE "sessionId" = s."id") e
    WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`s."createdAt"`)} ${is(S`s."cashierId"`, q.own)} ${is(S`s."cashierId"`, q.staffId)}`,
  order: "1 DESC, 2",
};

const concessions: Report = {
  key: "concessions", title: "Concessions", group: "Cash", who: WHO.money, filters: ["dates"], about: "Approved reductions, who asked and who approved. Discounts agreed with a payer are in Income.",
  columns: [time("at", "Time"), ACCOUNT, ...PERSON, number("percent", "Percent"), text("asker", "Asked by"), text("approver", "Approved by"), text("reason", "Reason"), money("amount", "Amount")],
  sql: (q) => S`SELECT c."occurredAt" AS "at", c."id", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, t."percent", u."name" AS "asker", d."name" AS "approver", coalesce(t."reason", c."reason") AS "reason", -c."total" AS "amount"
    FROM charge c JOIN patient_account a ON a."id" = c."accountId" ${joinPatient(S`a."patientId"`)} LEFT JOIN approval_request t ON c."sourceType" = 'approval_request' AND t."id" = c."sourceId"
      LEFT JOIN "user" u ON u."id" = t."requestedById" LEFT JOIN "user" d ON d."id" = t."decidedById"
    WHERE c."kind" = 'CONCESSION' AND a."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`c."occurredAt"`)}`,
  order: "1 DESC, 2",
};

const creditNotes: Report = {
  key: "credit-notes", title: "Cancelled bills and credit notes", group: "Cash", who: WHO.money, filters: ["dates"], about: "What was taken off bills already issued.",
  columns: [time("at", "Time"), text("number", "Credit note"), text("bill", "Bill"), ACCOUNT, ...PERSON, text("maker", "Made by"), text("approver", "Approved by"), text("reason", "Reason"), money("amount", "Amount")],
  sql: (q) => S`SELECT n."createdAt" AS "at", n."number", b."number" AS "bill", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, u."name" AS "maker", d."name" AS "approver", n."reason", n."amount"
    FROM credit_note n JOIN bill b ON b."id" = n."billId" JOIN patient_account a ON a."id" = b."accountId" ${joinPatient(S`a."patientId"`)}
      LEFT JOIN "user" u ON u."id" = n."createdById" LEFT JOIN approval_request t ON t."id" = n."approvalId" LEFT JOIN "user" d ON d."id" = t."decidedById"
    WHERE b."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`n."createdAt"`)}`,
  order: "1 DESC, 2 DESC",
};

/** Billed amounts only, as on the Dues screen. Owed since: the first bill after the account last stood at nothing or in credit. */
const dues: Report = {
  key: "dues", title: "Dues outstanding", group: "Cash", who: WHO.money, filters: [], about: "What patients owe now on bills already issued. Payers' dues are in Payer receivables.",
  by: { account: "Account", age: "Age" },
  columns: (by) => by === "age" ? [text("label", "Owed for"), count("accounts", "Accounts"), money("owed", "Owed")]
    : [date("since", "Owed since"), number("days", "Days"), ACCOUNT, ...PERSON, text("status", "Account is"), money("billed", "Billed"), money("paid", "Paid"), money("owed", "Owed")],
  sql: (q) => {
    const rows = S`WITH paid AS (SELECT y."accountId", sum(${signed}) AS "paid" FROM payment y JOIN patient_account a ON a."id" = y."accountId" WHERE a."branchId" = ${q.branchId}::uuid AND y."payerId" IS NULL GROUP BY 1),
      line AS (
        SELECT c."accountId", c."id", coalesce(b."createdAt", n."createdAt") AS "at", c."patientAmount" FROM patient_account a JOIN charge c ON c."accountId" = a."id"
          LEFT JOIN bill_line l ON l."chargeId" = c."id" LEFT JOIN bill b ON b."id" = l."billId" LEFT JOIN credit_note_line m ON m."chargeId" = c."id" LEFT JOIN credit_note n ON n."id" = m."creditNoteId"
        WHERE a."branchId" = ${q.branchId}::uuid AND (b."id" IS NOT NULL OR n."id" IS NOT NULL)),
      owing AS (SELECT l."accountId", sum(l."patientAmount") AS "billed", coalesce(max(p."paid"), 0) AS "paid" FROM line l LEFT JOIN paid p USING ("accountId") GROUP BY 1 HAVING sum(l."patientAmount") > coalesce(max(p."paid"), 0)),
      running AS (SELECT l."accountId", l."id", l."at", sum(l."patientAmount") OVER (PARTITION BY l."accountId" ORDER BY l."at", l."id") - o."paid" AS "due" FROM owing o JOIN line l USING ("accountId")),
      tail AS (SELECT "accountId", "at", count(*) FILTER (WHERE "due" <= 0) OVER (PARTITION BY "accountId" ORDER BY "at" DESC, "id" DESC) AS "settled" FROM running),
      due AS (SELECT o.*, o."billed" - o."paid" AS "owed", s."since", ${q.today}::date - s."since" AS "days" FROM owing o
        JOIN (SELECT "accountId", (min("at") AT TIME ZONE ${q.tz})::date AS "since" FROM tail WHERE "settled" = 0 GROUP BY 1) s USING ("accountId"))`;
    return q.by === "age"
      ? S`${rows} SELECT CASE WHEN "days" <= 7 THEN '1. Up to 7 days' WHEN "days" <= 30 THEN '2. 8 to 30 days' WHEN "days" <= 90 THEN '3. 31 to 90 days' ELSE '4. Over 90 days' END AS "label", count(*) AS "accounts", sum("owed") AS "owed" FROM due GROUP BY 1`
      : S`${rows} SELECT d."since", a."number" AS "account", a."id" AS "accountId", d."days", ${CUSTOMER}, a."status"::text AS "status", d."billed", d."paid", d."owed" FROM due d JOIN patient_account a ON a."id" = d."accountId" ${joinPatient(S`a."patientId"`)}`;
  },
  order: (by) => (by === "age" ? "1" : "1, 2"),
};

// ───── Income ─────

const CHARGES = (q: Query) => S`a."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`c."occurredAt"`)} ${is(S`c."departmentId"`, q.departmentId)} ${is(S`c."doctorId"`, q.doctorId)} ${is(S`c."payerId"`, q.payerId)}`;
const PRICE = S`round(c."quantity" * c."unitPrice", 2)`;

const incomeBy: Record<string, { title: string; label: (q: Query) => Sql; id: Sql; join: Sql; link?: Column["link"] }> = {
  department: { title: "Department", label: () => S`coalesce(d."name", 'No department')`, id: S`c."departmentId"`, join: S`LEFT JOIN department d ON d."id" = c."departmentId"`, link: drill("charges", id("department")) },
  doctor: { title: "Doctor", label: () => S`coalesce(u."name", 'No doctor')`, id: S`c."doctorId"`, join: S`LEFT JOIN "user" u ON u."id" = c."doctorId"`, link: drill("charges", id("doctor")) },
  service: { title: "Service or item", label: () => S`coalesce(v."name", i."name", k."name", initcap(c."kind"::text))`, id: S`coalesce(c."serviceId", c."itemId", c."packageId")`,
    join: S`LEFT JOIN service v ON v."id" = c."serviceId" LEFT JOIN item i ON i."id" = c."itemId" LEFT JOIN package k ON k."id" = c."packageId"` },
  payer: { title: "Payer", label: () => S`coalesce(r."name", 'Patient pays')`, id: S`c."payerId"`, join: S`LEFT JOIN payer r ON r."id" = c."payerId"`, link: drill("charges", id("payer")) },
  heading: { title: "Bill heading", label: () => S`c."heading"::text`, id: S`NULL::uuid`, join: NONE },
  day: { title: "Day", label: (q) => dayOf(q, S`c."occurredAt"`), id: S`NULL::uuid`, join: NONE, link: drill("charges", sameDay) },
  month: { title: "Month", label: (q) => monthOf(q, S`c."occurredAt"`), id: S`NULL::uuid`, join: NONE, link: drill("charges", (row) => ({ month: row.label as string })) },
};

const income: Report = {
  key: "income", title: "Income", group: "Income", who: WHO.money, filters: ["dates", "department", "doctor", "payer"],
  about: "Everything charged in the period, less what was taken back in it, whether or not it is paid yet.",
  by: Object.fromEntries(Object.entries(incomeBy).map(([key, v]) => [key, v.title])),
  columns: (by) => [
    { key: "label", label: incomeBy[by].title, type: by === "day" ? "date" : "text" }, count("lines", "Charges"), money("price", "Price"), money("discount", "Discount"), money("covered", "In packages"),
    money("tax", "Tax"), { ...money("total", "Total"), link: incomeBy[by].link }, money("patientPart", "From patients"), money("payerPart", "From payers"),
    ...(by === "doctor" ? [money("share", "Doctor's share")] : []),
  ],
  sql: (q) => S`SELECT ${incomeBy[q.by].label(q)} AS "label", ${incomeBy[q.by].id} AS "id", count(*) AS "lines", sum(${PRICE}) AS "price", sum(c."discountAmount") AS "discount", sum(c."coveredAmount") AS "covered",
      sum(c."taxAmount") AS "tax", sum(c."total") AS "total", sum(c."patientAmount") AS "patientPart", sum(c."payerAmount") AS "payerPart", sum(c."doctorShare") AS "share"
    FROM charge c JOIN patient_account a ON a."id" = c."accountId" ${incomeBy[q.by].join} WHERE ${CHARGES(q)} GROUP BY 1, 2`,
  order: (by) => (by === "day" || by === "month" ? "1" : `"total" DESC, 1, 2`),
};

const charges: Report = {
  key: "charges", title: "Charges, one by one", group: "Income", who: WHO.money, filters: ["dates", "department", "doctor", "payer"], about: "The lines behind Income. A charge taken back shows as a line below zero.",
  columns: [time("at", "Time"), ACCOUNT, ...PERSON, text("description", "For"), text("heading", "Bill heading"), text("department", "Department"), text("doctor", "Doctor"), text("payer", "Payer"),
    number("quantity", "Quantity"), money("price", "Price"), money("discount", "Discount"), money("tax", "Tax"), money("total", "Total"), money("share", "Doctor's share")],
  sql: (q) => S`SELECT c."occurredAt" AS "at", c."id", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, c."description", c."heading"::text, d."name" AS "department", u."name" AS "doctor", r."name" AS "payer",
      c."quantity", ${PRICE} AS "price", c."discountAmount" AS "discount", c."taxAmount" AS "tax", c."total", c."doctorShare" AS "share"
    FROM charge c JOIN patient_account a ON a."id" = c."accountId" ${joinPatient(S`a."patientId"`)} LEFT JOIN department d ON d."id" = c."departmentId" LEFT JOIN "user" u ON u."id" = c."doctorId" LEFT JOIN payer r ON r."id" = c."payerId"
    WHERE ${CHARGES(q)}`,
  order: "1 DESC, 2",
};

const receivables: Report = {
  key: "receivables", title: "Payer receivables", group: "Income", who: WHO.money, filters: [], about: "What insurers, companies and schemes owe now, over all time.",
  columns: [text("payer", "Payer"), text("type", "Kind"), money("charged", "Their part"), money("received", "Received"), money("owed", "Owed"), count("claims", "Claims not settled"), money("claimed", "Claimed in those")],
  sql: (q) => S`SELECT r."name" AS "payer", r."id", r."type"::text, coalesce(c."charged", 0) AS "charged", coalesce(y."received", 0) AS "received", coalesce(c."charged", 0) - coalesce(y."received", 0) AS "owed",
      coalesce(m."claims", 0) AS "claims", coalesce(m."claimed", 0) AS "claimed"
    FROM payer r
      LEFT JOIN (SELECT c."payerId", sum(c."payerAmount") AS "charged" FROM charge c JOIN patient_account a ON a."id" = c."accountId" WHERE a."branchId" = ${q.branchId}::uuid AND c."payerId" IS NOT NULL GROUP BY 1) c ON c."payerId" = r."id"
      LEFT JOIN (SELECT y."payerId", sum(${signed}) AS "received" FROM payment y WHERE y."branchId" = ${q.branchId}::uuid AND y."payerId" IS NOT NULL GROUP BY 1) y ON y."payerId" = r."id"
      LEFT JOIN (SELECT m."payerId", count(*) AS "claims", sum(coalesce(m."approvedAmount", m."requestedAmount")) AS "claimed" FROM insurance_claim m JOIN patient_account a ON a."id" = m."accountId"
        WHERE a."branchId" = ${q.branchId}::uuid AND m."status" NOT IN ('SETTLED', 'REJECTED') GROUP BY 1) m ON m."payerId" = r."id"
    WHERE r."hospitalId" = ${q.hospitalId}::uuid AND (c."payerId" IS NOT NULL OR y."payerId" IS NOT NULL OR m."payerId" IS NOT NULL)`,
  order: `"owed" DESC, 1, 2`,
};

// ───── Tax ─────

/** Each line of the bills and credit notes issued in the period. A credit note's lines are below zero. */
const TAX_LINES = (q: Query) => S`
  SELECT b."id" AS "document", b."createdAt" AS "at", b."accountId", 'Bill' AS "kind", b."number", c."taxPercent", c."total" - c."taxAmount" AS "taxable", c."taxAmount" AS "tax"
    FROM bill b JOIN bill_line l ON l."billId" = b."id" JOIN charge c ON c."id" = l."chargeId" WHERE b."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`b."createdAt"`)}
  UNION ALL
  SELECT n."id", n."createdAt", b."accountId", 'Credit note', n."number", c."taxPercent", c."total" - c."taxAmount", c."taxAmount"
    FROM credit_note n JOIN bill b ON b."id" = n."billId" JOIN credit_note_line l ON l."creditNoteId" = n."id" JOIN charge c ON c."id" = l."chargeId" WHERE b."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`n."createdAt"`)}`;

const tax: Report = {
  key: "tax", title: "Tax by rate", group: "Tax", who: WHO.money, filters: ["dates"],
  about: "Bills and credit notes issued in the period. Charges not billed yet are not included, so this can differ from Income.",
  by: { rate: "Rate", day: "Day", month: "Month" },
  columns: (by) => [
    by === "rate" ? number("label", "Tax %") : { key: "label", label: by === "day" ? "Day" : "Month", type: by === "day" ? "date" : "text" },
    money("billed", "Billed, before tax"), money("billedTax", "Tax billed"), money("credited", "Credited, before tax"), money("creditedTax", "Tax credited"), money("taxable", "Taxable value"), money("tax", "Tax"),
    { ...money("total", "Total"), link: by === "rate" ? undefined : drill("tax-documents", by === "day" ? sameDay : (row) => ({ month: row.label as string })) },
  ],
  sql: (q) => S`SELECT ${{ rate: S`t."taxPercent"`, day: dayOf(q, S`t."at"`), month: monthOf(q, S`t."at"`) }[q.by]!} AS "label",
      coalesce(sum(t."taxable") FILTER (WHERE t."kind" = 'Bill'), 0) AS "billed", coalesce(sum(t."tax") FILTER (WHERE t."kind" = 'Bill'), 0) AS "billedTax",
      coalesce(-sum(t."taxable") FILTER (WHERE t."kind" <> 'Bill'), 0) AS "credited", coalesce(-sum(t."tax") FILTER (WHERE t."kind" <> 'Bill'), 0) AS "creditedTax",
      sum(t."taxable") AS "taxable", sum(t."tax") AS "tax", sum(t."taxable" + t."tax") AS "total" FROM (${TAX_LINES(q)}) t GROUP BY 1`,
  order: "1",
};

const taxDocuments: Report = {
  key: "tax-documents", title: "Bills and credit notes, one by one", group: "Tax", who: WHO.money, filters: ["dates"], about: "Taxable value and tax of each document.",
  columns: [time("at", "Time"), text("kind", "Kind"), text("number", "Number"), ACCOUNT, ...PERSON, money("taxable", "Taxable value"), money("tax", "Tax"), money("total", "Total")],
  sql: (q) => S`SELECT t."at", t."number", t."kind", a."number" AS "account", a."id" AS "accountId", ${CUSTOMER}, t."taxable", t."tax", t."taxable" + t."tax" AS "total"
    FROM (SELECT "document", "at", "accountId", "kind", "number", sum("taxable") AS "taxable", sum("tax") AS "tax" FROM (${TAX_LINES(q)}) x GROUP BY 1, 2, 3, 4, 5) t
      JOIN patient_account a ON a."id" = t."accountId" ${joinPatient(S`a."patientId"`)}`,
  order: "1 DESC, 2 DESC",
};

export const cash = [collections, receipts, refunds, otherMoney, concessions, dues, creditNotes, counters];
export const incomeReports = [income, charges, receivables];
export const taxReports = [tax, taxDocuments];

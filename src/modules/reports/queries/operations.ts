/** Blood, infection control, staff, what the hospital owes, and feedback. */
import "server-only";

import { count, date, dayOf, inPeriod, is, joinPatient, minutes, money, monthOf, number, PATIENT, PERSON, S, text, time, WHO, within, type Query, type Report, type Sql } from "../define";

const days = (q: Query, column: Sql) => S`${column} BETWEEN ${q.fromDay}::date AND ${q.toDay}::date`;

// ───── Blood ─────

const bloodUse: Report = {
  key: "blood-use", title: "Blood given out", group: "Blood", who: WHO.blood, filters: ["dates"], about: "Bags given out in the period, how long the request took, and reactions.",
  by: { list: "One by one", component: "Kind", group: "Blood group" },
  columns: (by) => by === "list"
    ? [time("at", "Given out"), text("number", "Number"), text("bag", "Bag"), text("component", "Kind"), text("bagGroup", "Group"), ...PERSON, number("wait", "Minutes from request"), text("result", "Result"), text("early", "Before matching or groups differ")]
    : [text("label", by === "component" ? "Kind" : "Group"), count("bags", "Given out"), count("transfused", "Transfused"), count("reactions", "Reactions"), count("returned", "Came back"), number("wait", "Average minutes from request")],
  sql: (q) => {
    const from = S`FROM blood_issue i JOIN blood_unit u ON u."id" = i."unitId" JOIN blood_request r ON r."id" = i."requestId"`, where = S`WHERE r."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`i."createdAt"`)}`, wait = minutes(S`r."createdAt"`, S`i."createdAt"`);
    return q.by === "list"
      ? S`SELECT i."createdAt" AS "at", i."number", u."number" AS "bag", initcap(replace(u."component"::text, '_', ' ')) AS "component", replace(replace(u."group"::text, '_POS', ' positive'), '_NEG', ' negative') AS "bagGroup", ${PATIENT}, round(${wait}) AS "wait",
          CASE WHEN i."returnedAt" IS NOT NULL THEN 'Came back' WHEN i."reaction" THEN 'Reaction' WHEN i."finishedAt" IS NOT NULL THEN 'Transfused' ELSE 'With the ward' END AS "result", CASE WHEN i."exceptionReason" IS NULL THEN 'No' ELSE 'Yes' END AS "early"
        ${from} ${joinPatient(S`r."patientId"`)} ${where}`
      : S`SELECT ${q.by === "component" ? S`initcap(replace(u."component"::text, '_', ' '))` : S`replace(replace(u."group"::text, '_POS', ' positive'), '_NEG', ' negative')`} AS "label", count(*) AS "bags", count(*) FILTER (WHERE i."finishedAt" IS NOT NULL) AS "transfused",
          count(*) FILTER (WHERE i."reaction") AS "reactions", count(*) FILTER (WHERE i."returnedAt" IS NOT NULL) AS "returned", round(avg(${wait})) AS "wait" ${from} ${where} GROUP BY 1`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1"),
};
const bloodDiscarded: Report = {
  key: "blood-discarded", title: "Blood discarded", group: "Blood", who: WHO.blood, filters: ["dates"], about: "Bags thrown away in the period, and why.",
  columns: [time("at", "Discarded"), text("bag", "Bag"), text("source", "From"), text("component", "Kind"), text("reason", "Reason")],
  sql: (q) => S`SELECT u."updatedAt" AS "at", u."number" AS "bag", u."source", initcap(replace(u."component"::text, '_', ' ')) AS "component", u."discardReason" AS "reason" FROM blood_unit u WHERE u."branchId" = ${q.branchId}::uuid AND u."status" = 'DISCARDED' AND ${inPeriod(q, S`u."updatedAt"`)}`,
  order: "1 DESC, 2",
};

// ───── Infection control ─────

const infections: Report = {
  key: "infections", title: "Infections", group: "Quality", who: WHO.quality, filters: ["dates", "department"], about: "Infections that began in the period.",
  by: { list: "One by one", kind: "Kind", department: "Department" },
  columns: (by) => by === "list" ? [date("began", "Began"), text("number", "Number"), text("kind", "Kind"), ...PERSON, text("organism", "Germ"), text("resistant", "Resistant"), text("department", "Department"), date("told", "Authority told"), text("state", "State")]
    : [text("label", by === "kind" ? "Kind" : "Department"), count("cases", "Cases"), count("hospital", "Caught in hospital"), count("resistant", "Resistant"), count("open", "Still open")],
  sql: (q) => {
    const rows = S`FROM infection_case i LEFT JOIN department d ON d."id" = i."departmentId"`, where = S`WHERE i."branchId" = ${q.branchId}::uuid AND ${days(q, S`i."onsetOn"`)} ${is(S`i."departmentId"`, q.departmentId)}`, kind = S`initcap(replace(i."kind"::text, '_', ' '))`;
    return q.by === "list"
      ? S`SELECT i."onsetOn" AS "began", i."number", ${kind} AS "kind", ${PATIENT}, i."organism", CASE WHEN i."multiResistant" THEN 'Yes' ELSE 'No' END AS "resistant", d."name" AS "department", i."authorityToldOn" AS "told", CASE WHEN i."closedAt" IS NULL THEN 'Open' ELSE 'Closed' END AS "state" ${rows} ${joinPatient(S`i."patientId"`)} ${where}`
      : S`SELECT ${q.by === "kind" ? kind : S`coalesce(d."name", 'No department')`} AS "label", count(*) AS "cases", count(*) FILTER (WHERE i."kind" <> 'COMMUNITY') AS "hospital", count(*) FILTER (WHERE i."multiResistant") AS "resistant", count(*) FILTER (WHERE i."closedAt" IS NULL) AS "open" ${rows} ${where} GROUP BY 1`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1"),
};
const antibiotics: Report = {
  key: "antibiotic-use", title: "Antibiotics given on the wards", group: "Quality", who: WHO.quality, filters: ["dates"], about: "A treatment day is one patient given the medicine on one day, however many doses.",
  columns: [text("medicine", "Antibiotic"), count("doses", "Doses"), count("treatmentDays", "Treatment days"), number("patients", "Patients")],
  sql: (q) => S`SELECT coalesce(t."genericName", t."name") AS "medicine", count(*) AS "doses", count(DISTINCT (m."admissionId", ${dayOf(q, S`m."recordedAt"`)})) AS "treatmentDays", count(DISTINCT a."patientId") AS "patients"
    FROM medicine_administration m JOIN admission a ON a."id" = m."admissionId" JOIN prescription_line l ON l."id" = m."prescriptionLineId" JOIN item t ON t."id" = l."itemId"
    WHERE a."branchId" = ${q.branchId}::uuid AND m."status" = 'GIVEN' AND t."isAntibiotic" AND ${inPeriod(q, S`m."recordedAt"`)} GROUP BY 1`,
  order: `"treatmentDays" DESC, 1`,
};
const audits: Report = {
  key: "audit-scores", title: "Audit scores", group: "Quality", who: WHO.quality, filters: ["dates", "department"], about: "Yes answers out of those that applied.",
  by: { topic: "Checklist", department: "Department" },
  columns: (by) => [text("label", by === "topic" ? "Checklist" : "Department"), count("audits", "Audits"), number("score", "Score %"), count("open", "Actions not done"), count("late", "Of those, late")],
  sql: (q) => S`SELECT ${q.by === "topic" ? S`t."title"` : S`d."name"`} AS "label", count(*) AS "audits", round(100.0 * sum(a."passed") / nullif(sum(a."asked"), 0)) AS "score", count(*) FILTER (WHERE a."action" IS NOT NULL AND a."actionDoneAt" IS NULL) AS "open", count(*) FILTER (WHERE a."actionDueOn" < ${q.today}::date AND a."actionDoneAt" IS NULL) AS "late"
    FROM quality_audit a JOIN audit_topic t ON t."id" = a."topicId" JOIN department d ON d."id" = a."departmentId" WHERE a."branchId" = ${q.branchId}::uuid AND ${days(q, S`a."doneOn"`)} ${is(S`a."departmentId"`, q.departmentId)} GROUP BY 1`,
  order: "1",
};
const exposures: Report = {
  key: "staff-exposures", title: "Staff exposed to infection", group: "Quality", who: WHO.quality, filters: ["dates"], about: "How many and how. Names are only on the Quality screens.",
  columns: [text("kind", "How"), count("reports", "Reports"), count("open", "Still open")],
  sql: (q) => S`SELECT initcap(replace(e."kind"::text, '_', ' ')) AS "kind", count(*) AS "reports", count(*) FILTER (WHERE e."closedAt" IS NULL) AS "open" FROM staff_exposure e WHERE e."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`e."occurredAt"`)} GROUP BY 1`,
  order: "1",
};

// ───── Staff ─────

const attendance: Report = {
  key: "attendance", title: "Attendance and hours", group: "Staff", who: WHO.staff, filters: ["dates", "department"], about: "One line for each person, for payroll. Hours count from arrival to leaving; a day without a time of leaving has none.",
  columns: [text("name", "Name"), text("number", "Staff number"), text("designation", "Designation"), text("department", "Department"), count("planned", "Shifts planned"), count("present", "Days present"), count("half", "Half days"), count("absent", "Days absent"), count("leave", "Days of leave"), { ...number("hours", "Hours"), total: true }, count("missing", "Planned, not marked")],
  sql: (q) => S`SELECT s."name", s."number", s."id", s."designation", d."name" AS "department", coalesce(r."planned", 0) AS "planned", coalesce(a."present", 0) AS "present", coalesce(a."half", 0) AS "half", coalesce(a."absent", 0) AS "absent", coalesce(l."leave", 0) AS "leave", coalesce(a."hours", 0) AS "hours", coalesce(r."missing", 0) AS "missing"
    FROM staff_member s LEFT JOIN department d ON d."id" = s."departmentId"
      LEFT JOIN LATERAL (SELECT count(*) AS "planned", count(DISTINCT e."day") FILTER (WHERE e."day" < ${q.today}::date AND NOT EXISTS (SELECT 1 FROM attendance x WHERE x."staffId" = s."id" AND x."day" = e."day")) AS "missing" FROM roster_entry e WHERE e."staffId" = s."id" AND e."cancelledAt" IS NULL AND ${days(q, S`e."day"`)}) r ON true
      LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x."status" = 'PRESENT') AS "present", count(*) FILTER (WHERE x."status" = 'HALF_DAY') AS "half", count(*) FILTER (WHERE x."status" = 'ABSENT') AS "absent", round(sum(${minutes(S`x."inAt"`, S`x."outAt"`)}) / 60, 1) AS "hours" FROM attendance x WHERE x."staffId" = s."id" AND ${days(q, S`x."day"`)}) a ON true
      LEFT JOIN LATERAL (SELECT sum(least(v."toDay", ${q.toDay}::date) - greatest(v."fromDay", ${q.fromDay}::date) + 1) AS "leave" FROM leave_request v WHERE v."staffId" = s."id" AND v."status" = 'APPROVED' AND v."fromDay" <= ${q.toDay}::date AND v."toDay" >= ${q.fromDay}::date) l ON true
    WHERE s."branchId" = ${q.branchId}::uuid AND (s."leftOn" IS NULL OR s."leftOn" >= ${q.fromDay}::date) ${within(q, S`s."departmentId"`)} ${is(S`s."departmentId"`, q.departmentId)}`,
  order: "1, 2",
};
const renewals: Report = {
  key: "staff-renewals", title: "Registrations and training to renew", group: "Staff", who: WHO.staff, filters: ["department"], about: "What has run out, or runs out within 90 days.",
  columns: [date("until", "Valid to"), text("name", "Name"), text("what", "What"), text("designation", "Designation"), text("department", "Department")],
  sql: (q) => S`SELECT t."until", s."name", t."what", s."designation", d."name" AS "department" FROM staff_member s LEFT JOIN department d ON d."id" = s."departmentId"
      JOIN LATERAL (SELECT s."registrationValidTo" AS "until", 'Council registration' AS "what" UNION ALL SELECT max(g."validTo"), g."title" FROM staff_training g WHERE g."staffId" = s."id" AND g."cancelledAt" IS NULL GROUP BY g."title") t ON t."until" <= ${q.today}::date + 90
    WHERE s."branchId" = ${q.branchId}::uuid AND (s."leftOn" IS NULL OR s."leftOn" >= ${q.today}::date) ${within(q, S`s."departmentId"`)} ${is(S`s."departmentId"`, q.departmentId)}`,
  order: "1, 2, 3",
};

// ───── Accounts ─────

/**
 * Every rupee twice, once on each side, in the words an accountant uses. Income is what was charged,
 * as in the Income report. Cancelled purchases, expenses and payments are left out.
 */
function ledgerLines(q: Query): Sql {
  const day = (at: Sql) => dayOf(q, at);
  const way = (mode: Sql) => S`CASE ${mode}::text WHEN 'CASH' THEN 'Cash' WHEN 'UPI' THEN 'UPI' WHEN 'CARD' THEN 'Card' WHEN 'CHEQUE' THEN 'Cheque' ELSE 'Bank' END`;
  const heading = S`initcap(replace(c."heading"::text, '_', ' '))`;
  const charged = S`FROM charge c JOIN patient_account a ON a."id" = c."accountId" WHERE a."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`c."occurredAt"`)}`;
  const paid = S`FROM payment y WHERE y."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`y."createdAt"`)}`, signed = S`CASE WHEN y."kind" = 'REFUND' THEN -y."amount" ELSE y."amount" END`;
  const drawer = S`FROM cash_entry e JOIN cashier_session s ON s."id" = e."sessionId" WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`e."createdAt"`)}`, inOut = S`CASE WHEN e."isIncome" THEN e."amount" ELSE -e."amount" END`;
  const bought = S`FROM (SELECT g."invoiceDate", g."total", (SELECT coalesce(sum(round(round(l."quantity" * l."price" * (1 - l."discountPercent" / 100), 2) * l."taxPercent" / 100, 2)), 0) FROM goods_receipt_line l WHERE l."receiptId" = g."id") AS "tax" FROM goods_receipt g JOIN store s ON s."id" = g."storeId" WHERE s."branchId" = ${q.branchId}::uuid AND g."cancelledAt" IS NULL AND ${days(q, S`g."invoiceDate"`)}) g`;
  const sentBack = S`FROM vendor_return v JOIN store s ON s."id" = v."storeId" WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`v."createdAt"`)}`;
  const spent = S`FROM expense x WHERE x."branchId" = ${q.branchId}::uuid AND x."cancelledAt" IS NULL AND ${days(q, S`x."invoiceDate"`)}`;
  const settled = S`FROM supplier_payment p WHERE p."branchId" = ${q.branchId}::uuid AND p."status" = 'APPROVED' AND ${days(q, S`p."paidOn"`)}`;
  // Above nothing is a debit, below a credit.
  const line = (at: Sql, type: string, ledger: Sql, net: Sql, from: Sql) => S`SELECT ${at} AS "day", ${type}::text AS "type", ${ledger} AS "ledger", (${net})::numeric AS "net" ${from}`;
  const sides: Sql[] = [
    line(day(S`c."occurredAt"`), "Sales", S`'Patients and payers'`, S`c."total"`, charged), line(day(S`c."occurredAt"`), "Sales", S`'Income: ' || ${heading}`, S`c."taxAmount" - c."total"`, charged), line(day(S`c."occurredAt"`), "Sales", S`'GST on sales'`, S`-c."taxAmount"`, charged),
    line(day(S`y."createdAt"`), "Receipt", way(S`y."mode"`), signed, paid), line(day(S`y."createdAt"`), "Receipt", S`'Patients and payers'`, S`-(${signed})`, paid),
    line(day(S`e."createdAt"`), "Counter", S`'Cash'`, inOut, drawer), line(day(S`e."createdAt"`), "Counter", S`'Other money: ' || e."category"`, S`-(${inOut})`, drawer),
    line(S`g."invoiceDate"`, "Purchase", S`'Purchases'`, S`g."total" - g."tax"`, bought), line(S`g."invoiceDate"`, "Purchase", S`'GST on purchases'`, S`g."tax"`, bought), line(S`g."invoiceDate"`, "Purchase", S`'Suppliers'`, S`-g."total"`, bought),
    line(day(S`v."createdAt"`), "Purchase return", S`'Suppliers'`, S`v."total"`, sentBack), line(day(S`v."createdAt"`), "Purchase return", S`'Purchases'`, S`-v."total"`, sentBack),
    line(S`x."invoiceDate"`, "Expense", S`'Expense: ' || x."category"`, S`x."amount" - x."taxAmount"`, spent), line(S`x."invoiceDate"`, "Expense", S`'GST on purchases'`, S`x."taxAmount"`, spent), line(S`x."invoiceDate"`, "Expense", S`'Suppliers'`, S`-x."amount"`, spent),
    line(S`p."paidOn"`, "Payment", S`'Suppliers'`, S`p."amount"`, settled), line(S`p."paidOn"`, "Payment", way(S`p."mode"`), S`-p."amount"`, settled),
  ];
  return sides.reduce((all, side) => S`${all} UNION ALL ${side}`);
}
const daybook: Report = {
  key: "daybook", title: "Day book for the accountant", group: "Accounts", who: WHO.finance, filters: ["dates"],
  about: "Every movement of money and debt with its two sides, so debit and credit are equal. Save it as a file for the accounting software. Tax on goods sent back is not split off.",
  by: { day: "Day by day", ledger: "Each ledger" },
  columns: (by) => by === "day" ? [date("day", "Day"), text("type", "Voucher"), text("ledger", "Ledger"), money("debit", "Debit"), money("credit", "Credit")] : [text("ledger", "Ledger"), money("debit", "Debit"), money("credit", "Credit")],
  sql: (q) => q.by === "day"
    ? S`SELECT "day", "type", "ledger", greatest(sum("net"), 0) AS "debit", greatest(-sum("net"), 0) AS "credit" FROM (${ledgerLines(q)}) t GROUP BY 1, 2, 3 HAVING sum("net") <> 0`
    : S`SELECT "ledger", greatest(sum("net"), 0) AS "debit", greatest(-sum("net"), 0) AS "credit" FROM (${ledgerLines(q)}) t GROUP BY 1 HAVING sum("net") <> 0`,
  order: (by) => (by === "day" ? `1, 2, "debit" DESC, 3` : "1"),
};
const expenses: Report = {
  key: "expenses", title: "Expenses", group: "Accounts", who: WHO.finance, filters: ["dates"], about: "Bills by their own date, without goods for the stores.",
  by: { category: "Kind", month: "Month", list: "One by one" },
  columns: (by) => by === "list" ? [date("day", "Date"), text("number", "Number"), text("payee", "Paid to"), text("category", "Kind"), text("description", "For"), money("tax", "Tax in it"), money("amount", "Amount"), money("paid", "Paid")] : [text("label", by === "month" ? "Month" : "Kind"), count("bills", "Bills"), money("tax", "Tax in them"), money("amount", "Amount"), money("paid", "Paid")],
  sql: (q) => {
    const paid = S`coalesce((SELECT sum(l."amount") FROM supplier_payment_line l JOIN supplier_payment p ON p."id" = l."paymentId" WHERE l."expenseId" = x."id" AND p."status" = 'APPROVED'), 0)`, where = S`FROM expense x WHERE x."branchId" = ${q.branchId}::uuid AND x."cancelledAt" IS NULL AND ${days(q, S`x."invoiceDate"`)}`;
    return q.by === "list" ? S`SELECT x."invoiceDate" AS "day", x."number", x."payeeName" AS "payee", x."category", x."description", x."taxAmount" AS "tax", x."amount", ${paid} AS "paid" ${where}`
      : S`SELECT "label", count(*) AS "bills", sum("tax") AS "tax", sum("amount") AS "amount", sum("paid") AS "paid" FROM (SELECT ${q.by === "month" ? S`to_char(x."invoiceDate", 'YYYY-MM')` : S`x."category"`} AS "label", x."taxAmount" AS "tax", x."amount", ${paid} AS "paid" ${where}) t GROUP BY 1`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1"),
};
const supplierPayments: Report = {
  key: "supplier-payments", title: "Payments to suppliers", group: "Accounts", who: WHO.finance, filters: ["dates"], about: "Approved payments by the day they were paid.",
  columns: [date("day", "Paid on"), text("number", "Voucher"), text("payee", "Paid to"), text("mode", "By"), text("reference", "Reference"), money("amount", "Amount"), text("by", "Entered by"), text("approved", "Approved by")],
  sql: (q) => S`SELECT p."paidOn" AS "day", p."number", p."payeeName" AS "payee", initcap(p."mode"::text) AS "mode", p."reference", p."amount", u."name" AS "by", w."name" AS "approved" FROM supplier_payment p LEFT JOIN "user" u ON u."id" = p."createdById" LEFT JOIN "user" w ON w."id" = p."decidedById" WHERE p."branchId" = ${q.branchId}::uuid AND p."status" = 'APPROVED' AND ${days(q, S`p."paidOn"`)}`,
  order: "1 DESC, 2",
};

// ───── Feedback ─────

const complaints: Report = {
  key: "complaints", title: "Complaints", group: "Feedback", who: WHO.feedback, filters: ["dates", "department"], about: "Complaints received in the period and how long the answer took. Suggestions and praise are not counted.",
  by: { category: "About", department: "Department", month: "Month" },
  columns: (by) => [text("label", { category: "About", department: "Department", month: "Month" }[by]!), count("received", "Received"), count("answered", "Answered"), count("late", "Answered late, or late now"), count("reopened", "Opened again"), number("hours", "Average hours to answer")],
  sql: (q) => S`SELECT ${{ category: S`c."category"`, department: S`coalesce(d."name", 'Not known')`, month: monthOf(q, S`c."createdAt"`) }[q.by]!} AS "label", count(*) AS "received", count(*) FILTER (WHERE c."resolvedAt" IS NOT NULL) AS "answered", count(*) FILTER (WHERE coalesce(c."resolvedAt", now()) > c."dueAt") AS "late", count(*) FILTER (WHERE c."timesReopened" > 0) AS "reopened", round(avg(${minutes(S`c."createdAt"`, S`c."resolvedAt"`)}) / 60, 1) AS "hours"
    FROM concern c LEFT JOIN department d ON d."id" = c."departmentId" WHERE c."branchId" = ${q.branchId}::uuid AND c."kind" = 'COMPLAINT' AND ${inPeriod(q, S`c."createdAt"`)} ${within(q, S`c."departmentId"`)} ${is(S`c."departmentId"`, q.departmentId)} GROUP BY 1`,
  order: "1",
};
const ratings: Report = {
  key: "ratings", title: "Ratings", group: "Feedback", who: WHO.feedback, filters: ["dates", "department"], about: "From 1, very bad, to 5, very good.",
  by: { question: "Question", department: "Department", month: "Month" },
  columns: (by) => [text("label", { question: "Question", department: "Department", month: "Month" }[by]!), count("answers", "Answers"), number("average", "Average")],
  sql: (q) => S`SELECT ${{ question: S`x."question"`, department: S`coalesce(d."name", 'The whole hospital')`, month: monthOf(q, S`r."createdAt"`) }[q.by]!} AS "label", count(*) AS "answers", round(avg(x."score"), 2) AS "average"
    FROM rating r LEFT JOIN department d ON d."id" = r."departmentId" CROSS JOIN LATERAL jsonb_to_recordset(r."answers") AS x("question" text, "score" numeric) WHERE r."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`r."createdAt"`)} ${within(q, S`r."departmentId"`)} ${is(S`r."departmentId"`, q.departmentId)} GROUP BY 1`,
  order: "1",
};
export const operationsReports = [bloodUse, bloodDiscarded, infections, antibiotics, audits, exposures, attendance, renewals, daybook, expenses, supplierPayments, complaints, ratings];

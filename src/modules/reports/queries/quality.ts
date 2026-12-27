/** Hospital indicators from NABH's list that the saved records can answer. One line each. */
import "server-only";

import { inPeriod, minutes, number, S, text, WHO, type Query, type Report, type Sql } from "../define";

/** Average minutes over the rows that have an end, out of all rows. */
const averageOf = (from: Sql, to: Sql) => ({ value: S`round(avg(${minutes(from, to)}), 0)`, cases: S`count(${to})`, of: S`count(*)` });
const percentOf = (when: Sql) => ({ value: S`round(100.0 * count(*) FILTER (WHERE ${when}) / nullif(count(*), 0), 1)`, cases: S`count(*) FILTER (WHERE ${when})`, of: S`count(*)` });

/** Days spent by in-patients within the period, in parts of a day. */
const PATIENT_DAYS = (q: Query) => S`(SELECT coalesce(sum(extract(epoch FROM least(coalesce(x."dischargedAt", now()), ${q.to}::timestamptz, now()) - greatest(x."admittedAt", ${q.from}::timestamptz)) / 86400), 0) FROM admission x
  WHERE x."branchId" = ${q.branchId}::uuid AND x."status" <> 'CANCELLED' AND x."admittedAt" < least(${q.to}::timestamptz, now()) AND (x."dischargedAt" IS NULL OR x."dischargedAt" > ${q.from}::timestamptz))`;

const quality: Report = {
  key: "quality", title: "Quality indicators", group: "Quality", who: WHO.hospital, filters: ["dates"],
  about: "Worked out from the records of the period. Counted shows how many records the figure rests on.",
  columns: [text("indicator", "Indicator"), number("value", "Value"), text("unit", "Unit"), number("cases", "Counted"), number("of", "Out of"), text("how", "How it is worked out"),
    { ...text("more", "Details"), link: { to: "report", key: (row) => row.report as string | null } }],
  sql: (q) => {
    const line = (rank: number, indicator: string, unit: string, how: string, f: { value: Sql; cases: Sql; of: Sql }, from: Sql, report: string | null = null) =>
      S`SELECT ${rank}::int AS "rank", ${indicator}::text AS "indicator", (${f.value})::numeric AS "value", ${unit}::text AS "unit", (${f.cases})::numeric AS "cases", (${f.of})::numeric AS "of", ${how}::text AS "how", ${report ? "Open" : null}::text AS "more", ${report}::text AS "report" ${from}`;
    const admitted = S`FROM admission x LEFT JOIN LATERAL (SELECT min(v."signedAt") AS "signedAt" FROM clinical_record r JOIN clinical_record_version v ON v."recordId" = r."id" WHERE r."admissionId" = x."id" AND r."type" = 'MEDICAL_ASSESSMENT' AND v."status" = 'SIGNED') s ON true
      WHERE x."branchId" = ${q.branchId}::uuid AND x."status" <> 'CANCELLED' AND ${inPeriod(q, S`x."admittedAt"`)}`;
    const queued = S`FROM queue_entry y LEFT JOIN encounter e ON e."id" = y."encounterId" CROSS JOIN LATERAL (SELECT coalesce(y."calledAt", CASE WHEN e."status" IN ('IN_PROGRESS', 'COMPLETED') THEN e."startedAt" END) AS "seen") t
      WHERE y."branchId" = ${q.branchId}::uuid AND y."status" NOT IN ('CANCELLED', 'LEFT') AND ${inPeriod(q, S`y."createdAt"`)}`;
    const asked = (module: string, done: Sql) => S`FROM service_request r JOIN service v ON v."id" = r."serviceId" JOIN module m ON m."id" = v."moduleId" CROSS JOIN LATERAL (${done}) t
      WHERE m."code" = ${module} AND r."status" <> 'CANCELLED' AND r."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`r."createdAt"`)}`;
    const reported = S`FROM (SELECT min(v."signedAt") AS "first", max(v."number") AS "versions" FROM clinical_record r JOIN clinical_record_version v ON v."recordId" = r."id" AND v."status" = 'SIGNED'
      WHERE r."branchId" = ${q.branchId}::uuid AND r."type" IN ('LAB_REPORT', 'RADIOLOGY_REPORT') GROUP BY r."id") t WHERE ${inPeriod(q, S`t."first"`)}`;
    const samples = S`FROM sample s WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`s."createdAt"`)}`;
    const booked = S`FROM surgery_booking b WHERE b."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`b."scheduledStart"`)}`;
    const operated = S`${booked} AND b."finishedAt" IS NOT NULL`;
    const incidentRate = (kind: Sql) => ({ value: S`round(1000.0 * count(*) FILTER (WHERE i."kind" = ${kind}) / nullif((SELECT "days" FROM days), 0), 2)`, cases: S`count(*) FILTER (WHERE i."kind" = ${kind})`, of: S`round((SELECT "days" FROM days), 1)` });
    const happened = S`FROM incident i WHERE i."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`i."occurredAt"`)}`;
    const perDays = "for 1,000 in-patient days";
    return S`WITH days AS (SELECT ${PATIENT_DAYS(q)} AS "days")
      ${line(1, "Time to the first medical assessment", "minutes, average", "Admission until the first medical assessment was signed", averageOf(S`x."admittedAt"`, S`s."signedAt"`), admitted, "admissions")}
      UNION ALL ${line(2, "Wait for a doctor, out-patients", "minutes, average", "Place in the queue until called or seen", averageOf(S`y."createdAt"`, S`t."seen"`), queued, "outpatients")}
      UNION ALL ${line(3, "Wait for a laboratory test", "minutes, average", "Order until the first sample was taken", averageOf(S`r."createdAt"`, S`t."done"`), asked("laboratory", S`SELECT min(s."createdAt") AS "done" FROM sample_request l JOIN sample s ON s."id" = l."sampleId" WHERE l."serviceRequestId" = r."id"`), "tests-laboratory")}
      UNION ALL ${line(4, "Wait for a scan", "minutes, average", "Order until the scan was done", averageOf(S`r."createdAt"`, S`t."done"`), asked("radiology", S`SELECT max(i."performedAt") AS "done" FROM imaging_study i WHERE i."serviceRequestId" = r."id"`), "tests-radiology")}
      UNION ALL ${line(5, "Time to discharge", "minutes, average", "Doctor's decision until the patient left", averageOf(S`x."dischargeDecidedAt"`, S`x."dischargedAt"`),
        S`FROM admission x WHERE x."branchId" = ${q.branchId}::uuid AND x."status" = 'DISCHARGED' AND x."dischargeDecidedAt" IS NOT NULL AND ${inPeriod(q, S`x."dischargedAt"`)}`, "discharges")}
      UNION ALL ${line(6, "Reports corrected after signing", "%", "Laboratory and radiology reports with a second signed version", percentOf(S`t."versions" > 1`), reported)}
      UNION ALL ${line(7, "Samples rejected", "%", "Refused samples out of all taken", percentOf(S`s."status" = 'REJECTED'`), samples, "rejected-samples")}
      UNION ALL ${line(8, "Surgeries moved", "%", "Moved at least once, out of all planned in the period", percentOf(S`b."timesMoved" > 0`), booked, "surgeries")}
      UNION ALL ${line(9, "Surgeries cancelled", "%", "Cancelled, out of all planned in the period", percentOf(S`b."status" = 'CANCELLED'`), booked, "surgeries")}
      UNION ALL ${line(10, "Unplanned return to theatre", "%", "Marked as a return, out of surgeries done", percentOf(S`b."isReturnToTheatre"`), operated, "surgeries")}
      UNION ALL ${line(11, "Safety checklist complete", "%", "All three parts filled in, out of surgeries done", percentOf(S`(SELECT count(*) FROM safety_checklist k WHERE k."bookingId" = b."id") = 3`), operated)}
      UNION ALL ${line(12, "Falls", perDays, "Recorded incidents; Out of shows the patient days", incidentRate(S`'FALL'`), happened, "incidents")}
      UNION ALL ${line(13, "Medicine errors", perDays, "Recorded incidents; Out of shows the patient days", incidentRate(S`'MEDICINE_ERROR'`), happened, "incidents")}
      UNION ALL ${line(14, "Pressure sores", perDays, "Recorded incidents; Out of shows the patient days", incidentRate(S`'PRESSURE_SORE'`), happened, "incidents")}
      UNION ALL ${line(15, "Emergency medicines out of stock now", "%", "Medicines marked as emergency stock with nothing usable in the branch", percentOf(S`t."quantity" <= 0`),
        S`FROM (SELECT i."id", coalesce(sum(k."quantity") FILTER (WHERE s."kind" <> 'QUARANTINE' AND s."branchId" = ${q.branchId}::uuid AND n."recalledAt" IS NULL AND (n."expiry" IS NULL OR n."expiry" >= ${q.today}::date)), 0) AS "quantity"
          FROM item i LEFT JOIN item_batch n ON n."itemId" = i."id" LEFT JOIN stock_balance k ON k."batchId" = n."id" LEFT JOIN store s ON s."id" = k."storeId" WHERE i."isEmergencyStock" AND i."isActive" GROUP BY i."id") t`, "below-minimum")}`;
  },
  order: `"rank"`,
};

export const qualityReports = [quality];

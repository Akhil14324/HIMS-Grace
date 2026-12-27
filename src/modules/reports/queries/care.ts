/** Out-patients, in-patients, laboratory, radiology, theatre and medical records. */
import "server-only";

import {
  ACCOUNT, count, date, dayOf, drill, inPeriod, is, joinPatient, minutes, money, monthOf, NONE, number, PATIENT, PERSON, requestWithin, S, text, time, VISIT, WHO, within, type Column, type Query, type Report, type Row, type Sql,
} from "../define";

const sameDay = (row: Row) => { const day = row.label instanceof Date ? row.label.toISOString().slice(0, 10) : null; return { from: day, to: day }; };
const id = (name: string) => (row: Row) => ({ [name]: (row.id as string | null) ?? null });
const labelled = (titles: Record<string, string>) => (by: string): Column => ({ key: "label", label: titles[by], type: by === "day" ? "date" : "text" });
const average = (value: Sql) => S`round(avg(${value}), 0)`;

// ───── Out-patients ─────

/** From arrival in the queue until called, or until the doctor began. */
const CONSULTATIONS = (q: Query) => S`
  SELECT e."id", e."createdAt" AS "at", e."status", e."consultationKind", e."departmentId", e."providerId", v."id" AS "visitId", v."visitNumber", v."type", v."patientId", ${minutes(S`q."came"`, S`coalesce(q."called", CASE WHEN e."status" IN ('IN_PROGRESS', 'COMPLETED') THEN e."startedAt" END)`)} AS "wait"
  FROM encounter e JOIN visit v ON v."id" = e."visitId"
    LEFT JOIN (SELECT "encounterId", min("createdAt") AS "came", min("calledAt") AS "called" FROM queue_entry
      WHERE "branchId" = ${q.branchId}::uuid AND "queueDate" BETWEEN ${q.fromDay}::date AND ${q.toDay}::date GROUP BY 1) q ON q."encounterId" = e."id"
  WHERE e."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`e."createdAt"`)} AND e."status" <> 'CANCELLED' AND v."type" <> 'INPATIENT'
    ${within(q, S`e."departmentId"`)} ${is(S`e."departmentId"`, q.departmentId)} ${is(S`e."providerId"`, q.doctorId)}`;

const OP = { day: "Day", month: "Month", department: "Department", doctor: "Doctor" };
const outpatients: Report = {
  key: "outpatients", title: "Out-patient visits", group: "Out-patients", who: WHO.manage, filters: ["dates", "department", "doctor"], about: "Consultations by when the patient came, first and follow-up, and the wait for the doctor.",
  by: OP,
  columns: (by) => [
    labelled(OP)(by), { ...count("consultations", "Consultations"), link: by === "month" ? undefined : drill("outpatient-list", by === "day" ? sameDay : id(by)) }, count("first", "First"), count("followUp", "Follow-up"), count("notStated", "Not stated"),
    count("emergency", "Emergency"), count("finished", "Finished"), number("wait", "Average wait (minutes)"),
  ],
  sql: (q) => S`SELECT ${{ day: dayOf(q, S`c."at"`), month: monthOf(q, S`c."at"`), department: S`d."name"`, doctor: S`coalesce(u."name", 'No doctor yet')` }[q.by]!} AS "label",
      ${{ day: S`NULL::uuid`, month: S`NULL::uuid`, department: S`c."departmentId"`, doctor: S`c."providerId"` }[q.by]!} AS "id", count(*) AS "consultations",
      count(*) FILTER (WHERE c."consultationKind" = 'FIRST') AS "first", count(*) FILTER (WHERE c."consultationKind" = 'FOLLOW_UP') AS "followUp",
      count(*) FILTER (WHERE c."consultationKind" IS NULL) AS "notStated", count(*) FILTER (WHERE c."type" = 'EMERGENCY') AS "emergency", count(*) FILTER (WHERE c."status" = 'COMPLETED') AS "finished", ${average(S`c."wait"`)} AS "wait"
    FROM (${CONSULTATIONS(q)}) c JOIN department d ON d."id" = c."departmentId" LEFT JOIN "user" u ON u."id" = c."providerId" GROUP BY 1, 2`,
  order: "1, 2",
};

const outpatientList: Report = {
  key: "outpatient-list", title: "Out-patient visits, one by one", group: "Out-patients", who: WHO.manage, filters: ["dates", "department", "doctor"], about: "The consultations behind Out-patient visits.",
  columns: [time("at", "Came"), VISIT, ...PERSON, text("type", "Type"), text("department", "Department"), text("doctor", "Doctor"), text("kind", "Consultation"), text("status", "Status"), number("wait", "Wait (minutes)")],
  sql: (q) => S`SELECT c."at", c."id", c."visitNumber" AS "visit", c."visitId", ${PATIENT}, c."type"::text, d."name" AS "department", u."name" AS "doctor", c."consultationKind"::text AS "kind", c."status"::text, round(c."wait", 0) AS "wait"
    FROM (${CONSULTATIONS(q)}) c JOIN department d ON d."id" = c."departmentId" LEFT JOIN "user" u ON u."id" = c."providerId" ${joinPatient(S`c."patientId"`)}`,
  order: "1 DESC, 2",
};

// ───── In-patients ─────

const inHospital: Report = {
  key: "in-hospital", title: "In the hospital now", group: "In-patients", who: WHO.beds, filters: [], about: "Beds in use at this moment.",
  by: { ward: "Ward", patient: "Patient" },
  columns: (by) => by === "ward" ? [text("ward", "Ward"), count("beds", "Beds"), count("occupied", "In use"), count("free", "Free"), count("notReady", "Not ready"), number("percent", "In use %")]
    : [text("ward", "Ward"), text("bed", "Bed"), text("number", "Admission"), VISIT, ...PERSON, text("department", "Department"), text("doctor", "Doctor"), time("admittedAt", "Admitted"), number("days", "Days"), text("leaving", "Discharge decided")],
  sql: (q) => q.by === "ward"
    ? S`SELECT l."name" AS "ward", l."id", count(*) AS "beds", count(s."id") AS "occupied", count(*) FILTER (WHERE s."id" IS NULL AND b."state" = 'READY') AS "free",
          count(*) FILTER (WHERE s."id" IS NULL AND b."state" <> 'READY') AS "notReady", round(100.0 * count(s."id") / count(*), 1) AS "percent"
        FROM bed b JOIN location l ON l."id" = b."locationId" LEFT JOIN bed_stay s ON s."bedId" = b."id" AND s."toAt" IS NULL
        WHERE b."branchId" = ${q.branchId}::uuid AND ((b."isActive" AND l."isActive") OR s."id" IS NOT NULL) GROUP BY l."id", l."name"`
    : S`SELECT l."name" AS "ward", b."code" AS "bed", x."number", v."visitNumber" AS "visit", v."id" AS "visitId", ${PATIENT}, d."name" AS "department", u."name" AS "doctor", x."admittedAt",
          floor(extract(epoch FROM now() - x."admittedAt") / 86400) AS "days", CASE WHEN x."dischargeDecidedAt" IS NULL THEN 'No' ELSE 'Yes' END AS "leaving"
        FROM admission x JOIN visit v ON v."id" = x."visitId" JOIN department d ON d."id" = x."departmentId" JOIN "user" u ON u."id" = x."mainDoctorId" ${joinPatient(S`x."patientId"`)}
          LEFT JOIN bed_stay s ON s."admissionId" = x."id" AND s."toAt" IS NULL LEFT JOIN bed b ON b."id" = s."bedId" LEFT JOIN location l ON l."id" = b."locationId"
        WHERE x."branchId" = ${q.branchId}::uuid AND x."status" = 'ADMITTED'`,
};

const STAY = { list: "One by one", day: "Day", department: "Department", doctor: "Doctor" };
const stays = (q: Query) => S`${is(S`x."departmentId"`, q.departmentId)} ${is(S`x."mainDoctorId"`, q.doctorId)}`;
const admissions: Report = {
  key: "admissions", title: "Admissions", group: "In-patients", who: WHO.beds, filters: ["dates", "department", "doctor"], about: "Patients admitted in the period.",
  by: STAY,
  columns: (by) => by === "list"
    ? [time("at", "Admitted"), text("number", "Admission"), VISIT, ...PERSON, text("kind", "Kind"), text("department", "Department"), text("doctor", "Doctor"), text("status", "Status")]
    : [labelled(STAY)(by), count("admitted", "Admitted"), count("planned", "Planned"), count("emergency", "Emergency"), count("dayCare", "Day care")],
  sql: (q) => {
    const rows = S`FROM admission x JOIN department d ON d."id" = x."departmentId" JOIN "user" u ON u."id" = x."mainDoctorId"`;
    const where = S`WHERE x."branchId" = ${q.branchId}::uuid AND x."status" <> 'CANCELLED' AND ${inPeriod(q, S`x."admittedAt"`)} ${stays(q)}`;
    return q.by === "list"
      ? S`SELECT x."admittedAt" AS "at", x."number", v."visitNumber" AS "visit", v."id" AS "visitId", ${PATIENT}, x."kind"::text, d."name" AS "department", u."name" AS "doctor", x."status"::text ${rows} JOIN visit v ON v."id" = x."visitId" ${joinPatient(S`x."patientId"`)} ${where}`
      : S`SELECT ${{ day: dayOf(q, S`x."admittedAt"`), department: S`d."name"`, doctor: S`u."name"` }[q.by]!} AS "label", ${{ day: S`NULL::uuid`, department: S`d."id"`, doctor: S`u."id"` }[q.by]!} AS "id", count(*) AS "admitted",
          count(*) FILTER (WHERE x."kind" = 'PLANNED') AS "planned", count(*) FILTER (WHERE x."kind" = 'EMERGENCY') AS "emergency", count(*) FILTER (WHERE x."kind" = 'DAY_CARE') AS "dayCare" ${rows} ${where} GROUP BY 1, 2`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1, 2"),
};

const LEFT = { list: "One by one", outcome: "How they left", department: "Department", doctor: "Doctor", day: "Day" };
const BILLING: Pick<Column, "needs"> = { needs: ["billing", "read"] };
const discharges: Report = {
  key: "discharges", title: "Discharges and length of stay", group: "In-patients", who: WHO.beds, filters: ["dates", "department", "doctor"], about: "Patients who left in the period, how they left, days stayed and amounts.",
  by: LEFT,
  columns: (by) => [
    ...(by === "list" ? [time("at", "Left"), text("number", "Admission"), { ...ACCOUNT, ...BILLING }, ...PERSON, text("department", "Department"), text("doctor", "Doctor"), text("outcome", "How they left"), number("days", "Days stayed")]
      : [labelled(LEFT)(by), count("discharges", "Discharges"), number("days", "Average days"), number("longest", "Longest")]),
    { ...money("charged", "Charged"), ...BILLING }, { ...money("paid", "Paid"), ...BILLING }, { ...money("owed", "Owed"), ...BILLING },
  ],
  sql: (q) => {
    const rows = S`SELECT x.*, a."number" AS "account", d."name" AS "department", u."name" AS "doctor", extract(epoch FROM x."dischargedAt" - x."admittedAt") / 86400 AS "days", c."charged", y."paid"
      FROM admission x JOIN patient_account a ON a."id" = x."accountId" JOIN department d ON d."id" = x."departmentId" JOIN "user" u ON u."id" = x."mainDoctorId"
        CROSS JOIN LATERAL (SELECT coalesce(sum("total"), 0) AS "charged" FROM charge WHERE "accountId" = x."accountId") c
        CROSS JOIN LATERAL (SELECT coalesce(sum(CASE WHEN "kind" = 'REFUND' THEN -"amount" ELSE "amount" END), 0) AS "paid" FROM payment WHERE "accountId" = x."accountId") y
      WHERE x."branchId" = ${q.branchId}::uuid AND x."status" = 'DISCHARGED' AND ${inPeriod(q, S`x."dischargedAt"`)} ${stays(q)}`;
    return q.by === "list"
      ? S`SELECT x."dischargedAt" AS "at", x."number", x."account", x."accountId", ${PATIENT}, x."department", x."doctor", x."outcome"::text, round(x."days", 1) AS "days", x."charged", x."paid", x."charged" - x."paid" AS "owed" FROM (${rows}) x ${joinPatient(S`x."patientId"`)}`
      : S`SELECT ${{ outcome: S`x."outcome"::text`, department: S`x."department"`, doctor: S`x."doctor"`, day: dayOf(q, S`x."dischargedAt"`) }[q.by]!} AS "label", ${{ outcome: S`NULL::uuid`, department: S`x."departmentId"`, doctor: S`x."mainDoctorId"`, day: S`NULL::uuid` }[q.by]!} AS "id",
          count(*) AS "discharges", round(avg(x."days"), 1) AS "days", round(max(x."days"), 1) AS "longest", sum(x."charged") AS "charged", sum(x."paid") AS "paid", sum(x."charged" - x."paid") AS "owed" FROM (${rows}) x GROUP BY 1, 2`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1, 2"),
};

const occupancy: Report = {
  key: "occupancy", title: "Beds in use, by day", group: "In-patients", who: WHO.beds, filters: ["dates"],
  about: "Patients in a bed at the end of each day (today: now), against the beds in service today that existed then.",
  columns: [date("day", "Day"), number("beds", "Beds"), number("occupied", "In use"), number("percent", "In use %")],
  sql: (q) => S`SELECT t."day", b."beds", s."occupied", CASE WHEN b."beds" > 0 THEN round(100.0 * s."occupied" / b."beds", 1) END AS "percent"
    FROM (SELECT g::date AS "day", least((g::date + 1)::timestamp AT TIME ZONE ${q.tz}, now()) AS "at" FROM generate_series(${q.fromDay}::date, least(${q.toDay}::date, ${q.today}::date), interval '1 day') g) t
      CROSS JOIN LATERAL (SELECT count(*) AS "beds" FROM bed JOIN location l ON l."id" = bed."locationId" AND l."isActive" WHERE bed."branchId" = ${q.branchId}::uuid AND bed."isActive" AND bed."createdAt" <= t."at") b
      CROSS JOIN LATERAL (SELECT count(*) AS "occupied" FROM bed_stay s JOIN bed ON bed."id" = s."bedId" WHERE bed."branchId" = ${q.branchId}::uuid AND s."fromAt" <= t."at" AND (s."toAt" IS NULL OR s."toAt" > t."at")) s`,
};

// ───── Laboratory and radiology ─────

const TESTS = { service: "Test", department: "Asked by department", doctor: "Asked by doctor", payer: "Payer", day: "Day" };
const tests = (module: "laboratory" | "radiology", title: string, noun: string): Report => ({
  key: `tests-${module}`, title, group: "Laboratory and radiology", who: WHO.tests, filters: ["dates", "asking", "doctor", "payer"], about: `${noun} asked for in the period.`,
  by: { ...TESTS, service: noun.replace(/s$/, "") },
  columns: (by) => [labelled({ ...TESTS, service: noun.replace(/s$/, "") })(by), count("asked", "Asked for"), count("finished", "Finished"), count("cancelled", "Cancelled"), count("open", "Not finished"), { ...money("amount", "Amount"), ...BILLING }],
  sql: (q) => S`SELECT ${{ service: S`v."name"`, department: S`d."name"`, doctor: S`u."name"`, payer: S`coalesce(p."name", 'Patient pays')`, day: dayOf(q, S`r."createdAt"`) }[q.by]!} AS "label",
      ${{ service: S`v."id"`, department: S`d."id"`, doctor: S`u."id"`, payer: S`p."id"`, day: S`NULL::uuid` }[q.by]!} AS "id", count(*) AS "asked", count(*) FILTER (WHERE r."status" = 'COMPLETED') AS "finished",
      count(*) FILTER (WHERE r."status" = 'CANCELLED') AS "cancelled", count(*) FILTER (WHERE r."status" IN ('ROUTED', 'UNROUTED')) AS "open", coalesce(sum(c."total" + coalesce(b."back", 0)), 0) AS "amount"
    FROM service_request r JOIN service v ON v."id" = r."serviceId" JOIN module m ON m."id" = v."moduleId" JOIN department d ON d."id" = r."sourceDepartmentId" JOIN "user" u ON u."id" = coalesce(r."orderedById", r."requestedById")
      LEFT JOIN charge c ON c."sourceType" = 'service_request' AND c."sourceId" = r."id" AND c."reversesId" IS NULL
      LEFT JOIN LATERAL (SELECT sum("total") AS "back" FROM charge WHERE "reversesId" = c."id") b ON true LEFT JOIN payer p ON p."id" = c."payerId"
    WHERE m."code" = ${module} AND r."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`r."createdAt"`)} ${requestWithin(q, S`r."id"`)}
      ${is(S`r."sourceDepartmentId"`, q.departmentId)} ${is(S`coalesce(r."orderedById", r."requestedById")`, q.doctorId)} ${is(S`c."payerId"`, q.payerId)}
    GROUP BY 1, 2`,
  order: "1, 2",
});

/** When each order's report was first signed, and whether it held a critical value. */
const REPORTED = (q: Query) => S`
  SELECT r."serviceRequestId", min(v."signedAt") AS "signedAt", bool_or(EXISTS (SELECT 1 FROM test_result t WHERE t."recordVersionId" = v."id" AND t."flag" IN ('CRITICAL_LOW', 'CRITICAL_HIGH'))) AS "critical"
  FROM clinical_record r JOIN clinical_record_version v ON v."recordId" = r."id" AND v."status" = 'SIGNED'
  WHERE r."branchId" = ${q.branchId}::uuid AND r."type" IN ('LAB_REPORT', 'RADIOLOGY_REPORT') AND r."serviceRequestId" IS NOT NULL GROUP BY 1`;

const turnaround: Report = {
  key: "turnaround", title: "Time taken to report", group: "Laboratory and radiology", who: WHO.tests, filters: ["dates"], about: "From asking to the first signed report, for reports signed in the period. Nine in ten were ready within the last figure.",
  by: { laboratory: "Laboratory", radiology: "Radiology" },
  columns: [text("service", "Test"), count("reports", "Reports"), number("target", "Target (minutes)"), number("average", "Average (minutes)"), number("middle", "Middle (minutes)"), number("most", "Nine in ten within"), number("late", "Later than target"), number("sample", "From sample received (minutes)")],
  sql: (q) => S`SELECT v."name" AS "service", v."id", count(*) AS "reports", v."defaultTurnaroundMinutes" AS "target", ${average(S`t."taken"`)} AS "average",
      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY t."taken")::numeric, 0) AS "middle", round(percentile_cont(0.9) WITHIN GROUP (ORDER BY t."taken")::numeric, 0) AS "most",
      count(*) FILTER (WHERE t."taken" > v."defaultTurnaroundMinutes") AS "late", ${average(minutes(S`s."receivedAt"`, S`x."signedAt"`))} AS "sample"
    FROM (${REPORTED(q)}) x JOIN service_request r ON r."id" = x."serviceRequestId" JOIN service v ON v."id" = r."serviceId" JOIN module m ON m."id" = v."moduleId"
      CROSS JOIN LATERAL (SELECT ${minutes(S`r."createdAt"`, S`x."signedAt"`)} AS "taken") t
      LEFT JOIN LATERAL (SELECT min(s."receivedAt") AS "receivedAt" FROM sample_request l JOIN sample s ON s."id" = l."sampleId" WHERE l."serviceRequestId" = r."id" AND s."status" = 'RECEIVED') s ON true
    WHERE m."code" = ${q.by} AND ${inPeriod(q, S`x."signedAt"`)} ${requestWithin(q, S`r."id"`)} GROUP BY v."id", v."name", v."defaultTurnaroundMinutes"`,
};

const rejected: Report = {
  key: "rejected-samples", title: "Rejected samples", group: "Laboratory and radiology", who: WHO.tests, filters: ["dates"], about: "Samples taken in the period that the laboratory refused.",
  columns: [time("at", "Taken"), text("number", "Sample"), text("sampleType", "Kind"), text("tests", "Tests"), text("collector", "Taken by"), text("reason", "Why refused"), text("again", "New sample")],
  sql: (q) => S`SELECT s."createdAt" AS "at", s."number", s."sampleType", t."tests", u."name" AS "collector", s."rejectReason" AS "reason", (SELECT string_agg(n."number", ', ') FROM sample n WHERE n."replacesId" = s."id") AS "again"
    FROM sample s JOIN "user" u ON u."id" = s."collectedById"
      LEFT JOIN LATERAL (SELECT string_agg(v."name", ', ' ORDER BY v."name") AS "tests" FROM sample_request l JOIN service_request r ON r."id" = l."serviceRequestId" JOIN service v ON v."id" = r."serviceId" WHERE l."sampleId" = s."id") t ON true
    WHERE s."status" = 'REJECTED' AND s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`s."createdAt"`)}
      ${q.departments ? S`AND EXISTS (SELECT 1 FROM sample_request l JOIN work_item w ON w."requestId" = l."serviceRequestId" WHERE l."sampleId" = s."id" AND w."destinationDepartmentId" = ANY(${q.departments}::uuid[]))` : NONE}`,
  order: "1 DESC, 2",
};

const critical: Report = {
  key: "critical-results", title: "Critical results and who was told", group: "Laboratory and radiology", who: WHO.tests, filters: ["dates"], about: "Reports with a critical value, and the minutes from signing until someone was told.",
  columns: [time("signedAt", "Signed"), text("number", "Request"), text("service", "Test"), text("told", "Told"), text("toldName", "Who was told"), time("toldAt", "Told at"), number("delay", "Minutes"), text("readBack", "Read back")],
  sql: (q) => S`WITH reported AS (${REPORTED(q)})
    SELECT x."signedAt", r."number", r."id", v."name" AS "service", CASE WHEN n."toldAt" IS NULL THEN 'Not told' ELSE 'Told' END AS "told", n."toldName", n."toldAt",
      round(greatest(${minutes(S`x."signedAt"`, S`n."toldAt"`)}, 0), 0) AS "delay", CASE n."readBack" WHEN true THEN 'Yes' WHEN false THEN 'No' END AS "readBack"
    FROM (SELECT "serviceRequestId" FROM reported WHERE "critical" AND ${inPeriod(q, S`"signedAt"`)} UNION SELECT "serviceRequestId" FROM critical_notice WHERE ${inPeriod(q, S`"toldAt"`)}) k
      JOIN service_request r ON r."id" = k."serviceRequestId" JOIN service v ON v."id" = r."serviceId" LEFT JOIN reported x ON x."serviceRequestId" = r."id"
      LEFT JOIN LATERAL (SELECT * FROM critical_notice c WHERE c."serviceRequestId" = r."id" ORDER BY c."toldAt" LIMIT 1) n ON true
    WHERE r."branchId" = ${q.branchId}::uuid ${requestWithin(q, S`r."id"`)}`,
  order: "1 DESC NULLS LAST, 2",
};

// ───── Theatre ─────

const BOOKINGS = (q: Query) => S`b."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`b."scheduledStart"`)} ${within(q, S`b."departmentId"`)} ${is(S`b."departmentId"`, q.departmentId)}`;
const PROCEDURES = S`(SELECT string_agg(v."name" || CASE s."side" WHEN 'LEFT' THEN ', left side' WHEN 'RIGHT' THEN ', right side' WHEN 'BOTH' THEN ', both sides' ELSE '' END, '; ' ORDER BY v."name") FROM surgery_booking_procedure s JOIN surgery g ON g."id" = s."surgeryId" JOIN service v ON v."id" = g."serviceId" WHERE s."bookingId" = b."id")`;
const SURGEON = S`(SELECT string_agg(u."name", ', ' ORDER BY u."name") FROM surgery_team_member t JOIN "user" u ON u."id" = t."userId" WHERE t."bookingId" = b."id" AND t."role" ILIKE 'surgeon%')`;
const HOURS = (from: Sql, to: Sql) => S`extract(epoch FROM ${to} - ${from}) / 3600`;

const surgeries: Report = {
  key: "surgeries", title: "Theatre list", group: "Theatre", who: WHO.manage, filters: ["dates", "department"], about: "Surgeries planned in the period, and those moved or cancelled.",
  by: { all: "All", changed: "Moved or cancelled", returned: "Returned to theatre" },
  columns: [time("at", "Planned"), text("number", "Booking"), text("theatre", "Theatre"), ...PERSON, text("procedures", "Surgery"), text("surgeon", "Surgeon"), text("status", "Status"), number("hours", "Hours used"), number("moved", "Times moved"), text("reason", "Reason for the change")],
  sql: (q) => S`SELECT b."scheduledStart" AS "at", b."number", l."name" AS "theatre", ${PATIENT}, ${PROCEDURES} AS "procedures", ${SURGEON} AS "surgeon", b."status"::text, round(${HOURS(S`b."startedAt"`, S`b."finishedAt"`)}, 1) AS "hours", b."timesMoved" AS "moved", b."changeReason" AS "reason"
    FROM surgery_booking b JOIN location l ON l."id" = b."theatreId" ${joinPatient(S`b."patientId"`)}
    WHERE ${BOOKINGS(q)} ${{ all: NONE, changed: S`AND (b."timesMoved" > 0 OR b."status" = 'CANCELLED')`, returned: S`AND b."isReturnToTheatre"` }[q.by]!}`,
};

const theatreHours: Report = {
  key: "theatre-hours", title: "Theatre hours used", group: "Theatre", who: WHO.manage, filters: ["dates", "department"], about: "Hours booked and hours really used.",
  by: { theatre: "Theatre", department: "Department", day: "Day" },
  columns: (by) => [labelled({ theatre: "Theatre", department: "Department", day: "Day" })(by), count("booked", "Surgeries"), count("done", "Done"), count("cancelled", "Cancelled"), count("moved", "Moved"), count("bookedHours", "Hours booked"), count("usedHours", "Hours used")],
  sql: (q) => S`SELECT ${{ theatre: S`l."name"`, department: S`d."name"`, day: dayOf(q, S`b."scheduledStart"`) }[q.by]!} AS "label", ${{ theatre: S`l."id"`, department: S`d."id"`, day: S`NULL::uuid` }[q.by]!} AS "id", count(*) AS "booked",
      count(*) FILTER (WHERE b."finishedAt" IS NOT NULL) AS "done", count(*) FILTER (WHERE b."status" = 'CANCELLED') AS "cancelled", count(*) FILTER (WHERE b."timesMoved" > 0) AS "moved",
      round(coalesce(sum(${HOURS(S`b."scheduledStart"`, S`b."scheduledEnd"`)}) FILTER (WHERE b."status" <> 'CANCELLED'), 0), 1) AS "bookedHours", round(coalesce(sum(${HOURS(S`b."startedAt"`, S`b."finishedAt"`)}), 0), 1) AS "usedHours"
    FROM surgery_booking b JOIN location l ON l."id" = b."theatreId" JOIN department d ON d."id" = b."departmentId" WHERE ${BOOKINGS(q)} GROUP BY 1, 2`,
  order: "1, 2",
};

const packageProfit: Report = {
  key: "package-profit", title: "Package profit", group: "Theatre", who: WHO.money, filters: ["dates"], about: "The package's price, before tax, less what was used within it. For packages started in the period.",
  columns: [time("at", "Started"), ACCOUNT, ...PERSON, text("package", "Package"), money("price", "Price"), money("used", "Used within it"), money("profit", "Profit")],
  sql: (q) => S`SELECT x."at", a."number" AS "account", k."id", a."id" AS "accountId", ${PATIENT}, k."name" AS "package", c."price", y."used", c."price" - y."used" AS "profit"
    FROM (SELECT "accountId", "packageId", min("startsAt") AS "at", array_agg("id") AS "ids" FROM patient_package WHERE "cancelledAt" IS NULL GROUP BY 1, 2) x
      JOIN patient_account a ON a."id" = x."accountId" JOIN package k ON k."id" = x."packageId" ${joinPatient(S`a."patientId"`)}
      CROSS JOIN LATERAL (SELECT coalesce(sum(c."total" - c."taxAmount"), 0) AS "price" FROM charge c WHERE c."accountId" = a."id" AND c."kind" = 'PACKAGE' AND c."packageId" = k."id") c
      CROSS JOIN LATERAL (SELECT coalesce(sum(c."coveredAmount"), 0) AS "used" FROM charge c WHERE c."accountId" = a."id" AND c."patientPackageId" = ANY(x."ids")) y
    WHERE a."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`x."at"`)}`,
};

// ───── Medical records ─────

const diagnoses: Report = {
  key: "diagnoses", title: "Diagnoses by code", group: "Medical records", who: WHO.manage, filters: ["dates", "department"], about: "How many patients had each diagnosis recorded in the period. Totals only.",
  columns: [text("code", "ICD code"), text("description", "Diagnosis"), count("recorded", "Times recorded"), number("patients", "Patients"), count("final", "Final"), count("provisional", "Provisional")],
  sql: (q) => S`SELECT coalesce(g."icdCode", 'No code') AS "code", coalesce(k."description", CASE WHEN g."icdCode" IS NULL THEN 'Written without a code' ELSE 'Code not in the list' END) AS "description", count(*) AS "recorded", count(DISTINCT g."patientId") AS "patients",
      count(*) FILTER (WHERE g."kind" = 'FINAL') AS "final", count(*) FILTER (WHERE g."kind" = 'PROVISIONAL') AS "provisional"
    FROM diagnosis g JOIN visit v ON v."id" = g."visitId" LEFT JOIN encounter e ON e."id" = g."encounterId" LEFT JOIN admission x ON x."id" = g."admissionId" LEFT JOIN diagnosis_code k ON k."code" = g."icdCode"
    WHERE g."status" = 'ACTIVE' AND v."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`g."createdAt"`)}
      ${within(q, S`coalesce(e."departmentId", x."departmentId", v."departmentId")`)} ${is(S`coalesce(e."departmentId", x."departmentId", v."departmentId")`, q.departmentId)}
    GROUP BY 1, 2`,
  order: `"recorded" DESC, 1, 2`,
};

const birthsAndDeaths: Report = {
  key: "births-deaths", title: "Births and deaths", group: "Medical records", who: WHO.hospital, filters: ["dates"], about: "Deaths are discharges recorded as died. A birth is a baby's record with a diagnosis code starting Z38.",
  by: { deaths: "Deaths", births: "Births" },
  columns: (by) => [time("at", by === "deaths" ? "Died" : "Recorded"), VISIT, ...PERSON, text("department", "Department"), text("doctor", "Doctor"), text("detail", by === "deaths" ? "Cause" : "Code")],
  sql: (q) => q.by === "deaths"
    ? S`SELECT x."dischargedAt" AS "at", v."visitNumber" AS "visit", x."id", v."id" AS "visitId", ${PATIENT}, d."name" AS "department", u."name" AS "doctor", x."causeOfDeath" AS "detail"
        FROM admission x JOIN visit v ON v."id" = x."visitId" JOIN department d ON d."id" = x."departmentId" JOIN "user" u ON u."id" = x."mainDoctorId" ${joinPatient(S`x."patientId"`)}
        WHERE x."outcome" = 'DIED' AND x."status" = 'DISCHARGED' AND x."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`x."dischargedAt"`)}`
    : S`SELECT min(g."createdAt") AS "at", v."visitNumber" AS "visit", g."patientId" AS "id", v."id" AS "visitId", ${PATIENT}, max(d."name") AS "department", max(u."name") AS "doctor", max(g."icdCode") AS "detail"
        FROM diagnosis g JOIN visit v ON v."id" = g."visitId" LEFT JOIN department d ON d."id" = v."departmentId" LEFT JOIN "user" u ON u."id" = g."recordedById" ${joinPatient(S`g."patientId"`)}
        WHERE g."icdCode" LIKE 'Z38%' AND g."status" = 'ACTIVE' AND v."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`g."createdAt"`)} GROUP BY v."id", v."visitNumber", g."patientId", p."id"`,
  order: "1 DESC, 2, 3",
};

const medicoLegal: Report = {
  key: "medico-legal", title: "Medico-legal register", group: "Medical records", who: WHO.hospital, filters: ["dates"], about: "Cases registered in the period. Injuries stay in the case itself.",
  columns: [time("at", "Registered"), text("number", "Number"), VISIT, ...PERSON, text("station", "Police station"), text("police", "Police number"), text("broughtBy", "Brought by"), time("informedAt", "Police told")],
  sql: (q) => S`SELECT c."createdAt" AS "at", c."number", v."visitNumber" AS "visit", v."id" AS "visitId", ${PATIENT}, c."policeStation" AS "station", c."policeNumber" AS "police", c."broughtBy", c."informedAt"
    FROM medico_legal_case c JOIN visit v ON v."id" = c."visitId" ${joinPatient(S`c."patientId"`)} WHERE c."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`c."createdAt"`)}`,
  order: "1 DESC, 2",
};

const incidents: Report = {
  key: "incidents", title: "Incidents", group: "Medical records", who: WHO.manage, filters: ["dates", "department"], about: "Falls, medicine errors and other incidents by when they happened.",
  by: { list: "One by one", kind: "Kind", department: "Department" },
  columns: (by) => by === "list" ? [time("at", "Happened"), text("number", "Number"), text("kind", "Kind"), text("severity", "How serious"), text("department", "Department"), text("reviewed", "Reviewed")]
    : [labelled({ kind: "Kind", department: "Department" })(by), count("incidents", "Incidents"), count("open", "Not reviewed yet")],
  sql: (q) => {
    const rows = S`FROM incident i LEFT JOIN department d ON d."id" = i."departmentId" WHERE i."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`i."occurredAt"`)} ${within(q, S`i."departmentId"`)} ${is(S`i."departmentId"`, q.departmentId)}`;
    return q.by === "list"
      ? S`SELECT i."occurredAt" AS "at", i."number", i."id", i."kind"::text, i."severity", d."name" AS "department", CASE WHEN i."reviewedAt" IS NULL THEN 'Not yet' ELSE 'Yes' END AS "reviewed" ${rows}`
      : S`SELECT ${q.by === "kind" ? S`i."kind"::text` : S`coalesce(d."name", 'No department')`} AS "label", count(*) AS "incidents", count(*) FILTER (WHERE i."reviewedAt" IS NULL) AS "open" ${rows} GROUP BY 1`;
  },
  order: (by) => (by === "list" ? "1 DESC, 2" : "1"),
};

export const outpatientReports = [outpatients, outpatientList];
export const inpatientReports = [inHospital, admissions, discharges, occupancy];
export const diagnosticReports = [tests("laboratory", "Laboratory tests", "Tests"), tests("radiology", "Radiology scans", "Scans"), turnaround, rejected, critical];
export const theatreReports = [surgeries, theatreHours, packageProfit];
export const recordReports = [diagnoses, birthsAndDeaths, medicoLegal, incidents];

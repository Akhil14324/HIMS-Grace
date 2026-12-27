/** The discharge summary: what the records already say, what the doctor adds, and the medicines to take home. */
import "server-only";

import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { announce } from "@/modules/events/service";
import { admissionInReach } from "@/modules/inpatient/service";
import { readFields } from "@/modules/nursing/policy";
import { auditOf, clinicalAdmission, isDoctorAt, requireDoctorOf } from "@/modules/nursing/service";
import { issueTakeHome, takeDraft, type HomeLine, type Tx } from "@/modules/nursing/seams";
import { currentOf, recordFor, saveDraft, signDraft, type Content } from "@/modules/records/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

import { DECISION_LABEL, localTime, NOT_AFTER_DEATH, OUTCOME_LABEL, SUMMARY_FIELDS, URGENT_HELP, type EarlierMedicine } from "./policy";

type AdmissionRow = Awaited<ReturnType<typeof admissionInReach>>;

export interface SummaryContent {
  /** The typed fields of SUMMARY_FIELDS by name. */
  fields: Record<string, string>;
  outcome: string;
  causeOfDeath: string;
  /** Local date and time. */
  diedAt: string;
  /** Signed reports the doctor chose, as they were. */
  results: Report[];
  earlier: EarlierMedicine[];
  takeHome: HomeLine[];
  /** Ticked when the patient takes nothing home. */
  noMedicines: boolean;
}
export interface Report { id: string; title: string; day: string; text: string }

/** A signed report in one line: each value with its unit and flag, or the radiologist's words. */
async function reportsOf(a: AdmissionRow): Promise<Report[]> {
  const rows = await getDb().clinicalRecord.findMany({
    where: { visitId: a.visitId, type: { in: ["LAB_REPORT", "RADIOLOGY_REPORT"] }, clinicalRecordVersions: { some: { status: "SIGNED" } } }, orderBy: { createdAt: "asc" }, take: 100,
    select: { id: true, serviceRequest: { select: { service: { select: { name: true } } } }, clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1, select: {
      content: true, signedAt: true, testResults: { select: { value: true, unit: true, flag: true, parameter: { select: { name: true } } } },
    } } },
  });
  return rows.map((r) => {
    const [v] = r.clinicalRecordVersions;
    const content = v.content as Record<string, unknown>;
    const words = ["impression", "conclusion", "findings", "text"].map((k) => content[k]).find((x): x is string => typeof x === "string" && !!x.trim());
    return {
      id: r.id, title: r.serviceRequest?.service.name ?? "Report", day: localParts(v.signedAt!, a.branch.timezone).date,
      text: (v.testResults.length ? v.testResults.map((t) => `${t.parameter.name} ${t.value}${t.unit ? ` ${t.unit}` : ""}${t.flag === "NORMAL" ? "" : ` (${t.flag.toLowerCase().replaceAll("_", " ")})`}`).join(", ") : words ?? "See the report").slice(0, 1500),
    };
  });
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** What the records say already. The doctor can change all of it. */
async function prefill(a: AdmissionRow, reports: Report[]): Promise<SummaryContent> {
  const db = getDb();
  const [stay, assessment, diagnoses, operations, given, current, before] = await Promise.all([
    db.admission.findUniqueOrThrow({ where: { id: a.id }, select: { diagnosis: true } }),
    db.clinicalRecordVersion.findFirst({ where: { status: "SIGNED", record: { admissionId: a.id, type: "MEDICAL_ASSESSMENT" } }, orderBy: { number: "desc" }, select: { content: true } }),
    db.diagnosis.findMany({ where: { visitId: a.visitId, status: "ACTIVE" }, orderBy: [{ kind: "desc" }, { rank: "asc" }], take: 10 }),
    db.surgeryBooking.findMany({
      where: { visitId: a.visitId, status: "COMPLETED" }, orderBy: { scheduledStart: "asc" },
      select: { scheduledStart: true, surgeryBookingProcedures: { select: { surgery: { select: { service: { select: { name: true } } } } } },
        clinicalRecords: { where: { type: "THEATRE_NOTE" }, take: 1, select: { clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1, select: { content: true } } } } },
    }),
    db.medicineAdministration.findMany({ where: { admissionId: a.id, status: "GIVEN" }, distinct: ["prescriptionLineId"], select: { prescriptionLine: { select: { medicineName: true } } }, take: 100 }),
    db.prescriptionLine.findMany({ where: { stoppedAt: null, prescription: { admissionId: a.id, status: "ISSUED" } }, orderBy: [{ prescription: { issuedAt: "asc" } }, { rank: "asc" }] }),
    db.patientCondition.findMany({ where: { kind: "MEDICINE", status: "ACTIVE", patient: { OR: [{ id: a.patientId }, { mergedIntoId: a.patientId }] } }, orderBy: { createdAt: "asc" }, select: { description: true } }),
  ]);
  const first = (assessment?.content ?? {}) as Record<string, string>;
  const finals = diagnoses.filter((d) => d.kind === "FINAL");
  const chosen = finals.length ? finals : diagnoses;
  const names = [...new Set(given.map((g) => g.prescriptionLine.medicineName))];
  return {
    fields: {
      reason: [first.complaint, !first.complaint && stay.diagnosis].filter(Boolean).join("\n"),
      history: [first.history, first.examination].filter(Boolean).join("\n"), findings: "",
      diagnosis: chosen.map((d) => d.description).join("; ") || first.diagnosis || s(stay.diagnosis), icdCode: chosen.map((d) => d.icdCode).filter(Boolean).join(", "),
      procedures: operations.map((o) => {
        const note = o.clinicalRecords[0]?.clinicalRecordVersions[0]?.content as Record<string, unknown> | undefined;
        const done = typeof note?.procedure === "string" ? note.procedure : o.surgeryBookingProcedures.map((p) => p.surgery.service.name).join(", ");
        return `${localParts(o.scheduledStart, a.branch.timezone).date}: ${done}${typeof note?.findings === "string" ? `. Findings: ${note.findings}` : ""}`;
      }).join("\n"),
      course: "", treatment: names.length ? `Medicines given: ${names.join(", ")}.` : "", condition: "", advice: "", diet: "", review: "", urgentHelp: URGENT_HELP, delivery: "",
    },
    outcome: "", causeOfDeath: "", diedAt: "", results: reports, noMedicines: false,
    earlier: before.map((b) => ({ name: b.description, decision: "", note: "" })),
    takeHome: current.map((l) => ({
      itemId: s(l.itemId), medicineName: l.medicineName, genericName: s(l.genericName), dose: s(l.doseQuantity), doseUnit: l.doseUnit, route: l.route, morning: s(l.morning), afternoon: s(l.afternoon),
      evening: s(l.evening), night: s(l.night), everyHours: l.whenNeeded ? "" : s(l.everyHours), days: "", food: l.foodTiming, instructions: s(l.instructions), overrideReason: s(l.overrideReason),
    })),
  };
}

/** For the form: the draft, else the signed one to correct, else what the records say. */
export async function summaryForm(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  await requireDoctorOf(actor, a);
  const record = await getDb().clinicalRecord.findFirst({ where: { admissionId: a.id, type: "DISCHARGE_SUMMARY" }, select: { id: true } });
  const versions = record ? await currentOf(record.id) : { signed: null, draft: null };
  const reports = await reportsOf(a);
  const [choices, content] = await Promise.all([
    Promise.all([settingOf("clinical.routes", { branchId: a.branchId }), settingOf("clinical.doseUnits", { branchId: a.branchId })]),
    ((versions.draft ?? versions.signed)?.content as unknown as SummaryContent | undefined) ?? prefill(a, reports),
  ]);
  return { admission: a, content, reports, routes: choices[0], units: choices[1], version: versions.draft?.version ?? 0, correcting: !!versions.signed, reason: versions.draft?.reason ?? "", signedAt: versions.signed?.signedAt ?? null };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60) as Record<string, unknown>[] : []);
const HOME_KEYS = ["itemId", "medicineName", "genericName", "dose", "doseUnit", "route", "morning", "afternoon", "evening", "night", "everyHours", "days", "food", "instructions", "overrideReason"] as const;

/** Nothing arrives unchecked: the form sends JSON because the number of rows changes. */
function readSummary(typed: unknown, reports: Report[], signing: boolean): SummaryContent {
  const input = (typed ?? {}) as Record<string, unknown>;
  const given = (input.fields ?? {}) as Record<string, unknown>;
  const died = input.outcome === "DIED";
  const fields = SUMMARY_FIELDS.map((f) => ({ ...f, required: "required" in f && !(died && NOT_AFTER_DEATH.includes(f.name)) }));
  const read = readFields(fields, (name) => (typeof given[name] === "string" ? given[name] : ""), signing);
  if ("problem" in read) throw new Invalid(read.problem);
  const outcome = typeof input.outcome === "string" && Object.hasOwn(OUTCOME_LABEL, input.outcome) ? input.outcome : "";
  const wanted = new Set(list(input.results).map((r) => r.id));
  const content: SummaryContent = {
    fields: read.content, outcome, causeOfDeath: died ? text(input.causeOfDeath, 500) : "", diedAt: died ? text(input.diedAt, 16) : "", results: reports.filter((r) => wanted.has(r.id)),
    earlier: list(input.earlier).filter((e) => text(e.name, 300)).map((e) => ({ name: text(e.name, 300), decision: Object.hasOwn(DECISION_LABEL, s(e.decision)) ? e.decision as EarlierMedicine["decision"] : "", note: text(e.note, 300) })),
    takeHome: died ? [] : list(input.takeHome).filter((l) => text(l.medicineName, 120)).map((l) => Object.fromEntries(HOME_KEYS.map((k) => [k, text(l[k], 300)])) as unknown as HomeLine),
    noMedicines: input.noMedicines === true,
  };
  if (!signing) return content;
  if (!outcome) throw new Invalid("Choose how the patient left.");
  if (died) {
    if (!content.causeOfDeath) throw new Invalid("Write the cause of death.");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(content.diedAt)) throw new Invalid("Enter when the patient died.");
    return content;
  }
  const undecided = content.earlier.find((e) => !e.decision);
  if (undecided) throw new Invalid(`${undecided.name}: say whether to keep, stop or change it.`);
  const unexplained = content.earlier.find((e) => e.decision === "CHANGE" && !e.note);
  if (unexplained) throw new Invalid(`${unexplained.name}: write what changes.`);
  if (!content.takeHome.length && !content.noMedicines) throw new Invalid('Add the medicines to take home, or tick "No medicines to take home".');
  if (content.takeHome.length && content.noMedicines) throw new Invalid('Remove the medicines, or untick "No medicines to take home".');
  return content;
}

/**
 * Saves a draft any doctor of the patient may go on with, or signs it. Signing issues the medicines to
 * take home and records the final diagnosis. A signed summary is corrected with a reason, also after
 * the patient has left; how the patient left can then no longer change.
 */
export async function saveSummary(actor: Actor, admissionId: string, input: { content: unknown; version: number; sign: boolean; reason?: string }) {
  const a = await clinicalAdmission(actor, admissionId);
  await requireDoctorOf(actor, a);
  if (a.status === "CANCELLED") throw new Invalid("This admission was cancelled.");
  const content = readSummary(input.content, await reportsOf(a), input.sign);
  if (input.sign && content.diedAt) {
    const at = localTime(content.diedAt, a.branch.timezone);
    if (!(at >= a.admittedAt && at.getTime() <= Date.now() + 60_000)) throw new Invalid("The time of death must be within this stay, and not in the future.");
  }
  return getDb().$transaction(async (tx) => {
    const now = await tx.admission.findUniqueOrThrow({ where: { id: a.id }, select: { status: true, outcome: true, encounterId: true } });
    if (now.status === "DISCHARGED" && content.outcome !== now.outcome) throw new Invalid("The patient has left, so how they left cannot be changed. An administrator can undo the discharge on the same day.");
    const record = await recordFor(tx, actor.userId, { type: "DISCHARGE_SUMMARY", patientId: a.patientId, visitId: a.visitId, branchId: a.branchId, encounterId: now.encounterId, admissionId: a.id, departmentId: a.departmentId });
    await takeDraft(tx, actor.userId, record.id);
    const draft = await saveDraft(tx, actor.userId, record.id, { content: content as unknown as Content, version: input.version, reason: input.reason });
    if (input.sign) {
      const signed = await signDraft(tx, actor.userId, record.id, draft.version);
      if (content.outcome !== "DIED") await issueTakeHome(tx, actor, { ...a, encounterId: now.encounterId }, content.takeHome, input.reason);
      await finalDiagnosis(tx, actor, a, content);
      await tx.dischargeClearance.upsert({
        where: { admissionId_step: { admissionId: a.id, step: "SUMMARY" } }, update: { doneAt: signed.signedAt, doneById: actor.userId },
        create: { admissionId: a.id, step: "SUMMARY", doneAt: signed.signedAt, doneById: actor.userId, createdById: actor.userId },
      });
    }
    await auditOf(tx, actor, input.sign ? "record.signed" : "record.draft_saved", "clinical_record", record.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return record;
  });
}

/** One final diagnosis for the stay, for reports. The consultation module keeps those of out-patients. */
async function finalDiagnosis(tx: Tx, actor: Actor, a: AdmissionRow, { fields }: SummaryContent) {
  const data = { description: fields.diagnosis.slice(0, 300), icdCode: fields.icdCode?.slice(0, 40) || null };
  const same = await tx.diagnosis.findFirst({ where: { admissionId: a.id, kind: "FINAL", status: "ACTIVE", ...data } });
  if (same) return;
  await tx.diagnosis.updateMany({ where: { admissionId: a.id, kind: "FINAL", status: "ACTIVE" }, data: { status: "ENTERED_IN_ERROR" } });
  await tx.diagnosis.create({ data: { ...data, kind: "FINAL", patientId: a.patientId, visitId: a.visitId, admissionId: a.id, recordedById: actor.userId, createdById: actor.userId } });
}

/** For paper: the signed summary, or the draft marked provisional. */
export async function summaryForPrint(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const record = await getDb().clinicalRecord.findFirst({ where: { admissionId: a.id, type: "DISCHARGE_SUMMARY" }, select: { id: true } });
  const { signed, draft } = record ? await currentOf(record.id) : { signed: null, draft: null };
  // An unfinished correction does not hide the summary in force.
  const shown = signed ?? draft;
  if (!record || !shown) return null;
  const [patient, stay] = await Promise.all([
    getDb().patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { givenName: true, familyName: true, uhid: true, sex: true, dateOfBirth: true, dobEstimated: true } }),
    getDb().admission.findUniqueOrThrow({ where: { id: a.id }, select: { mainDoctor: { select: { name: true } }, department: { select: { name: true } } } }),
  ]);
  return { recordId: record.id, admission: a, patient, doctor: stay.mainDoctor.name, department: stay.department.name, content: shown.content as unknown as SummaryContent, provisional: !signed, corrected: !!signed && signed.number > 1, reason: shown.reason, signedBy: signed?.signedBy?.name ?? null, signedAt: signed?.signedAt ?? null };
}

/** Whether a summary exists, for the discharge tab. */
export async function summaryState(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const versions = await getDb().clinicalRecordVersion.findMany({ where: { record: { admissionId: a.id, type: "DISCHARGE_SUMMARY" } }, orderBy: { number: "desc" }, select: { number: true, status: true, signedAt: true, signedBy: { select: { name: true } } } });
  return { mayWrite: isDoctorAt(actor, a), draft: versions.some((v) => v.status === "DRAFT"), signed: versions.find((v) => v.status === "SIGNED") ?? null };
}

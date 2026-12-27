/** The discharge summary: what the records already say, what the doctor adds, and the medicines to take home. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { addDays, isDate, localParts } from "@/modules/appointments/policy";
import { FOLLOW_UP_DAYS } from "@/modules/consultation/policy";
import { announce } from "@/modules/events/service";
import { admissionInReach } from "@/modules/inpatient/service";
import { readFields } from "@/modules/nursing/policy";
import { auditOf, clinicalAdmission, isDoctorAt, requireDoctorOf, type Tx } from "@/modules/nursing/service";
import { readRows, type MedicineLine } from "@/modules/prescribing/policy";
import { issueTakeHome, medicineChoices, prescriptionsOf } from "@/modules/prescribing/service";
import { currentOf, recordFor, saveDraft, signDraft, takeDraft, type Content } from "@/modules/records/service";
import { FLAG } from "@/modules/results/policy";
import { resultsOf } from "@/modules/results/service";
import { startingText } from "@/modules/settings/templates";
import { implantText, type Implant } from "@/modules/theatre/policy";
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
  takeHome: MedicineLine[];
  /** Ticked when the patient takes nothing home. */
  noMedicines: boolean;
  /** Implants put in during this stay, from the signed theatre notes. */
  implants?: string[];
  /** Tests whose report was not signed when the summary was saved. */
  awaited?: string[];
  /** The day to come back. Reception finds it among the check-ups to book. */
  reviewOn?: string;
}
/** What tells whether the department already has what it needs from the patient. */
export const begun = {
  sampleRequests: { where: { sample: { status: { in: ["COLLECTED", "RECEIVED"] } } }, select: { id: true }, take: 1 }, imagingStudy: { select: { performedAt: true } },
} satisfies Prisma.ServiceRequestSelect;
export const onlyReportMissing = (r: { sampleRequests: unknown[]; imagingStudy: { performedAt: Date | null } | null }) => r.sampleRequests.length > 0 || !!r.imagingStudy?.performedAt;

export interface Report { id: string; title: string; day: string; text: string }

/** The signed reports of this stay, each in one line: values outside their range are marked, or the radiologist's impression. */
async function reportsOf(actor: Actor, a: AdmissionRow): Promise<Report[]> {
  return (await resultsOf(actor, a.patientId, 100)).filter((r) => r.signedAt >= a.admittedAt).reverse().map((r) => ({
    id: r.recordId, title: r.content.test, day: localParts(r.signedAt, a.branch.timezone).date,
    text: (r.kind === "radiology" ? r.content.impression
      : r.content.lines.filter((l) => l.value).map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ""}${l.flag && l.flag !== "NORMAL" ? ` (${FLAG[l.flag].toLowerCase()})` : ""}`).join(", ")).slice(0, 1500),
  }));
}

/** Never typed: read from the records each time the summary is saved. */
async function fromRecords(a: AdmissionRow) {
  const [notes, tests] = await Promise.all([
    getDb().clinicalRecord.findMany({
      where: { visitId: a.visitId, type: "THEATRE_NOTE" }, orderBy: { createdAt: "asc" },
      select: { clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1, select: { content: true } }, surgeryBooking: { select: { startedAt: true, scheduledStart: true } } },
    }),
    getDb().serviceRequest.findMany({ where: { visitId: a.visitId, status: { in: ["ROUTED", "UNROUTED"] } }, select: { service: { select: { name: true } }, ...begun } }),
  ]);
  return {
    implants: notes.flatMap((n) => {
      const note = n.clinicalRecordVersions[0]?.content as { implants?: Implant[]; procedure?: string } | undefined;
      const day = localParts(n.surgeryBooking?.startedAt ?? n.surgeryBooking?.scheduledStart ?? a.admittedAt, a.branch.timezone).date;
      return (note?.implants ?? []).map((i) => `${implantText(i)} (${[note?.procedure, day].filter(Boolean).join(", ")})`);
    }),
    awaited: [...new Set(tests.filter(onlyReportMissing).map((t) => t.service.name))],
  };
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** What the records say already. The doctor can change all of it. */
async function prefill(actor: Actor, a: AdmissionRow, reports: Report[]): Promise<SummaryContent> {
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
    prescriptionsOf(actor, { admissionId: a.id, current: true }),
    db.patientCondition.findMany({ where: { kind: "MEDICINE", status: "ACTIVE", patient: { OR: [{ id: a.patientId }, { mergedIntoId: a.patientId }] } }, orderBy: { createdAt: "asc" }, select: { description: true } }),
  ]);
  const first = (assessment?.content ?? {}) as Record<string, string>;
  const wording = await startingText("DISCHARGE_SUMMARY", a.branch.hospitalId);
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
      course: wording.course ?? "", treatment: names.length ? `Medicines given: ${names.join(", ")}.` : "", condition: "", advice: wording.advice ?? "", diet: "", review: "", urgentHelp: URGENT_HELP, delivery: "",
    },
    outcome: "", causeOfDeath: "", diedAt: "", results: reports, noMedicines: false,
    earlier: before.map((b) => ({ name: b.description, decision: "", note: "" })),
    // Written down again as they are. Warnings are asked and answered afresh.
    takeHome: current.filter((p) => p.status === "ISSUED").flatMap((p) => p.lines.filter((l) => !l.stoppedAt).map((l) => ({ ...l.form, ...(l.form.quantityTyped ? { quantity: "", quantityTyped: false } : {}), overrideReason: "", acknowledged: false }))),
  };
}

/** For the form: the draft, else the signed one to correct, else what the records say. */
export async function summaryForm(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  await requireDoctorOf(actor, a);
  const record = await getDb().clinicalRecord.findFirst({ where: { admissionId: a.id, type: "DISCHARGE_SUMMARY" }, select: { id: true } });
  const versions = record ? await currentOf(record.id) : { signed: null, draft: null };
  const reports = await reportsOf(actor, a);
  const [records, choices, content] = await Promise.all([
    fromRecords(a),
    medicineChoices(a.branchId),
    ((versions.draft ?? versions.signed)?.content as unknown as SummaryContent | undefined) ?? prefill(actor, a, reports),
  ]);
  return { admission: a, content: { ...content, ...records }, reports, choices, version: versions.draft?.version ?? 0, correcting: !!versions.signed, reason: versions.draft?.reason ?? "", signedAt: versions.signed?.signedAt ?? null };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60) as Record<string, unknown>[] : []);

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
    takeHome: died ? [] : (readRows(JSON.stringify(input.takeHome ?? [])) ?? []).filter((l) => l.medicineName.trim()),
    noMedicines: input.noMedicines === true, reviewOn: died ? "" : text(input.reviewOn, 10),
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
  const content: SummaryContent = { ...readSummary(input.content, await reportsOf(actor, a), input.sign), ...await fromRecords(a) };
  const today = localParts(new Date(), a.branch.timezone).date;
  if (content.reviewOn && a.status === "ADMITTED" && !(isDate(content.reviewOn) && content.reviewOn >= today && content.reviewOn <= addDays(today, FOLLOW_UP_DAYS))) throw new Invalid("The day to come back must be from today to a year ahead.");
  if (input.sign && content.diedAt) {
    const at = localTime(content.diedAt, a.branch.timezone);
    if (!(at >= a.admittedAt && at.getTime() <= Date.now() + 60_000)) throw new Invalid("The time of death must be within this stay, and not in the future.");
  }
  return getDb().$transaction(async (tx) => {
    const now = await tx.admission.findUniqueOrThrow({ where: { id: a.id }, select: { status: true, outcome: true, encounterId: true } });
    if (now.status === "DISCHARGED" && content.outcome !== now.outcome) throw new Invalid("The patient has left, so how they left cannot be changed. An administrator can undo the discharge on the same day.");
    const encounter = now.encounterId ? await tx.encounter.findUniqueOrThrow({ where: { id: now.encounterId }, select: { followUpOn: true, status: true } }) : null;
    const closed = !encounter || (encounter.status !== "PLANNED" && encounter.status !== "IN_PROGRESS");
    // The encounter is closed once the patient has left, and an appointment may stand on the day given.
    if (closed) content.reviewOn = encounter?.followUpOn?.toISOString().slice(0, 10) ?? "";
    const record = await recordFor(tx, actor.userId, { type: "DISCHARGE_SUMMARY", patientId: a.patientId, visitId: a.visitId, branchId: a.branchId, encounterId: now.encounterId, admissionId: a.id, departmentId: a.departmentId });
    await takeDraft(tx, actor.userId, record.id);
    const draft = await saveDraft(tx, actor.userId, record.id, { content: content as unknown as Content, version: input.version, reason: input.reason });
    if (input.sign) {
      const signed = await signDraft(tx, actor.userId, record.id, draft.version);
      if (content.outcome !== "DIED") await issueTakeHome(tx, actor, a.id, content.takeHome, input.reason);
      if (!closed) await tx.encounter.update({ where: { id: now.encounterId! }, data: { followUpOn: content.reviewOn ? new Date(`${content.reviewOn}T00:00:00Z`) : null } });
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

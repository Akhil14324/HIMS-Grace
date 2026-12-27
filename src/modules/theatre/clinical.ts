/**
 * The papers of a surgery: assessment, consents, safety checklist, anaesthesia record, theatre
 * note, readings and specimens. Each names who may write it; whoever may open the booking reads them.
 */
import "server-only";

import type { AnaesthesiaType, BookingStatus, ChecklistStage, ConsentGiver, Prisma, RecordType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { AccessDenied, permits, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { getPatient } from "@/modules/patients/service";
import { ageOn, CHILD_UNDER } from "@/modules/patients/policy";
import { currentOf, recordFor, saveDraft, signDraft, type Content } from "@/modules/records/service";
import { settingOf } from "@/modules/settings/service";
import { recordVitals, vitalsOf, type TypedVitals } from "@/modules/vitals/service";
import { listEncounterRequests, raiseRequest } from "@/modules/work/service";
import { getDb } from "@/server/db/client";

import { AIRWAY, ANAESTHESIA_LABEL, CONSENT_BY, CONSENTS, FITNESS, needsAnaesthetist, RISK_GRADES, STAGES, type Implant, type SafetyAnswer, type TeamRole, type TheatreConsent } from "./policy";
import { auditOf, bookingInReach, held, readinessOf, writable, type Booking } from "./service";

type Tx = Prisma.TransactionClient;
const optional = (value: string | undefined, max = 2000) => {
  const typed = value?.trim() ?? "";
  if (typed.length > max) throw new Invalid(`Up to ${max} characters in one box.`);
  return typed;
};
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

const done = async (tx: Tx, actor: Actor, action: string, b: Booking, metadata?: Prisma.InputJsonValue) => {
  await recordAudit(auditOf(actor, `surgery_booking.${action}`, b, metadata), tx);
  await announce(tx, "theatre", b.branchId, b.id);
};

/** All papers of a booking. Null when it is out of reach. */
export async function papersOf(actor: Actor, id: string) {
  const b = await bookingInReach(actor, id);
  if (!b) return null;
  const db = getDb();
  const hospital = { hospitalId: b.branch.hospitalId };
  const [records, consents, checks, sheet, vitals, readiness, signIn, timeOut, signOut, languages] = await Promise.all([
    db.clinicalRecord.findMany({ where: { surgeryBookingId: id, type: { in: ["PRE_ANAESTHESIA", "THEATRE_NOTE"] } }, select: { id: true, type: true } }),
    db.procedureConsent.findMany({ where: { bookingId: id }, include: { obtainedBy: { select: { name: true } }, contact: { select: { name: true, relationship: true } } }, orderBy: { createdAt: "asc" } }),
    db.safetyChecklist.findMany({ where: { bookingId: id }, orderBy: { createdAt: "asc" } }),
    db.anaesthesiaRecord.findUnique({ where: { bookingId: id }, include: { anaesthetist: { select: { name: true } } } }),
    vitalsOf(actor, { surgeryBookingId: id, take: 50 }),
    readinessOf(db, b),
    settingOf(STAGES.SIGN_IN.setting, hospital), settingOf(STAGES.TIME_OUT.setting, hospital), settingOf(STAGES.SIGN_OUT.setting, hospital), settingOf("registration.languages", hospital),
  ]);
  const names = new Map((await db.user.findMany({ where: { id: { in: checks.flatMap((c) => c.createdById ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const paper = async (type: RecordType) => {
    const record = records.find((r) => r.type === type);
    return record ? currentOf(record.id) : { signed: null, draft: null, versions: [] };
  };
  return {
    assessment: await paper("PRE_ANAESTHESIA"), note: await paper("THEATRE_NOTE"), consents, sheet, vitals, readiness, languages,
    checks: checks.map((c) => ({ ...c, answers: c.answers as unknown as SafetyAnswer[], by: names.get(c.createdById ?? "") ?? "" })),
    questions: { SIGN_IN: signIn, TIME_OUT: timeOut, SIGN_OUT: signOut } as Record<ChecklistStage, string[]>,
  };
}
export type Papers = NonNullable<Awaited<ReturnType<typeof papersOf>>>;

// ───── Signed documents ─────

export interface PaperInput {
  fields: Record<string, string>;
  /** The draft that was open, 0 for none; and the number of the signed version it corrects, 0 for none. */
  version: number;
  signed: number;
  sign: boolean;
  /** Why a signed version is corrected. */
  reason?: string;
}

async function savePaper(actor: Actor, id: string, type: RecordType, name: string, allowed: BookingStatus[], input: PaperInput, content: Content, mayCheck?: (tx: Tx, b: Booking) => Promise<void>) {
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, allowed);
    await mayCheck?.(tx, b);
    const record = await recordFor(tx, actor.userId, { type, patientId: b.patientId, visitId: b.visitId, branchId: b.branchId, admissionId: b.admissionId, departmentId: b.departmentId, surgeryBookingId: id });
    const { signed } = await currentOf(record.id, tx);
    // Also what stops a second press from signing a second correction.
    if ((signed?.number ?? 0) !== input.signed) throw new Invalid("A newer version was signed. Reload to see it.");
    const draft = await saveDraft(tx, actor.userId, record.id, { content, version: input.version, reason: signed ? input.reason : undefined });
    if (input.sign) await signDraft(tx, actor.userId, record.id, draft.version);
    await done(tx, actor, `${name}.${input.sign ? (signed ? "corrected" : "signed") : "saved"}`, b);
  });
}

/** Boxes that may stay empty in a draft and must be filled to sign. */
const need = (sign: boolean) => (value: string | undefined, label: string) => (sign ? text(value ?? "", label, 2000) : optional(value));

export async function saveAssessment(actor: Actor, id: string, input: PaperInput) {
  await writable(actor, id, ["ANAESTHETIST"]);
  const f = input.fields, box = need(input.sign);
  const outcome = f.outcome ?? "";
  if (outcome ? !Object.hasOwn(FITNESS, outcome) : input.sign) throw new Invalid("Choose whether the patient is fit.");
  if ((f.airway && !AIRWAY.includes(f.airway)) || (f.riskGrade && !RISK_GRADES.includes(f.riskGrade))) throw new Invalid("Choose from the list.");
  await savePaper(actor, id, "PRE_ANAESTHESIA", "assessment", ["BOOKED", "IN_THEATRE", "RECOVERY"], input, {
    history: box(f.history, "History"), examination: box(f.examination, "Examination"), airway: box(f.airway, "Airway"), riskGrade: box(f.riskGrade, "Risk grade"),
    plan: box(f.plan, "Plan"), outcome, conditions: outcome === "FIT" || !outcome ? optional(f.conditions) : box(f.conditions, "Conditions, or why not fit"),
  });
}

export async function saveTheatreNote(actor: Actor, id: string, input: PaperInput & { implants: Implant[] }) {
  await writable(actor, id, ["SURGEON"]);
  const f = input.fields, box = need(input.sign);
  const loss = f.bloodLossMl?.trim() ?? "";
  if (loss && (!/^\d{1,5}$/.test(loss) || Number(loss) > 20_000)) throw new Invalid("Blood loss: enter millilitres, for example 150.");
  const firstCut = f.firstCut?.trim() ?? "";
  if (firstCut ? !/^([01]\d|2[0-3]):[0-5]\d$/.test(firstCut) : input.sign) throw new Invalid("Enter the time of the first cut.");
  const implants = input.implants.map((i) => ({ name: optional(i.name, 200), batch: optional(i.batch, 100), serial: optional(i.serial, 100) })).filter((i) => i.name || i.batch || i.serial);
  if (implants.some((i) => !i.name || !i.batch)) throw new Invalid("Enter the name and the batch number of each implant.");
  await savePaper(actor, id, "THEATRE_NOTE", "note", ["IN_THEATRE", "RECOVERY", "COMPLETED"], input, {
    firstCut, procedure: box(f.procedure, "Procedure done"), findings: box(f.findings, "Findings"), implants, specimen: optional(f.specimen), bloodLossMl: loss,
    diagnosisAfter: box(f.diagnosisAfter, "Diagnosis after surgery"), plan: box(f.plan, "Plan after surgery"),
  }, async (tx, b) => {
    if (firstCut && !(await readinessOf(tx, b)).stages.includes("TIME_OUT")) throw new Invalid("Record the safety checklist before the first cut.");
    if (input.sign && !b.finishedAt) throw new Invalid("Finish the surgery before signing the note.");
  });
}

// ───── Consents ─────

export async function giveConsent(actor: Actor, id: string, input: { kind: string; procedure: string; language: string; risksExplained: boolean; givenBy: string; contactId?: string }) {
  if (!Object.hasOwn(CONSENTS, input.kind)) throw new Invalid("Choose the kind of consent.");
  const kind = input.kind as TheatreConsent;
  const b = await writable(actor, id, CONSENT_BY[kind]);
  const procedure = text(input.procedure, "Procedure", 300), language = text(input.language, "Language", 60);
  if (!input.risksExplained) throw new Invalid("Explain the risks, benefits and alternatives first, and tick that this was done.");
  if (input.givenBy !== "PATIENT" && input.givenBy !== "GUARDIAN") throw new Invalid("Choose who gives consent.");
  const givenBy: ConsentGiver = input.givenBy;
  const patient = await getPatient(actor, b.patientId);
  if (!patient) throw new AccessDenied();
  const guardian = givenBy === "GUARDIAN" ? patient.contacts.find((c) => c.id === input.contactId && c.isGuardian) : null;
  if (givenBy === "GUARDIAN" && !guardian) throw new Invalid("Choose the guardian. A guardian is added on the patient's record.");
  if (givenBy === "PATIENT" && patient.dateOfBirth && ageOn(patient.dateOfBirth, new Date()) < CHILD_UNDER) throw new Invalid(`A patient under ${CHILD_UNDER} needs a guardian's consent.`);
  const data = { bookingId: id, kind, procedure, language, risksExplained: true, givenBy, contactId: guardian?.id ?? null, obtainedById: actor.userId };
  await getDb().$transaction(async (tx) => {
    const now = await held(tx, id, ["BOOKED", "IN_THEATRE", "RECOVERY"]);
    // The table keeps every consent for ever, so a second press must not add one. After a surgery was added, it is a new consent.
    const lastSurgery = now.surgeryBookingProcedures.at(-1)!.id;
    if (kind === "SURGERY" && now.surgeryBookingProcedures.some((p) => !p.side)) throw new Invalid("Write the side of each surgery first, so that the consent names it.");
    const since = Math.max(Date.now() - 60_000, ...now.surgeryBookingProcedures.map((p) => p.sideChangedAt?.getTime() ?? 0));
    if (await tx.procedureConsent.findFirst({ where: { ...data, id: { gt: lastSurgery }, createdAt: { gt: new Date(since) } }, select: { id: true } })) return;
    const row = await tx.procedureConsent.create({ data: { ...data, patientId: now.patientId, visitId: now.visitId, createdById: actor.userId } });
    await done(tx, actor, "consent", now, { consentId: row.id, kind });
  });
}

// ───── Safety checklist ─────

export async function recordChecklist(actor: Actor, id: string, input: { stage: string; answers: { question: string; answer: string; note?: string }[] }) {
  if (!Object.hasOwn(STAGES, input.stage)) throw new Invalid("Unknown checklist.");
  const stage = input.stage as ChecklistStage;
  const found = await writable(actor, id);
  const questions = await settingOf(STAGES[stage].setting, { hospitalId: found.branch.hospitalId });
  const answers: SafetyAnswer[] = questions.map((question) => {
    const given = input.answers.find((a) => a.question === question);
    if (given?.answer !== "YES" && given?.answer !== "NA") throw new Invalid(`Answer every question: ${question}.`);
    return { question, answer: given.answer, note: optional(given.note, 200) || null };
  });
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, stage === "SIGN_IN" ? ["BOOKED"] : ["IN_THEATRE"]);
    const existing = await tx.safetyChecklist.findUnique({ where: { bookingId_stage: { bookingId: id, stage } } });
    if (existing?.createdById === actor.userId) return;
    if (existing) throw new Invalid("A colleague has already recorded this checklist.");
    if (stage === "SIGN_OUT" && !(await tx.safetyChecklist.count({ where: { bookingId: id, stage: "TIME_OUT" } }))) throw new Invalid("Record the checklist before the first cut first.");
    if (b.surgeryBookingProcedures.some((p) => !p.side) && stage === "SIGN_IN") throw new Invalid("The surgeon writes the side of each surgery first.");
    await tx.safetyChecklist.create({ data: { bookingId: id, stage, answers: answers as unknown as Prisma.InputJsonValue, createdById: actor.userId } });
    await done(tx, actor, "checklist", b, { stage });
  });
}

// ───── Anaesthesia ─────

/** With local anaesthesia the surgeon keeps the record; otherwise only the anaesthetist. */
export const recordKeepers = (type: AnaesthesiaType): TeamRole[] => (needsAnaesthetist(type) ? ["ANAESTHETIST"] : ["ANAESTHETIST", "SURGEON"]);

export const PRE_INDUCTION = { fastingHours: "Hours since food", bloodPressure: "Blood pressure", pulse: "Heart rate", spo2: "SpO2 %", remarks: "Change since the assessment" } as const;
export interface GivenMedicine { name: string; dose: string; at: string }

export async function saveAnaesthesia(actor: Actor, id: string, input: {
  type: string; preInduction: Record<string, string>; medicines: GivenMedicine[]; events: string; afterStatus: string; fitToLeave: boolean; sign: boolean; version: number;
}) {
  const found = await writable(actor, id);
  await writable(actor, id, recordKeepers(found.anaesthesia));
  if (!Object.hasOwn(ANAESTHESIA_LABEL, input.type)) throw new Invalid("Choose the anaesthesia.");
  const type = input.type as AnaesthesiaType;
  const medicines = input.medicines.map((m) => ({ name: optional(m.name, 120), dose: optional(m.dose, 60), at: m.at.trim() })).filter((m) => m.name || m.dose || m.at);
  if (medicines.some((m) => !m.name || !m.dose || !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.at))) throw new Invalid("Enter the name, dose and time of each medicine.");
  const preInduction = Object.fromEntries(Object.keys(PRE_INDUCTION).map((k) => [k, optional(input.preInduction[k], 300)]));
  const events = optional(input.events) || null, afterStatus = optional(input.afterStatus) || null;
  if (input.sign && !afterStatus) throw new Invalid("Describe the patient's state after anaesthesia before signing.");
  if (input.sign && !input.fitToLeave) throw new Invalid("Sign when the patient is fit to leave recovery. Until then, save the record.");
  await getDb().$transaction(async (tx) => {
    const b = await held(tx, id, ["IN_THEATRE", "RECOVERY"]);
    if (input.sign && b.status !== "RECOVERY") throw new Invalid("The record is signed in recovery.");
    const existing = await tx.anaesthesiaRecord.findUnique({ where: { bookingId: id } });
    if (existing?.signedAt) throw new Invalid("This record is signed and cannot be changed.");
    if ((existing?.version ?? 0) !== input.version) throw new Invalid("This record was saved in another window. Reload to see it.");
    const now = new Date();
    const data = {
      type, preInduction, medicines, events, afterStatus, anaesthetistId: actor.userId, fitToLeaveAt: input.fitToLeave ? existing?.fitToLeaveAt ?? now : null, signedAt: input.sign ? now : null,
    };
    if (existing) await tx.anaesthesiaRecord.update({ where: { id: existing.id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    else await tx.anaesthesiaRecord.create({ data: { ...data, bookingId: id, createdById: actor.userId } });
    await done(tx, actor, input.sign ? "anaesthesia.signed" : "anaesthesia.saved", b);
  });
}

/** Only while the patient is in theatre or recovery, by those who work there. */
export async function recordTheatreVitals(actor: Actor, id: string, typed: TypedVitals) {
  const b = await writable(actor, id);
  if (b.status !== "IN_THEATRE" && b.status !== "RECOVERY") throw new Invalid("Readings are taken in theatre and in recovery.");
  return recordVitals(actor, { surgeryBookingId: id }, typed);
}

// ───── Specimens ─────

/** The department's encounter in this visit, from which orders are sent. */
const orderingEncounter = (b: Booking) => getDb().encounter.findFirst({
  where: { visitId: b.visitId, departmentId: b.departmentId, status: { not: "CANCELLED" } }, select: { id: true }, orderBy: { createdAt: "desc" },
});

export const laboratoryTests = () => getDb().service.findMany({
  where: { isActive: true, module: { code: "laboratory", isActive: true } }, select: { id: true, name: true }, orderBy: { name: "asc" },
});

export async function sendSpecimen(actor: Actor, id: string, input: { serviceId: string; priority: string; specimen: string; key: string }) {
  const b = await writable(actor, id);
  if (b.status === "BOOKED" || b.status === "CANCELLED") throw new Invalid("The surgery has not started.");
  const specimen = text(input.specimen, "Specimen", 300);
  if (!uuid(input.serviceId) || !(await laboratoryTests()).some((s) => s.id === input.serviceId)) throw new Invalid("Choose a laboratory test.");
  const encounter = await orderingEncounter(b);
  if (!encounter) throw new Invalid("There is no encounter in the surgical department to order from. Add one on the visit.");
  return raiseRequest(actor, { serviceId: input.serviceId, priority: input.priority, key: input.key, encounterId: encounter.id, orderedById: b.surgeryTeamMembers.find((m) => m.role === "SURGEON")?.userId, note: `Specimen from ${b.number}: ${specimen}` });
}

/** Laboratory orders sent since the surgery started. */
export async function specimensOf(actor: Actor, b: Booking) {
  const encounter = b.startedAt && permits(actor, "work-item", "read") ? await orderingEncounter(b) : null;
  if (!encounter) return [];
  return (await listEncounterRequests(actor, encounter.id)).filter((r) => r.clinicalNote?.includes(b.number));
}

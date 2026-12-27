/**
 * The doctor's note of a consultation, its diagnoses, and completing it. One note for an encounter,
 * kept by the records service: the encounter's doctor writes a draft, completing signs it, and a
 * correction is a new version. Diagnoses are also rows, so that other departments can read them.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { encounterWhere, visitWhere } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { addDays, localParts } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { payerAt } from "@/modules/billing/accounts";
import { clinicalVisits, writableEncounter } from "@/modules/care/service";
import { clinicalSummary } from "@/modules/patients/service";
import type { MedicineLine } from "@/modules/prescribing/policy";
import { issueDraftIn, issuedIn, prescribingPlace, prescriptionsOf, savePrescriptionDraftIn, type Prescribing } from "@/modules/prescribing/service";
import * as queue from "@/modules/queue/service";
import { currentOf, recordFor, saveDraft, signDraft, takeDraft, type Content } from "@/modules/records/service";
import { hasUnansweredReferral } from "@/modules/referrals/service";
import { settingOf } from "@/modules/settings/service";
import { VITAL_KEYS, vitalsText, type VitalKey } from "@/modules/vitals/policy";
import { vitalsOf } from "@/modules/vitals/service";
import { imageOf } from "@/modules/images/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { ageText, asNote, checkNote, dayText, FOLLOW_UP_DAYS, missingFrom, type DiagnosisRow, type Note } from "./policy";

type Tx = Prisma.TransactionClient;
const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

export interface ConsultationInput {
  note: Note;
  /** The draft the doctor had open; 0 when there was none. */
  noteVersion: number;
  medicines: MedicineLine[];
  medicinesVersion: number;
}

export interface Saved {
  noteVersion: number;
  medicinesVersion: number;
  at: Date;
}

// ───── Writing ─────

/** The encounter, if the caller is its doctor and it is under way. */
async function underWay(actor: Actor, encounterId: string) {
  const encounter = await writableEncounter(actor, encounterId, "approve");
  queue.mustBeMine(actor, encounter);
  if (encounter.status === "PLANNED") throw new Invalid("Start the consultation first.");
  if (encounter.status !== "IN_PROGRESS") throw new Invalid("This encounter is closed and cannot be changed.");
  return { encounter, where: await prescribingPlace(actor, { encounterId }) };
}
type UnderWay = Awaited<ReturnType<typeof underWay>>;

async function checked(typed: Note, timeZone: string, keepDate = false): Promise<Note> {
  const today = localParts(new Date(), timeZone).date;
  const result = checkNote(keepDate ? { ...typed, followUpOn: "" } : typed, today, addDays(today, FOLLOW_UP_DAYS));
  if ("problem" in result) throw new Invalid(result.problem);
  const codes = [...new Set(result.note.diagnoses.map((d) => d.code).filter(Boolean))];
  if (codes.length && await getDb().diagnosisCode.count({ where: { code: { in: codes }, isActive: true } }) < codes.length) {
    throw new Invalid("Choose the diagnosis code from the list, or leave it out.");
  }
  return result.note;
}

const content = (note: Note) => note as unknown as Content;

/**
 * Makes the rows match the note. While the note is a draft a row is rewritten; after signing, a row
 * that is no longer right is marked as entered in error, so the earlier diagnosis can still be read.
 */
async function saveDiagnoses(tx: Tx, actor: Actor, where: Pick<Prescribing, "patientId" | "visitId" | "encounterId">, wanted: DiagnosisRow[], signed: boolean) {
  const existing = await tx.diagnosis.findMany({ where: { encounterId: where.encounterId, status: "ACTIVE" }, orderBy: { rank: "asc" } });
  const same = (row: (typeof existing)[number], d: DiagnosisRow) => row.kind === d.kind && row.description === d.description && (row.icdCode ?? "") === d.code;
  const left = [...existing];
  const take = (match: (row: (typeof existing)[number]) => boolean) => {
    const i = left.findIndex(match);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const rows = wanted.map((d) => ({ d, row: take((r) => same(r, d)) }));
  for (const [i, { d, row }] of rows.entries()) {
    const data = { kind: d.kind, description: d.description, icdCode: d.code || null, rank: i + 1 };
    const reused = row ?? (signed ? undefined : take(() => true));
    if (!reused) {
      const { patientId, visitId, encounterId } = where;
      await tx.diagnosis.create({ data: { patientId, visitId, encounterId, ...data, recordedById: actor.userId, createdById: actor.userId } });
    } else if (!row || row.rank !== i + 1) await tx.diagnosis.update({ where: { id: reused.id }, data: { ...data, recordedById: row ? row.recordedById : actor.userId } });
  }
  if (left.length) await tx.diagnosis.updateMany({ where: { id: { in: left.map((r) => r.id) } }, data: { status: "ENTERED_IN_ERROR" } });
}

const audit = (tx: Tx, actor: Actor, where: { patientId: string; branchId: string }, recordId: string, what: string) => recordAudit({
  ...by(actor), action: `note.${what}`, outcome: "SUCCESS", entityType: "clinical_record", entityId: recordId, patientId: where.patientId, branchId: where.branchId,
}, tx);

/** Everything on the screen, in the caller's transaction, with the patient's lock held. */
async function saveIn(tx: Tx, actor: Actor, { encounter, where }: UnderWay, note: Note, input: ConsultationInput) {
  const now = await tx.encounter.findUniqueOrThrow({ where: { id: encounter.id }, select: { status: true, providerId: true } });
  if (now.status !== "IN_PROGRESS" || now.providerId !== actor.userId) throw new Invalid("Someone else changed this encounter. Reload and try again.");
  const record = await recordFor(tx, actor.userId, {
    type: "OP_NOTE", patientId: where.patientId, visitId: where.visitId, branchId: where.branchId, encounterId: encounter.id, departmentId: encounter.departmentId,
  });
  await takeDraft(tx, actor.userId, record.id);
  const draft = await saveDraft(tx, actor.userId, record.id, { content: content(note), version: input.noteVersion });
  await saveDiagnoses(tx, actor, where, note.diagnoses, false);
  await tx.encounter.update({ where: { id: encounter.id }, data: { followUpOn: note.followUpOn ? new Date(`${note.followUpOn}T00:00:00Z`) : null } });
  const medicines = await savePrescriptionDraftIn(tx, actor, where, { lines: input.medicines, version: input.medicinesVersion });
  return { recordId: record.id, noteVersion: draft.version, medicinesVersion: medicines?.version ?? 0, at: draft.updatedAt };
}

/** Saves the note and medicines as a draft. A second window that is behind is refused, not overwritten. */
export async function saveConsultation(actor: Actor, encounterId: string, input: ConsultationInput): Promise<Saved> {
  const place = await underWay(actor, encounterId);
  const note = await checked(input.note, place.encounter.department.branch.timezone);
  return getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + place.where.patientId);
    const { recordId, ...saved } = await saveIn(tx, actor, place, note, input);
    await audit(tx, actor, place.where, recordId, "draft_saved");
    return saved;
  });
}

/**
 * Saves what is on the screen, signs the note, issues the prescription and ends the consultation:
 * all of it, or nothing. The visit stays open while a referral in it is unanswered.
 */
export async function finishConsultation(actor: Actor, encounterId: string, input: ConsultationInput, finishVisit: boolean) {
  const place = await underWay(actor, encounterId);
  const note = await checked(input.note, place.encounter.department.branch.timezone);
  const missing = missingFrom(note, await settingOf("clinical.completeNeeds", { branchId: place.where.branchId }));
  if (missing.length) throw new Invalid(`Before completing, write ${missing.join(" and ")}.`);
  let prescription: { id: string; number: string } | null = null;
  await queue.completeConsultation(actor, encounterId, finishVisit && !(await hasUnansweredReferral(place.where.visitId)), undefined, async (tx) => {
    const { recordId, noteVersion } = await saveIn(tx, actor, place, note, input);
    await signDraft(tx, actor.userId, recordId, noteVersion);
    await audit(tx, actor, place.where, recordId, "signed");
    prescription = await issueDraftIn(tx, actor, place.where);
  });
  return prescription as { id: string; number: string } | null;
}

/** The caller's own note of an encounter that is over. An author may always open and correct it. */
async function ownNote(actor: Actor, encounterId: string) {
  const record = uuid(encounterId) ? await getDb().clinicalRecord.findFirst({
    where: { encounterId, type: "OP_NOTE" }, include: { encounter: { select: { status: true } }, branch: { select: { timezone: true } } },
  }) : null;
  const versions = record && await currentOf(record.id);
  const mine = versions && (versions.draft ?? versions.signed)?.authorId === actor.userId;
  if (!record || !mine || !permits(actor, "encounter", "approve", { branchId: record.branchId, departmentId: record.departmentId ?? undefined })) {
    await auditDenied(actor, "encounter", "approve", record?.patientId);
    throw new AccessDenied();
  }
  if (record.encounter?.status === "IN_PROGRESS") throw new Invalid("The consultation is still open. Change the note there.");
  return { record, ...versions };
}

/** A new version of a signed note, with a reason. The old one stays readable. */
export async function correctNote(actor: Actor, encounterId: string, input: { note: Note; reason: string; number: number }) {
  const { record, signed } = await ownNote(actor, encounterId);
  if (!signed) throw new Invalid("This note has not been signed yet.");
  // The encounter is closed, and the follow-up date with it.
  const note = { ...await checked(input.note, record.branch.timezone, true), followUpOn: asNote(signed.content).followUpOn };
  await getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + record.patientId);
    if ((await currentOf(record.id, tx)).signed?.number !== input.number) throw new Invalid("This note was corrected in another window. Reload to see it.");
    await saveDraft(tx, actor.userId, record.id, { content: content(note), version: 0, reason: input.reason });
    await signDraft(tx, actor.userId, record.id);
    await saveDiagnoses(tx, actor, record, note.diagnoses, true);
    await audit(tx, actor, record, record.id, "corrected");
  });
}

/** Signs a draft left behind when its encounter was closed without completing it. */
export async function signNote(actor: Actor, encounterId: string, input: { note: Note; version: number }) {
  const { record, draft } = await ownNote(actor, encounterId);
  if (!draft) throw new Invalid("There is no draft to sign.");
  const note = { ...await checked(input.note, record.branch.timezone, true), followUpOn: asNote(draft.content).followUpOn };
  const missing = missingFrom(note, await settingOf("clinical.completeNeeds", { branchId: record.branchId }));
  if (missing.length) throw new Invalid(`Before signing, write ${missing.join(" and ")}.`);
  await getDb().$transaction(async (tx) => {
    const saved = await saveDraft(tx, actor.userId, record.id, { content: content(note), version: input.version });
    await signDraft(tx, actor.userId, record.id, saved.version);
    await saveDiagnoses(tx, actor, record, note.diagnoses, false);
    await audit(tx, actor, record, record.id, "signed");
  });
}

// ───── Reading ─────

const patientRow = { id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, dobEstimated: true } as const;
type PatientRow = Prisma.PatientGetPayload<{ select: typeof patientRow }>;
export const personOf = (p: PatientRow) => ({
  id: p.id, uhid: p.uhid, name: [p.givenName, p.familyName].filter(Boolean).join(" "), sex: p.sex.toLowerCase(), age: ageText(p.dateOfBirth, p.dobEstimated),
});

const diagnosisRow = { id: true, kind: true, description: true, icdCode: true } as const;
const activeDiagnoses = { where: { status: "ACTIVE" as const }, orderBy: { rank: "asc" as const }, select: diagnosisRow };

/** The consultation screen, except its tests. Null when there is no such encounter or it is out of reach. */
export async function openConsultation(actor: Actor, id: string) {
  const access = await authorize(actor, "encounter", "read");
  const encounter = uuid(id) ? await getDb().encounter.findFirst({
    where: { AND: [{ id }, encounterWhere(access)] },
    select: {
      id: true, encounterNumber: true, visitId: true, patientId: true, branchId: true, departmentId: true, providerId: true, status: true, startedAt: true, endedAt: true,
      consultationKind: true, followUpOn: true, department: { select: { name: true, branch: { select: { name: true, timezone: true } } } }, provider: { select: { name: true } },
      visit: { select: {
        visitNumber: true, status: true, type: true, reason: true, caseType: true, appointment: { select: { reason: true } }, patient: { select: patientRow }, patientAccount: { select: { id: true } },
      } },
      queueEntries: { select: { tokenPrefix: true, tokenNumber: true, priority: true }, orderBy: { createdAt: "desc" }, take: 1 },
      diagnoses: activeDiagnoses,
    },
  }) : null;
  if (!encounter) {
    if (uuid(id) && await getDb().encounter.count({ where: { id } })) await auditDenied(actor, "encounter", "read");
    return null;
  }
  const { patientId, visitId } = encounter;
  // A radiologist opens the encounter to read the diagnosis, and no more.
  const clinical = permits(actor, "clinical-history", "read");
  const [history, vitals, record, prescriptions, earlier, payer, events] = await Promise.all([
    clinical ? clinicalSummary(actor, patientId) : null,
    clinical ? vitalsOf(actor, { visitId, take: 5 }) : [],
    clinical ? getDb().clinicalRecord.findFirst({
      where: { encounterId: id, type: "OP_NOTE" }, select: { clinicalRecordVersions: { orderBy: { number: "desc" }, include: { signedBy: { select: { name: true } } } } },
    }) : null,
    clinical ? prescriptionsOf(actor, { encounterId: id }) : [],
    clinical ? earlierVisits(actor, patientId, id) : [],
    encounter.visit.patientAccount && permits(actor, "coverage", "read") ? payerAt(encounter.visit.patientAccount.id) : null,
    encounterEvents(id),
    recordAudit({ ...by(actor), action: "encounter.view", outcome: "SUCCESS", entityType: "encounter", entityId: id, patientId }),
  ]);
  const mine = encounter.providerId === actor.userId;
  const versions = record?.clinicalRecordVersions ?? [];
  const draft = mine ? versions.find((v) => v.status === "DRAFT") : undefined;
  const { patient: person, appointment, patientAccount, ...visit } = encounter.visit;
  void patientAccount;
  return {
    ...encounter, visit: { ...visit, reason: visit.reason ?? appointment?.reason ?? null }, patient: personOf(person), clinical, mine, history, vitals, earlier, events,
    payer: permits(actor, "coverage", "read") ? payer?.payer.name ?? "Self-paying" : null, queueEntry: encounter.queueEntries[0] ?? null,
    draft: draft ? { note: asNote(draft.content), version: draft.version, savedAt: draft.updatedAt } : null,
    signed: signedView(versions), prescriptions: mine ? prescriptions : prescriptions.filter((p) => p.status !== "DRAFT"),
  };
}
export type Consultation = NonNullable<Awaited<ReturnType<typeof openConsultation>>>;

async function encounterEvents(encounterId: string) {
  const events = await getDb().encounterEvent.findMany({ where: { encounterId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
  const people = await getDb().user.findMany({ where: { id: { in: events.map((e) => e.actorId) } }, select: { id: true, name: true } });
  return events.map((e) => ({ ...e, by: people.find((p) => p.id === e.actorId)?.name ?? "—" }));
}

type VersionRow = Prisma.ClinicalRecordVersionGetPayload<{ include: { signedBy: { select: { name: true } } } }>;
/** The signed versions, newest first. */
const signedView = (versions: VersionRow[]) => versions.filter((v) => v.status === "SIGNED").map((v) => ({
  number: v.number, note: asNote(v.content), signedAt: v.signedAt!, signedBy: v.signedBy?.name ?? "—", authorId: v.authorId, reason: v.reason,
}));

/** Dates and diagnoses first; a visit's note is read when it is opened. */
async function earlierVisits(actor: Actor, patientId: string, exceptId?: string) {
  const rows = await getDb().encounter.findMany({
    where: { visit: await clinicalVisits(actor), status: "COMPLETED", ...(exceptId ? { id: { not: exceptId } } : {}), AND: { visit: { patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } } } },
    select: { id: true, startedAt: true, department: { select: { name: true, branch: { select: { timezone: true } } } }, provider: { select: { name: true } }, diagnoses: activeDiagnoses },
    orderBy: { startedAt: "desc" }, take: 10,
  });
  return rows.map((r) => ({
    id: r.id, day: localParts(r.startedAt, r.department.branch.timezone).date, department: r.department.name, doctor: r.provider?.name ?? null, diagnoses: r.diagnoses.map((d) => d.description),
  }));
}

/** The latest reading of an encounter the caller has already been allowed to open. */
async function readingOf(encounterId: string) {
  const row = await getDb().vitalReading.findFirst({ where: { encounterId, status: "ACTIVE" }, orderBy: { recordedAt: "desc" } });
  return row && vitalsText(Object.fromEntries(VITAL_KEYS.map((k) => [k, row[k] === null ? null : Number(row[k])])) as Record<VitalKey, number | null>);
}

/** One encounter's note, medicines and readings, for reading only. Authors may always open their own. */
export async function readNote(actor: Actor, encounterId: string) {
  const permitted = await clinicalVisits(actor);
  const encounter = uuid(encounterId) ? await getDb().encounter.findFirst({
    where: { id: encounterId, OR: [{ visit: permitted }, { clinicalRecords: { some: { type: "OP_NOTE", clinicalRecordVersions: { some: { authorId: actor.userId } } } } }] },
    select: {
      id: true, encounterNumber: true, status: true, startedAt: true, patientId: true, followUpOn: true, department: { select: { name: true, branch: { select: { timezone: true } } } },
      provider: { select: { name: true } }, visit: { select: { visitNumber: true, patient: { select: patientRow } } }, diagnoses: activeDiagnoses,
      clinicalRecords: { where: { type: "OP_NOTE" }, select: { clinicalRecordVersions: { orderBy: { number: "desc" }, include: { signedBy: { select: { name: true } } } } } },
    },
  }) : null;
  if (!encounter) {
    await auditDenied(actor, "encounter", "read");
    return null;
  }
  const [prescriptions, vitals] = await Promise.all([
    issuedIn(encounterId), readingOf(encounterId),
    recordAudit({ ...by(actor), action: "note.view", outcome: "SUCCESS", entityType: "encounter", entityId: encounterId, patientId: encounter.patientId }),
  ]);
  const versions = encounter.clinicalRecords[0]?.clinicalRecordVersions ?? [];
  const draft = versions.find((v) => v.status === "DRAFT" && v.authorId === actor.userId);
  const signed = signedView(versions);
  return {
    id: encounter.id, encounterNumber: encounter.encounterNumber, status: encounter.status, startedAt: encounter.startedAt, zone: encounter.department.branch.timezone,
    department: encounter.department.name, doctor: encounter.provider?.name ?? null, visitNumber: encounter.visit.visitNumber, patient: personOf(encounter.visit.patient),
    diagnoses: encounter.diagnoses, signed, draft: draft ? { note: asNote(draft.content), version: draft.version } : null,
    /** The caller signed it, so the caller may correct it. */
    mayCorrect: signed[0]?.authorId === actor.userId && permits(actor, "encounter", "approve"),
    prescriptions, vitals,
  };
}
export type NoteView = NonNullable<Awaited<ReturnType<typeof readNote>>>;

/**
 * What a printed prescription shows. Besides those who may read the note, the pharmacy, billing and
 * Reception may print it: the patient holds the same paper. For them it is always a copy.
 */
export async function prescriptionPaper(actor: Actor, encounterId: string) {
  const clinical = permits(actor, "encounter", "read") && permits(actor, "clinical-history", "read");
  const encounter = uuid(encounterId) ? await getDb().encounter.findFirst({
    where: { id: encounterId, status: "COMPLETED" },
    select: { branchId: true, patientId: true, encounterNumber: true, startedAt: true, endedAt: true, department: { select: { name: true, branch: { select: { timezone: true } } } }, visit: { select: { id: true, visitNumber: true, isConfidential: true, patient: { select: patientRow } } },
      clinicalRecords: { where: { type: "OP_NOTE" }, select: { clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1 } } },
      provider: { select: { id: true, name: true, doctorProfile: { select: { registrationNumber: true, qualification: true } } } } },
  }) : null;
  if (!encounter) {
    await auditDenied(actor, "encounter", "read");
    return null;
  }
  if (clinical) {
    if (!(await readNote(actor, encounterId))) return null;
  } else if (encounter.visit.isConfidential) {
    await auditDenied(actor, "encounter", "read", encounter.patientId);
    return null;
  } else if (permits(actor, "dispensing", "read")) {
    const reach = visitWhere(await authorize(actor, "dispensing", "read"));
    if (!(await getDb().visit.count({ where: { AND: [{ id: encounter.visit.id }, reach] } }))) {
      await auditDenied(actor, "dispensing", "read");
      return null;
    }
  } else await requireAtBranch(actor, "visit", "create", encounter.branchId);
  const [prescriptions, vitals] = await Promise.all([issuedIn(encounterId), readingOf(encounterId)]);
  const signed = encounter.clinicalRecords[0]?.clinicalRecordVersions[0];
  return {
    branchId: encounter.branchId, patientId: encounter.patientId, zone: encounter.department.branch.timezone, department: encounter.department.name, visitNumber: encounter.visit.visitNumber,
    at: encounter.endedAt ?? encounter.startedAt, patient: personOf(encounter.visit.patient), prescriptions, vitals, note: signed ? asNote(signed.content) : null, corrected: (signed?.number ?? 1) > 1,
    doctor: { name: encounter.provider?.name ?? "—", registrationNumber: encounter.provider?.doctorProfile?.registrationNumber ?? null, qualification: encounter.provider?.doctorProfile?.qualification ?? null,
      signatureId: encounter.provider ? await imageOf({ userId: encounter.provider.id }, encounter.endedAt) : null },
    copyOnly: !clinical,
  };
}

/** Prescriptions of a visit that Reception may print again for the patient. */
export async function reprintable(actor: Actor, visit: { id: string; branchId: string }) {
  await requireAtBranch(actor, "visit", "create", visit.branchId);
  return getDb().encounter.findMany({
    where: { visitId: visit.id, visit: { isConfidential: false }, prescriptions: { some: { status: "ISSUED" } }, status: "COMPLETED" }, select: { id: true, department: { select: { name: true } } },
  });
}

/**
 * Diagnoses, medicines and advice of the last signed note of this patient in the same department.
 * Never vitals or tests. Each medicine carries its date and has to be accepted one by one.
 */
export async function previousNote(actor: Actor, encounterId: string) {
  const { encounter, where } = await underWay(actor, encounterId);
  const before = await getDb().clinicalRecord.findFirst({
    where: {
      type: "OP_NOTE", departmentId: encounter.departmentId, encounterId: { not: encounterId }, visit: await clinicalVisits(actor),
      patient: { OR: [{ id: where.patientId }, { mergedIntoId: where.patientId }] }, clinicalRecordVersions: { some: { status: "SIGNED" } },
    },
    select: { encounterId: true, createdAt: true, clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1 } },
    orderBy: { createdAt: "desc" },
  });
  if (!before) throw new Invalid("There is no signed note of this patient in this department.");
  const note = asNote(before.clinicalRecordVersions[0].content);
  const day = dayText(localParts(before.createdAt, encounter.department.branch.timezone).date);
  const [issued] = await prescriptionsOf(actor, { encounterId: before.encounterId!, current: true });
  return {
    day, diagnoses: note.diagnoses, advice: note.advice,
    medicines: issued?.status === "ISSUED" ? issued.lines.filter((l) => !l.stoppedAt).map((l) => ({ ...l.form, overrideReason: "", acknowledged: false, copiedFrom: day })) : [],
  };
}

const noteRow = {
  id: true, encounterId: true, patientId: true, createdAt: true, department: { select: { name: true } }, branch: { select: { timezone: true } },
  encounter: { select: { status: true, provider: { select: { name: true } }, diagnoses: activeDiagnoses } }, patient: { select: patientRow },
  clinicalRecordVersions: { orderBy: { number: "desc" as const }, take: 2, select: { number: true, status: true, signedAt: true, updatedAt: true, authorId: true } },
} satisfies Prisma.ClinicalRecordSelect;

const listed = (r: Prisma.ClinicalRecordGetPayload<{ select: typeof noteRow }>) => ({
  encounterId: r.encounterId!, at: r.createdAt, zone: r.branch.timezone, department: r.department?.name ?? "—", doctor: r.encounter?.provider?.name ?? "—",
  diagnoses: r.encounter?.diagnoses.map((d) => d.description) ?? [], patient: personOf(r.patient), open: r.encounter?.status === "IN_PROGRESS",
  signed: r.clinicalRecordVersions.some((v) => v.status === "SIGNED"), versions: r.clinicalRecordVersions[0]?.number ?? 0,
});
export type NoteRow = ReturnType<typeof listed>;

/** Notes the caller wrote, whether or not the patient is still under their care. */
export async function myRecentNotes(actor: Actor, take = 20) {
  await authorize(actor, "encounter", "approve");
  const rows = await getDb().clinicalRecord.findMany({
    where: { type: "OP_NOTE", clinicalRecordVersions: { some: { authorId: actor.userId, status: "SIGNED" } } }, select: noteRow, orderBy: { createdAt: "desc" }, take,
  });
  return rows.map(listed);
}

/** The caller's drafts, oldest first. */
export async function notesToSign(actor: Actor) {
  await authorize(actor, "encounter", "approve");
  const rows = await getDb().clinicalRecord.findMany({
    where: { type: "OP_NOTE", clinicalRecordVersions: { some: { authorId: actor.userId, status: "DRAFT" } } }, select: noteRow, orderBy: { createdAt: "asc" }, take: 50,
  });
  return rows.map(listed);
}

/** Signed consultation notes of a patient, for the patient's record. */
export async function notesOf(actor: Actor, patientId: string) {
  const visit = await clinicalVisits(actor);
  if (!uuid(patientId)) return [];
  const rows = await getDb().clinicalRecord.findMany({
    where: { type: "OP_NOTE", visit, patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] }, clinicalRecordVersions: { some: { status: "SIGNED" } } },
    select: noteRow, orderBy: { createdAt: "desc" }, take: 50,
  });
  await recordAudit({ ...by(actor), action: "note.list", outcome: "SUCCESS", entityType: "clinical_record", patientId, metadata: { results: rows.length } });
  return rows.map(listed);
}

/** Codes that match what is being typed as a diagnosis. */
export async function suggestCodes(actor: Actor, query: string) {
  await authorize(actor, "encounter", "read");
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.join("").length < 2) return [];
  const has = (w: string) => ({ contains: w, mode: "insensitive" as const });
  return getDb().diagnosisCode.findMany({
    where: { isActive: true, OR: [{ code: { startsWith: query.trim(), mode: "insensitive" } }, { AND: words.map((w) => ({ description: has(w) })) }] },
    select: { code: true, description: true }, orderBy: { code: "asc" }, take: 10,
  });
}


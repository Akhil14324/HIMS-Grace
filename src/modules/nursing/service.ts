/** The ward: its list, assessments and notes, doctor's orders, fluids, handover and incidents. Doses are in medicines.ts. */
import "server-only";

import type { CareOrderKind, IncidentKind, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { covers, everywhere, grantsFor } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, type Actor } from "@/modules/access/service";
import { localParts, zonedTime } from "@/modules/appointments/policy";
import { announce } from "@/modules/events/service";
import { addEvent, admissionWhere } from "@/modules/inpatient/service";
import { openDepartments } from "@/modules/organization/service";
import { patientLabels } from "@/modules/patients/service";
import { currentOf, newRecord, recordFor, saveDraft, signDraft, takeDraft } from "@/modules/records/service";
import { settingOf } from "@/modules/settings/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { DOCUMENTS, FLUIDS_IN, FLUIDS_OUT, INCIDENT_LABEL, NOTES, ORDER_LABEL, readFields, SEVERITIES, type DocumentType, type NoteType } from "./policy";
import { auditOf, clinicalAdmission, isDoctorAt, requireDoctorOf, uuid, wardAdmission, type AdmissionRow, type Tx } from "./reach";
import { doseCounts } from "./medicines";

export * from "./medicines";
export { auditOf, clinicalAdmission, isDoctorAt, requireDoctorOf, uuid, type Tx } from "./reach";

/** The same entry by the same person within this time is a second press of the button. */
const AGAIN_MS = 60_000;
const justNow = () => new Date(Date.now() - AGAIN_MS);
const HOUR = 3_600_000;

// ───── Ward list ─────

/**
 * The in-patients a doctor or nurse looks after, with what each needs now. The number of questions
 * asked does not grow with the number of patients.
 */
export async function wardList(actor: Actor, input: { branchId: string; wardId?: string }) {
  await authorize(actor, "clinical-history", "read");
  const access = await authorize(actor, "admission", "read");
  const db = getDb();
  const now = new Date();
  const branch = await db.branch.findUnique({ where: { id: input.branchId }, select: { hospitalId: true, timezone: true } });
  if (!branch) throw new Invalid("Choose a branch.");
  const all = await db.admission.findMany({
    where: { AND: [admissionWhere(access), { branchId: input.branchId, status: "ADMITTED" }] },
    select: {
      id: true, number: true, patientId: true, visitId: true, admittedAt: true, dischargedAt: true, dischargeDecidedAt: true, expectedDischargeOn: true, diagnosis: true, mainDoctor: { select: { name: true } },
      bedStays: { where: { toAt: null }, select: { bed: { select: { code: true, bedType: { select: { isCritical: true } }, location: { select: { id: true, name: true } } } } } },
      careOrders: { where: { stoppedAt: null }, select: { createdAt: true } },
      medicineRequests: { where: { status: { in: ["ISSUED", "PART_ISSUED"] } }, select: { medicineRequestLines: { select: { issuedQuantity: true, receivedQuantity: true } } } },
      prescriptions: { where: { status: "ISSUED" }, select: { issuedAt: true } },
    },
    orderBy: { admittedAt: "asc" }, take: 200,
  });
  const wardOf = (a: (typeof all)[number]) => a.bedStays[0]?.bed.location ?? null;
  const wards = [...new Map(all.flatMap((a) => { const w = wardOf(a); return w ? [[w.id, w] as const] : []; })).values()].sort((a, b) => a.name.localeCompare(b.name));
  const shown = input.wardId ? all.filter((a) => wardOf(a)?.id === input.wardId) : all;
  const ids = shown.map((a) => a.id);
  const [labels, doses, vitals, seen, tests, normal, critical] = await Promise.all([
    patientLabels(actor, shown.map((a) => a.patientId)),
    doseCounts(ids, branch.timezone, now),
    db.vitalReading.groupBy({ by: ["admissionId"], where: { admissionId: { in: ids }, status: "ACTIVE" }, _max: { recordedAt: true } }),
    db.admissionEvent.groupBy({ by: ["admissionId"], where: { admissionId: { in: ids }, type: "orders_seen" }, _max: { createdAt: true } }),
    db.serviceRequest.findMany({ where: { visitId: { in: shown.map((a) => a.visitId) }, status: { in: ["ROUTED", "UNROUTED"] } }, select: { visitId: true, createdAt: true } }),
    settingOf("nursing.vitalsHours", branch), settingOf("nursing.criticalVitalsHours", branch),
  ]);
  const today = localParts(now, branch.timezone).date;
  const rows = shown.map((a) => {
    const bed = a.bedStays[0]?.bed ?? null;
    const last = vitals.find((v) => v.admissionId === a.id)?._max.recordedAt ?? null;
    const since = seen.find((s) => s.admissionId === a.id)?._max.createdAt ?? a.admittedAt;
    const ordered = [...a.careOrders.map((o) => o.createdAt), ...a.prescriptions.map((p) => p.issuedAt!), ...tests.filter((t) => t.visitId === a.visitId).map((t) => t.createdAt)];
    return {
      id: a.id, number: a.number, patient: labels.get(a.patientId) ?? null, ward: wardOf(a)?.name ?? "No bed", bed: bed?.code ?? "—", doctor: a.mainDoctor.name, diagnosis: a.diagnosis,
      doses: doses.get(a.id) ?? { due: 0, overdue: 0 }, lastVitals: last,
      vitalsDue: (last ?? a.admittedAt).getTime() + (bed?.bedType.isCritical ? critical : normal) * HOUR <= now.getTime() || !last,
      newOrders: ordered.filter((at) => at > since).length,
      toReceive: a.medicineRequests.filter((r) => r.medicineRequestLines.some((l) => l.issuedQuantity.gt(l.receivedQuantity))).length,
      discharge: a.dischargeDecidedAt ? "decided" as const : a.expectedDischargeOn && a.expectedDischargeOn.toISOString().slice(0, 10) <= today ? "expected" as const : null,
    };
  }).sort((a, b) => a.ward.localeCompare(b.ward) || a.bed.localeCompare(b.bed, "en", { numeric: true }));
  return { wards, rows, timezone: branch.timezone };
}

/** A nurse has read the new orders of a patient, so the list stops marking them. */
export async function markOrdersSeen(actor: Actor, admissionId: string) {
  const a = await wardAdmission(actor, admissionId);
  await getDb().$transaction(async (tx) => { await addEvent(tx, actor, a.id, "orders_seen"); await announce(tx, "ward", a.branchId, a.id); });
}

// ───── Assessments, care plan and notes ─────

const placeOf = (a: AdmissionRow) => ({ patientId: a.patientId, visitId: a.visitId, branchId: a.branchId, encounterId: a.encounterId, admissionId: a.id, departmentId: a.departmentId });
export const inCharge = (actor: Actor, a: AdmissionRow) => actor.userId === a.mainDoctorId || actor.userId === a.secondDoctorId;

/** Saves a draft anyone on the ward may go on with, or signs it. A signed one is corrected with a reason. */
export async function saveDocument(actor: Actor, admissionId: string, type: string, input: { get: (name: string) => string; version: number; sign: boolean; reason?: string }) {
  if (!Object.hasOwn(DOCUMENTS, type)) throw new Invalid("Reload the page and try again.");
  const kind = type as DocumentType;
  const a = await wardAdmission(actor, admissionId);
  if (kind === "MEDICAL_ASSESSMENT") await requireDoctorOf(actor, a);
  if (kind === "CARE_PLAN" && input.sign && !inCharge(actor, a)) throw new Invalid("The care plan is signed by the doctor in charge. Save it as a draft.");
  const read = readFields(DOCUMENTS[kind].fields, input.get, input.sign);
  if ("problem" in read) throw new Invalid(read.problem);
  if (!Object.keys(read.content).length) throw new Invalid("Write something first.");
  return getDb().$transaction(async (tx) => {
    const record = await recordFor(tx, actor.userId, { type: kind, ...placeOf(a) });
    await takeDraft(tx, actor.userId, record.id);
    const draft = await saveDraft(tx, actor.userId, record.id, { content: read.content, version: input.version, reason: input.reason });
    if (input.sign) await signDraft(tx, actor.userId, record.id, draft.version);
    await auditOf(tx, actor, input.sign ? "record.signed" : "record.draft_saved", "clinical_record", record.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return record;
  });
}

const noteText = (value: string) => text(value, "The note", 4000);

/** A progress or nursing note, signed as soon as it is saved. */
export async function addNote(actor: Actor, admissionId: string, type: string, value: string) {
  if (!Object.hasOwn(NOTES, type)) throw new Invalid("Reload the page and try again.");
  const kind = type as NoteType;
  const a = await wardAdmission(actor, admissionId);
  if (kind === "PROGRESS_NOTE") await requireDoctorOf(actor, a);
  const content = { text: noteText(value) };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `notes:${a.id}`);
    const again = await tx.clinicalRecord.findFirst({
      where: { admissionId: a.id, type: kind, createdById: actor.userId, createdAt: { gt: justNow() }, clinicalRecordVersions: { some: { content: { path: ["text"], equals: content.text } } } },
    });
    if (again) return again;
    const record = await newRecord(tx, actor.userId, { type: kind, ...placeOf(a) });
    await saveDraft(tx, actor.userId, record.id, { content, version: 0 });
    await signDraft(tx, actor.userId, record.id);
    await auditOf(tx, actor, "record.signed", "clinical_record", record.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return record;
  });
}

/** Whoever wrote a note may correct it. The first text stays readable. */
export async function amendNote(actor: Actor, recordId: string, input: { text: string; reason: string }) {
  const record = uuid(recordId) ? await getDb().clinicalRecord.findUnique({ where: { id: recordId }, select: { id: true, type: true, admissionId: true, createdById: true } }) : null;
  if (!record?.admissionId || !Object.hasOwn(NOTES, record.type)) throw new Invalid("No such note.");
  const a = await wardAdmission(actor, record.admissionId);
  if (record.createdById !== actor.userId) throw new Invalid("Only the person who wrote a note may correct it. Write a new one.");
  const content = { text: noteText(input.text) };
  const reason = text(input.reason, "Reason for the correction", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `notes:${a.id}`);
    const { signed } = await currentOf(record.id, tx);
    if ((signed?.content as { text?: string } | undefined)?.text === content.text) throw new Invalid("Nothing was changed.");
    await saveDraft(tx, actor.userId, record.id, { content, version: 0, reason });
    await signDraft(tx, actor.userId, record.id);
    await auditOf(tx, actor, "record.corrected", "clinical_record", record.id, a);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

const versionRow = {
  id: true, number: true, status: true, content: true, reason: true, signedAt: true, updatedAt: true, version: true, author: { select: { name: true } }, signedBy: { select: { name: true } },
} satisfies Prisma.ClinicalRecordVersionSelect;

export async function documentsOf(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const [records, hours, patient] = await Promise.all([
    getDb().clinicalRecord.findMany({
      where: { admissionId: a.id, type: { in: Object.keys(DOCUMENTS) as DocumentType[] } }, select: { id: true, type: true, clinicalRecordVersions: { select: versionRow, orderBy: { number: "desc" } } },
    }),
    settingOf("nursing.assessmentHours", a.branch),
    getDb().patient.findUniqueOrThrow({ where: { id: a.patientId }, select: {
      allergyStatus: true, patientAllergies: { where: { status: "ACTIVE" }, select: { substance: true } },
      patientsAsMergedInto: { select: { patientAllergies: { where: { status: "ACTIVE" }, select: { substance: true } } } },
    } }),
  ]);
  const documents = (Object.keys(DOCUMENTS) as DocumentType[]).map((type) => {
    const versions = records.find((r) => r.type === type)?.clinicalRecordVersions ?? [];
    return { type, signed: versions.find((v) => v.status === "SIGNED") ?? null, draft: versions.find((v) => v.status === "DRAFT") ?? null, versions };
  });
  const first = documents.find((d) => d.type === "MEDICAL_ASSESSMENT")!.versions.findLast((v) => v.status === "SIGNED")?.signedAt ?? null;
  const deadline = new Date(a.admittedAt.getTime() + hours * HOUR);
  const allergies = [...patient.patientAllergies, ...patient.patientsAsMergedInto.flatMap((p) => p.patientAllergies)].map((x) => x.substance);
  return {
    documents, assessment: { hours, late: (first ?? new Date()) > deadline, done: !!first },
    allergies: allergies.length ? allergies.join(", ") : patient.allergyStatus === "NONE_KNOWN" ? "None known" : "Not asked yet",
    may: { write: a.status === "ADMITTED", doctor: isDoctorAt(actor, a), inCharge: inCharge(actor, a) }, timezone: a.branch.timezone,
  };
}

export async function notesOf(actor: Actor, admissionId: string, take = 20) {
  const a = await clinicalAdmission(actor, admissionId);
  return getDb().clinicalRecord.findMany({
    where: { admissionId: a.id, type: { in: ["PROGRESS_NOTE", "NURSING_NOTE"] } }, orderBy: { createdAt: "desc" }, take,
    select: { id: true, type: true, createdAt: true, createdById: true, clinicalRecordVersions: { where: { status: "SIGNED" }, select: versionRow, orderBy: { number: "desc" } } },
  });
}

// ───── Doctor's orders ─────

/** Doctors who may have given an order by word of mouth: of the departments caring for the patient. */
export async function orderDoctors(a: Pick<AdmissionRow, "visitId">) {
  const encounters = await getDb().encounter.findMany({ where: { visitId: a.visitId, status: "IN_PROGRESS" }, select: { departmentId: true } });
  return [...new Map((await doctorsIn(encounters.map((e) => e.departmentId))).map((d) => [d.id, { id: d.id, name: d.name }])).values()];
}

export async function addOrder(actor: Actor, admissionId: string, input: { kind: string; description: string; orderedById: string }) {
  const a = await wardAdmission(actor, admissionId);
  if (!Object.hasOwn(ORDER_LABEL, input.kind)) throw new Invalid("Choose the kind of order.");
  const doctor = isDoctorAt(actor, a);
  if (!doctor && !(await orderDoctors(a)).some((d) => d.id === input.orderedById)) throw new Invalid("Choose the doctor who gave this order.");
  const data = { admissionId: a.id, kind: input.kind as CareOrderKind, description: text(input.description, "The order", 500), orderedById: doctor ? actor.userId : input.orderedById, createdById: actor.userId };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `care-orders:${a.id}`);
    const again = await tx.careOrder.findFirst({ where: { ...data, stoppedAt: null, createdAt: { gt: justNow() } } });
    if (again) return again;
    const order = await tx.careOrder.create({ data });
    await auditOf(tx, actor, "care_order.given", "care_order", order.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return order;
  });
}

export async function stopOrder(actor: Actor, id: string, reason: string) {
  const order = uuid(id) ? await getDb().careOrder.findUnique({ where: { id }, select: { admissionId: true } }) : null;
  if (!order) throw new Invalid("No such order.");
  const a = await wardAdmission(actor, order.admissionId);
  const stopReason = text(reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.careOrder.updateMany({ where: { id, stoppedAt: null }, data: { stoppedAt: new Date(), stoppedById: actor.userId, stopReason } });
    if (!count) throw new Invalid("This order was already stopped.");
    await auditOf(tx, actor, "care_order.stopped", "care_order", id, a);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

export async function ordersOf(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const orders = await getDb().careOrder.findMany({ where: { admissionId: a.id }, orderBy: [{ stoppedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }], take: 60, include: { orderedBy: { select: { name: true } } } });
  const people = await namesOf(orders.flatMap((o) => [o.createdById, o.stoppedById]));
  return {
    orders: orders.map((o) => ({ ...o, enteredBy: o.createdById === o.orderedById ? null : people.get(o.createdById ?? "") ?? null, stoppedBy: people.get(o.stoppedById ?? "") ?? null })),
    doctors: isDoctorAt(actor, a) ? null : await orderDoctors(a),
  };
}

export async function namesOf(ids: (string | null)[]) {
  return new Map((await getDb().user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => !!id))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
}

// ───── Fluids ─────

export async function addFluid(actor: Actor, admissionId: string, input: { kind: string; amountMl: string }) {
  const a = await wardAdmission(actor, admissionId);
  const [side, kind] = input.kind.split(":");
  if (!(side === "in" ? FLUIDS_IN : side === "out" ? FLUIDS_OUT : []).includes(kind)) throw new Invalid("Choose what went in or came out.");
  const amountMl = Number(input.amountMl);
  if (!Number.isInteger(amountMl) || amountMl < 1 || amountMl > 5000) throw new Invalid("Amount: a whole number of ml from 1 to 5000.");
  const data = { admissionId: a.id, isIntake: side === "in", kind, amountMl, createdById: actor.userId };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `fluids:${a.id}`);
    const again = await tx.fluidEntry.findFirst({ where: { ...data, createdAt: { gt: justNow() } } });
    if (again) return again;
    const entry = await tx.fluidEntry.create({ data: { ...data, occurredAt: new Date() } });
    await auditOf(tx, actor, "fluid.recorded", "fluid_entry", entry.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return entry;
  });
}

/** Entries are permanent, so a wrong one is taken back by its opposite at the same moment. */
export async function takeBackFluid(actor: Actor, id: string) {
  const entry = uuid(id) ? await getDb().fluidEntry.findUnique({ where: { id } }) : null;
  if (!entry || entry.amountMl < 0) throw new Invalid("No such entry.");
  const a = await wardAdmission(actor, entry.admissionId);
  const { isIntake, kind, occurredAt } = entry;
  await getDb().$transaction(async (tx) => {
    await lock(tx, `fluids:${a.id}`);
    const same = await tx.fluidEntry.findMany({ where: { admissionId: a.id, isIntake, kind, occurredAt, amountMl: { in: [entry.amountMl, -entry.amountMl] } } });
    if (same.reduce((t, e) => t + e.amountMl, 0) <= 0) throw new Invalid("This entry was already taken back.");
    await tx.fluidEntry.create({ data: { admissionId: a.id, isIntake, kind, occurredAt, amountMl: -entry.amountMl, createdById: actor.userId } });
    await auditOf(tx, actor, "fluid.taken_back", "fluid_entry", id, a);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

/** Today's entries and the totals of the last days, by the branch's calendar. */
export async function fluidsOf(actor: Actor, admissionId: string, days = 7) {
  const a = await clinicalAdmission(actor, admissionId);
  const zone = a.branch.timezone;
  const today = localParts(new Date(), zone).date;
  const rows = await getDb().fluidEntry.findMany({ where: { admissionId: a.id, occurredAt: { gte: new Date(zonedTime(today, 0, zone).getTime() - (days - 1) * 24 * HOUR) } }, orderBy: { occurredAt: "desc" } });
  const totals = new Map<string, { in: number; out: number }>();
  for (const r of rows) {
    const day = localParts(r.occurredAt, zone).date;
    const t = totals.get(day) ?? { in: 0, out: 0 };
    t[r.isIntake ? "in" : "out"] += r.amountMl;
    totals.set(day, t);
  }
  const takenBack = (r: (typeof rows)[number]) => rows.some((o) => o.amountMl === -r.amountMl && o.occurredAt.getTime() === r.occurredAt.getTime() && o.kind === r.kind && o.isIntake === r.isIntake);
  return {
    totals: [...totals].map(([day, t]) => ({ day, ...t, balance: t.in - t.out })),
    today: rows.filter((r) => r.amountMl > 0 && localParts(r.occurredAt, zone).date === today).map((r) => ({ ...r, takenBack: takenBack(r) })),
  };
}

// ───── Handover ─────

export async function giveHandover(actor: Actor, admissionId: string, input: { situation: string; background: string; assessment: string; recommendation: string }) {
  const a = await wardAdmission(actor, admissionId);
  const data = {
    admissionId: a.id, givenById: actor.userId, createdById: actor.userId, situation: text(input.situation, "Situation", 1000), background: text(input.background, "Background", 1000),
    assessment: text(input.assessment, "Assessment", 1000), recommendation: text(input.recommendation, "What to do next", 1000),
  };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `handover:${a.id}`);
    const again = await tx.handover.findFirst({ where: { ...data, createdAt: { gt: justNow() } } });
    if (again) return again;
    const row = await tx.handover.create({ data });
    await auditOf(tx, actor, "handover.given", "handover", row.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return row;
  });
}

export async function takeHandover(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().handover.findUnique({ where: { id }, select: { admissionId: true, givenById: true } }) : null;
  if (!row) throw new Invalid("No such handover.");
  const a = await wardAdmission(actor, row.admissionId);
  if (row.givenById === actor.userId) throw new Invalid("Somebody else has to take over from you.");
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.handover.updateMany({ where: { id, takenById: null }, data: { takenById: actor.userId, takenAt: new Date() } });
    if (!count) throw new Invalid("This handover was already taken.");
    await auditOf(tx, actor, "handover.taken", "handover", id, a);
    await announce(tx, "ward", a.branchId, a.id);
  });
}

export async function handoversOf(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  return getDb().handover.findMany({ where: { admissionId: a.id }, orderBy: { createdAt: "desc" }, take: 5, include: { givenBy: { select: { name: true } }, takenBy: { select: { name: true } } } });
}

// ───── Incidents ─────

/**
 * Anyone whose work is with patients may report: they are the roles that carry tasks out. Reviewing
 * is for whoever answers for the place: the Hospital Admin (may approve admissions) in the whole
 * hospital, a Department Manager (may approve tasks) in their own department. Nobody reviews their own.
 */
const mayReport = (actor: Actor, branchId: string) => grantsFor(actor.grants, "work-item", "update").some((g) => g.branchId === branchId);
function reviewScope(actor: Actor): Prisma.IncidentWhereInput[] {
  if (everywhere(grantsFor(actor.grants, "admission", "approve"))) return [{}];
  return [
    ...grantsFor(actor.grants, "admission", "approve").flatMap((g) => (g.hospitalId ? [{ branch: { hospitalId: g.hospitalId } }] : [])),
    ...grantsFor(actor.grants, "work-item", "approve").flatMap((g) => (g.departmentId ? [{ departmentId: g.departmentId }] : [])),
  ];
}
export const opensIncidents = (actor: Actor) => reviewScope(actor).length > 0 || grantsFor(actor.grants, "work-item", "update").some((g) => !!g.branchId);

export interface NewIncident { branchId: string; admissionId?: string; departmentId?: string; kind: string; severity: string; occurredAt: string; description: string; actionTaken: string }

export async function reportIncident(actor: Actor, input: NewIncident) {
  const a = input.admissionId ? await clinicalAdmission(actor, input.admissionId) : null;
  const branchId = a?.branchId ?? input.branchId;
  if (!mayReport(actor, branchId)) {
    await auditDenied(actor, "work-item", "update");
    throw new AccessDenied();
  }
  const { timezone } = await getDb().branch.findUniqueOrThrow({ where: { id: branchId }, select: { timezone: true } });
  if (!Object.hasOwn(INCIDENT_LABEL, input.kind)) throw new Invalid("Choose what kind of incident it was.");
  if (!SEVERITIES.includes(input.severity)) throw new Invalid("Choose how serious it was.");
  const [date, time] = input.occurredAt.split("T");
  const [h, m] = (time ?? "").split(":").map(Number);
  const occurredAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.occurredAt) ? zonedTime(date, h * 60 + m, timezone) : new Date(NaN);
  if (!(occurredAt.getTime() <= Date.now() + 60_000)) throw new Invalid("When it happened must be a past date and time.");
  const own = grantsFor(actor.grants, "work-item", "update").find((g) => g.branchId === branchId && g.departmentId)?.departmentId ?? null;
  const departmentId = a?.departmentId ?? (input.departmentId && (await openDepartments([branchId])).some((d) => d.id === input.departmentId) ? input.departmentId : own);
  const data = {
    branchId, departmentId, patientId: a?.patientId ?? null, kind: input.kind as IncidentKind, severity: input.severity, occurredAt, description: text(input.description, "What happened", 2000),
    actionTaken: input.actionTaken.trim().slice(0, 1000) || null, reportedById: actor.userId, createdById: actor.userId,
  };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `incident:${actor.userId}`);
    const again = await tx.incident.findFirst({ where: { ...data, createdAt: { gt: justNow() } } });
    if (again) return again;
    const row = await tx.incident.create({ data: { ...data, number: await nextNumber(tx, branchId, "INC") } });
    await auditOf(tx, actor, "incident.reported", "incident", row.id, { patientId: row.patientId, branchId });
    return row;
  });
}

/** What the person reported, and for reviewers everything in their place; waiting for review first. */
export async function listIncidents(actor: Actor, branchId: string) {
  if (!opensIncidents(actor)) {
    await auditDenied(actor, "work-item", "read");
    throw new AccessDenied();
  }
  const scope = reviewScope(actor);
  const rows = await getDb().incident.findMany({
    where: { branchId, OR: [{ reportedById: actor.userId }, ...scope] }, orderBy: [{ reviewedAt: { sort: "desc", nulls: "first" } }, { occurredAt: "desc" }], take: 50,
    include: { reportedBy: { select: { name: true } }, department: { select: { name: true } }, branch: { select: { hospitalId: true, timezone: true } } },
  });
  const [labels, people] = await Promise.all([patientLabels(actor, rows.flatMap((r) => r.patientId ?? [])), namesOf(rows.map((r) => r.reviewedById))]);
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId ?? "") ?? null, reviewedBy: people.get(r.reviewedById ?? "") ?? null, mayReview: !r.reviewedAt && r.reportedById !== actor.userId && reviews(actor, r) }));
}

const reviews = (actor: Actor, r: { departmentId: string | null; branch: { hospitalId: string } }) =>
  grantsFor(actor.grants, "admission", "approve").some((g) => covers(g, { hospitalId: r.branch.hospitalId }))
  || grantsFor(actor.grants, "work-item", "approve").some((g) => !!r.departmentId && covers(g, { departmentId: r.departmentId }));

export async function reviewIncident(actor: Actor, id: string, input: { note: string; version: number }) {
  const row = uuid(id) ? await getDb().incident.findUnique({ where: { id }, include: { branch: { select: { hospitalId: true } } } }) : null;
  if (!row || !reviews(actor, row)) {
    await auditDenied(actor, "admission", "approve");
    throw new AccessDenied();
  }
  if (row.reportedById === actor.userId) throw new Invalid("Somebody else has to review what you reported.");
  const reviewNote = text(input.note, "What was decided", 1000);
  await getDb().$transaction(async (tx: Tx) => {
    const { count } = await tx.incident.updateMany({ where: { id, version: input.version, reviewedAt: null }, data: { reviewedById: actor.userId, reviewedAt: new Date(), reviewNote, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This incident was already reviewed.");
    await auditOf(tx, actor, "incident.reviewed", "incident", id, row);
  });
}


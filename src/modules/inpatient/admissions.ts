/** Advice to admit, admission, moving, doctors, payer, and what an admission's page shows. */
import "server-only";

import type { AdmissionKind, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { everywhere, grantsFor, visitWhere } from "@/modules/access/policy";
import { authorize, permits, requireAtBranch, requirePermission, type Actor } from "@/modules/access/service";
import { requireDoctor } from "@/modules/appointments/availability";
import { addDays, isDate, localParts } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { lockAccount, openAccount, payerAt, postCharge, takeBack } from "@/modules/billing/accounts";
import { amountOf, changePayer, openCounter, payerFor, takePayment, type Tender } from "@/modules/billing/service";
import { changeEncounter, changeInpatientDoctor, endVisit, joinDepartment, openInpatientVisit, writableEncounter } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { openDepartments } from "@/modules/organization/service";
import { attendingPatient, patientLabels, patientWorkState } from "@/modules/patients/service";
import { pricesOf } from "@/modules/pricing/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";
import { lock, refusedBy } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { aboveEntitlement, bedTypeRates, lockBed, occupyBed, TAKEN, vacantBeds, vacateBed } from "./beds";
import { KIND_LABEL } from "./policy";
import { addEvent, admissionInReach, admissionWhere, auditAdmission, by, lockAdmission, touchAdmission, uuid, writableAdmission, type Tx } from "./reach";

const optional = (value: string | undefined, label: string, max: number) => (value?.trim() ? text(value, label, max) : null);
/** A record and those merged into it are one person. */
const same = (patientId: string) => ({ patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } });
const openFor = (db: Tx, patientId: string) => db.admission.findFirst({ where: { ...same(patientId), status: "ADMITTED" }, select: { id: true, number: true } });

/** A lost race for a bed or a patient, in words. */
function explained(error: unknown): unknown {
  if (refusedBy(error, "bed_stay_one_patient")) return new Invalid(TAKEN);
  if (refusedBy(error, "admission_one_open_per_patient")) return new Invalid("This patient is already admitted.");
  return error;
}

// ───── Advice ─────

export interface Advice {
  encounterId: string;
  /** Why, usually the provisional diagnosis. The admission starts with it. */
  reason: string;
  expectedDays?: string;
  bedTypeId?: string;
  priority?: string;
  /** Another department or doctor than the encounter's. */
  departmentId?: string;
  doctorId?: string;
}

/** A doctor asks for one of their patients to be admitted. The admission desk sees it at once. */
export async function adviseAdmission(actor: Actor, input: Advice) {
  const encounter = await writableEncounter(actor, input.encounterId, "approve");
  await requirePermission(actor, "admission", "create", { branchId: encounter.branchId, departmentId: encounter.departmentId, patientId: encounter.patientId });
  if (encounter.status === "CANCELLED") throw new Invalid("This encounter was cancelled.");
  const reason = text(input.reason, "Reason or provisional diagnosis", 300);
  const days = input.expectedDays?.trim() ? Number(input.expectedDays) : null;
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new Invalid("Expected days: a whole number from 1 to 365.");
  const priority = input.priority === "URGENT" || input.priority === "EMERGENCY" ? input.priority : "ROUTINE";
  const [departmentId, doctorId] = [input.departmentId || encounter.departmentId, input.doctorId || actor.userId];
  if (!(await openDepartments([encounter.branchId])).some((d) => d.id === departmentId)) throw new Invalid("Choose a department of this branch.");
  // A Super Admin may write the advice without being a doctor; the desk then chooses who treats the patient.
  if (doctorId !== actor.userId || !everywhere(grantsFor(actor.grants, "admission", "create"))) await requireDoctor(departmentId, doctorId);
  if (input.bedTypeId && !(uuid(input.bedTypeId) && await getDb().bedType.count({ where: { id: input.bedTypeId, isActive: true, hospital: { branches: { some: { id: encounter.branchId } } } } }))) {
    throw new Invalid("Choose a bed type of this hospital.");
  }
  return getDb().$transaction(async (tx) => {
    await lock(tx, `attend:${encounter.patientId}`);
    if (await openFor(tx, encounter.patientId)) throw new Invalid("This patient is already admitted.");
    const waiting = await tx.admissionRequest.findFirst({ where: { ...same(encounter.patientId), branchId: encounter.branchId, status: "REQUESTED" } });
    if (waiting) return waiting;
    const request = await tx.admissionRequest.create({ data: {
      patientId: encounter.patientId, visitId: encounter.visitId, encounterId: encounter.id, branchId: encounter.branchId, departmentId, doctorId, reason,
      expectedDays: days, bedTypeId: input.bedTypeId || null, priority, createdById: actor.userId,
    } });
    await recordAudit({ ...by(actor), action: "admission.advised", outcome: "SUCCESS", entityType: "admission_request", entityId: request.id, patientId: request.patientId, branchId: request.branchId }, tx);
    await announce(tx, "bed", request.branchId, request.id);
    return request;
  });
}

const adviceRow = {
  id: true, patientId: true, branchId: true, encounterId: true, reason: true, expectedDays: true, priority: true, status: true, version: true, createdAt: true, departmentId: true, doctorId: true, bedTypeId: true,
  department: { select: { name: true } }, doctor: { select: { name: true } }, bedType: { select: { name: true } },
} satisfies Prisma.AdmissionRequestSelect;

/** Patients advised to be admitted and not yet in a bed, most urgent and longest waiting first. */
export async function listAdvice(actor: Actor, branchId: string) {
  const access = await authorize(actor, "admission", "read");
  const rows = await getDb().admissionRequest.findMany({
    where: { branchId, status: "REQUESTED", visit: visitWhere(access) }, select: adviceRow, orderBy: [{ priority: "desc" }, { createdAt: "asc" }], take: 50,
  });
  await recordAudit({ ...by(actor), action: "admission.advice_list", outcome: "SUCCESS", entityType: "admission_request", branchId, metadata: { results: rows.length } });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null }));
}

/** Only the number, for the bed board. */
export async function countAdvice(actor: Actor, branchId: string) {
  return getDb().admissionRequest.count({ where: { branchId, status: "REQUESTED", visit: visitWhere(await authorize(actor, "admission", "read")) } });
}

/** For the consultation page: what was advised from an encounter, and the choices for advising. */
export async function adviceOf(actor: Actor, encounterId: string) {
  const access = await authorize(actor, "admission", "read");
  const encounter = uuid(encounterId)
    ? await getDb().encounter.findFirst({ where: { id: encounterId, visit: visitWhere(access) }, select: { patientId: true, branchId: true, departmentId: true, department: { select: { name: true, branch: { select: { hospitalId: true } } } } } }) : null;
  if (!encounter) return null;
  const [admission, request, bedTypes] = await Promise.all([
    openFor(getDb(), encounter.patientId),
    getDb().admissionRequest.findFirst({ where: { ...same(encounter.patientId), branchId: encounter.branchId, status: "REQUESTED" }, select: adviceRow }),
    getDb().bedType.findMany({ where: { hospitalId: encounter.department.branch.hospitalId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { admission, request, bedTypes, branchId: encounter.branchId };
}

export async function cancelAdvice(actor: Actor, id: string, input: { reason: string; version: number }) {
  const access = await authorize(actor, "admission", "create");
  const request = uuid(id) ? await getDb().admissionRequest.findFirst({ where: { id, visit: visitWhere(access) }, select: adviceRow }) : null;
  if (!request) throw new Invalid("No such advice.");
  await requirePermission(actor, "admission", "create", { branchId: request.branchId, departmentId: request.departmentId, patientId: request.patientId });
  const cancelReason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.admissionRequest.updateMany({
      where: { id, version: input.version, status: "REQUESTED" }, data: { status: "CANCELLED", cancelReason, version: { increment: 1 }, updatedById: actor.userId },
    });
    if (!count) throw new Invalid("This was already dealt with. Reload.");
    await recordAudit({ ...by(actor), action: "admission.advice_cancelled", outcome: "SUCCESS", entityType: "admission_request", entityId: id, patientId: request.patientId, branchId: request.branchId }, tx);
    await announce(tx, "bed", request.branchId, id);
  });
}

// ───── Admission ─────

/** Departments of a branch that have doctors, with those doctors. */
async function doctorChoices(branchId: string) {
  const departments = await openDepartments([branchId]);
  const doctors = await doctorsIn(departments.map((d) => d.id));
  return { doctors, departments: departments.filter((d) => doctors.some((x) => x.departmentId === d.id)) };
}

/** Payers of a hospital that pay for in-patients, and the patient's own policies. */
async function payerChoices(hospitalId: string, patientId: string, db: Tx = getDb()) {
  const [payers, coverages] = await Promise.all([
    db.payer.findMany({ where: { hospitalId, isActive: true, allowsIp: true, type: { not: "SELF" } }, select: { id: true, name: true, bedTypeId: true, letterRequired: true, bedType: { select: { name: true } } }, orderBy: { name: "asc" } }),
    db.patientCoverage.findMany({ where: { ...same(patientId), isActive: true }, select: { id: true, payerId: true, payerName: true, policyNumber: true, letterNumber: true }, orderBy: { createdAt: "desc" } }),
  ]);
  return { payers, coverages };
}

/** Everything the admission form offers for one patient. Null when the person may not admit them. */
export async function admissionChoices(actor: Actor, branchId: string, patientId: string) {
  const branch = await requireAtBranch(actor, "admission", "create", branchId, patientId);
  const patient = await attendingPatient(actor, patientId);
  const [admission, request, people, payers, beds, rates, contacts, counter] = await Promise.all([
    openFor(getDb(), patient.id),
    getDb().admissionRequest.findFirst({ where: { ...same(patient.id), branchId, status: "REQUESTED" }, select: adviceRow, orderBy: { createdAt: "desc" } }),
    doctorChoices(branchId), payerChoices(branch.hospitalId, patient.id), vacantBeds(actor, branchId, patient.id), bedTypeRates(branch),
    getDb().patientContact.findMany({ where: { ...same(patient.id), isActive: true }, select: { name: true, relationship: true, phone: true }, orderBy: [{ isEmergency: "desc" }, { createdAt: "asc" }], take: 1 }),
    openCounter(actor, branchId),
  ]);
  return {
    branch, admission, request, ...people, beds, contact: contacts[0] ?? null, today: localParts(new Date(), branch.timezone).date,
    coverages: payers.coverages, payers: payers.payers.map((p) => ({ ...p, allowedRate: p.bedTypeId ? rates.get(p.bedTypeId)?.toNumber() ?? null : null })),
    mayPay: permits(actor, "payment", "create", { hospitalId: branch.hospitalId, branchId }), mayEstimate: permits(actor, "billing", "create", { hospitalId: branch.hospitalId, branchId }),
    counterOpen: !!counter, expected: request?.expectedDays ? addDays(localParts(new Date(), branch.timezone).date, request.expectedDays) : "",
  };
}

export interface NewAdmission {
  patientId: string;
  kind: string;
  departmentId: string;
  mainDoctorId: string;
  /** "department:doctor", because a doctor may work in several. */
  secondDoctor?: string;
  bedId: string;
  diagnosis?: string;
  payerId?: string;
  coverageId?: string;
  attendantName: string;
  attendantRelation: string;
  attendantPhone: string;
  expectedDischargeOn?: string;
  advance?: Tender;
  estimate?: { amount: string; details?: string };
  requestKey: string;
}

function expectedDate(value: string | undefined, admittedAt: Date, timeZone: string) {
  if (!value) return null;
  if (!isDate(value) || value < localParts(admittedAt, timeZone).date) throw new Invalid("The expected discharge cannot be before the admission.");
  return new Date(`${value}T00:00:00Z`);
}

async function secondDoctorOf(branchId: string, chosen: string | undefined, mainDoctorId: string) {
  if (!chosen) return null;
  const [departmentId, doctorId] = chosen.split(":");
  if (!(await openDepartments([branchId])).some((d) => d.id === departmentId)) throw new Invalid("Choose a doctor of this branch.");
  await requireDoctor(departmentId, doctorId);
  if (doctorId === mainDoctorId) throw new Invalid("The second doctor is the same as the main one.");
  return { departmentId, doctorId };
}

const attendantOf = (input: { attendantName: string; attendantRelation: string; attendantPhone: string }) => ({
  attendantName: text(input.attendantName, "Attendant's name", 120), attendantRelation: text(input.attendantRelation, "Relation to the patient", 40), attendantPhone: phone(input.attendantPhone),
});
function phone(value: string) {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\+?\d{8,15}$/.test(digits)) throw new Invalid("Attendant's phone: 8 to 15 digits.");
  return digits;
}

/** The fee for admission: the first active ward service under that bill heading that has a price. */
async function chargeAdmission(tx: Tx, actor: Actor, a: { id: string; accountId: string; branchId: string; hospitalId: string; departmentId: string; admittedAt: Date }) {
  const services = await tx.service.findMany({ where: { billHeading: "ADMISSION", category: "WARD_SERVICE", isActive: true }, orderBy: { code: "asc" } });
  const payer = await payerAt(a.accountId, a.admittedAt, tx);
  const prices = await pricesOf({ serviceIds: services.map((s) => s.id) }, { hospitalId: a.hospitalId, branchId: a.branchId, payerId: payer?.payerId, at: a.admittedAt }, tx);
  const service = services.find((s) => prices.has(s.id));
  if (!service) return;
  await postCharge(tx, actor.userId, {
    accountId: a.accountId, kind: "SERVICE", heading: "ADMISSION", description: service.name, serviceId: service.id, unitPrice: prices.get(service.id)!, taxPercent: service.taxPercent,
    departmentId: a.departmentId, at: a.admittedAt, source: { type: "admission", id: a.id },
  });
}

/**
 * Admits a patient: visit, encounter, account, payer, bed, fee, estimate and advance together, or
 * nothing at all. Pressing twice returns the first admission. An out-patient visit stays as it is.
 */
export async function admit(actor: Actor, input: NewAdmission) {
  const bed = uuid(input.bedId) ? await getDb().bed.findUnique({ where: { id: input.bedId }, select: { branchId: true, bedTypeId: true, location: { select: { departmentId: true } } } }) : null;
  if (!bed) throw new Invalid("Choose a bed.");
  if (!uuid(input.patientId)) throw new Invalid("Choose the patient.");
  const branch = await requireAtBranch(actor, "admission", "create", bed.branchId, input.patientId);
  const patient = await attendingPatient(actor, input.patientId);
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  if (!Object.hasOwn(KIND_LABEL, input.kind)) throw new Invalid("Choose the kind of admission.");
  if (!(await openDepartments([branch.id])).some((d) => d.id === input.departmentId)) throw new Invalid("Choose a department of this branch.");
  await requireDoctor(input.departmentId, input.mainDoctorId);
  const second = await secondDoctorOf(branch.id, input.secondDoctor, input.mainDoctorId);
  const attendant = attendantOf(input);
  const estimate = input.estimate?.amount.trim() ? { amount: amountOf(input.estimate.amount, "Estimate"), details: optional(input.estimate.details, "Estimate details", 1000) } : null;
  if (estimate) await requireAtBranch(actor, "billing", "create", branch.id);
  if (estimate?.amount.lte(0)) throw new Invalid("Enter the estimated amount, or leave it empty.");
  const advance = input.advance?.amount.toString().trim() ? [input.advance] : [];

  const work = async (tx: Tx) => {
    await lock(tx, `attend:${patient.id}`);
    const repeated = await tx.admission.findUnique({ where: { requestKey: input.requestKey } });
    if (repeated) return { id: repeated.id, number: repeated.number, repeated: true };
    if (!(await patientWorkState(patient.id, new Date(), tx)).open) throw new Invalid("This patient record is closed. Open the current record.");
    const already = await openFor(tx, patient.id);
    if (already) throw new Invalid(`This patient is already admitted (${already.number}).`);
    const request = await tx.admissionRequest.findFirst({ where: { ...same(patient.id), branchId: branch.id, status: "REQUESTED" }, orderBy: { createdAt: "desc" } });
    const diagnosis = optional(input.diagnosis, "Provisional diagnosis", 300) ?? request?.reason;
    if (!diagnosis) throw new Invalid("Enter the provisional diagnosis the doctor gave.");
    const payer = await payerFor(tx, branch.hospitalId, patient.id, { payerId: input.payerId ?? "", coverageId: input.coverageId || null }, true);
    await lockBed(tx, input.bedId);
    const { visit, encounter } = await openInpatientVisit(tx, actor, { patientId: patient.id, branchId: branch.id, departmentId: input.departmentId, providerId: input.mainDoctorId });
    const account = await openAccount(tx, actor.userId, visit, payer ? { payerId: payer.id, coverageId: input.coverageId || null } : null);
    // Never before the payer's period, or the first day would be charged to the patient.
    const admittedAt = new Date(Math.max(Date.now(), account.createdAt.getTime()));
    const admission = await tx.admission.create({ data: {
      number: await nextNumber(tx, branch.id, "IP"), patientId: patient.id, visitId: visit.id, branchId: branch.id, accountId: account.id, departmentId: input.departmentId, requestId: request?.id,
      encounterId: encounter.id, kind: input.kind as AdmissionKind, mainDoctorId: input.mainDoctorId, secondDoctorId: second?.doctorId, ...attendant, diagnosis, admittedAt,
      expectedDischargeOn: expectedDate(input.expectedDischargeOn, admittedAt, branch.timezone), requestKey: input.requestKey, createdById: actor.userId,
    } });
    await occupyBed(tx, actor, { admissionId: admission.id, patientId: patient.id, bedId: input.bedId, branchId: branch.id, at: admittedAt });
    // The ward's nurses and the second doctor may belong to other departments.
    if (bed.location.departmentId) await joinDepartment(tx, actor, visit, bed.location.departmentId, null);
    if (second) await joinDepartment(tx, actor, visit, second.departmentId, second.doctorId);
    if (request) await tx.admissionRequest.update({ where: { id: request.id }, data: { status: "ADMITTED", version: { increment: 1 }, updatedById: actor.userId } });
    await chargeAdmission(tx, actor, { ...admission, hospitalId: branch.hospitalId });
    if (estimate) await tx.estimate.create({ data: { ...estimate, patientId: patient.id, branchId: branch.id, visitId: visit.id, createdById: actor.userId } });
    if (advance.length) await takePayment(tx, actor, account.id, { tenders: advance, kind: "ADVANCE", requestKey: input.requestKey });
    const above = await aboveEntitlement(tx, branch, bed.bedTypeId, payer?.bedTypeId ?? null);
    await addEvent(tx, actor, admission.id, "admitted", { bedId: input.bedId, doctorId: input.mainDoctorId, ...(above ? { aboveBedTypeId: payer!.bedTypeId } : {}) });
    await auditAdmission(tx, actor, "admission.admitted", admission);
    await announce(tx, "bed", branch.id, admission.id);
    await announce(tx, "ward", branch.id, admission.id);
    return { id: admission.id, number: admission.number, repeated: false };
  };
  return getDb().$transaction(work, { timeout: 20_000 }).catch((error) => { throw explained(error); });
}

// ───── Changes during the stay ─────

/** Moves the patient. The old bed is left to be cleaned; the new ward's department joins the care. */
export async function transferBed(actor: Actor, id: string, input: { bedId: string; reason: string; version: number }) {
  const admission = await writableAdmission(actor, id);
  const reason = text(input.reason, "Reason", 300);
  if (!uuid(input.bedId)) throw new Invalid("Choose a bed.");
  const place = { id: admission.branchId, hospitalId: admission.branch.hospitalId };
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    await touchAdmission(tx, actor, id, input.version);
    await lockBed(tx, input.bedId);
    const at = new Date();
    if (await tx.bedStay.count({ where: { admissionId: id, bedId: input.bedId, toAt: null } })) throw new Invalid("The patient is already in that bed.");
    const from = await vacateBed(tx, actor, id, at);
    const bed = await occupyBed(tx, actor, { admissionId: id, patientId: admission.patientId, bedId: input.bedId, branchId: admission.branchId, at, reason });
    if (bed.location.departmentId) await joinDepartment(tx, actor, { id: admission.visitId, patientId: admission.patientId, branchId: admission.branchId }, bed.location.departmentId, null);
    const payer = await payerAt(admission.accountId, at, tx);
    const above = await aboveEntitlement(tx, place, bed.bedTypeId, payer?.payer.bedTypeId ?? null);
    await addEvent(tx, actor, id, "bed_changed", { fromBedId: from?.bedId ?? null, toBedId: bed.id, ...(above ? { aboveBedTypeId: payer!.payer.bedTypeId } : {}) }, reason);
    await auditAdmission(tx, actor, "admission.bed_changed", admission);
    await announce(tx, "bed", admission.branchId, id);
    return { above };
  }).catch((error) => { throw explained(error); });
}

/**
 * Changes the main and second doctor. The new doctor's department gets an encounter under way, which
 * is what opens the patient to them; whoever cared for the patient so far still can.
 */
export async function changeDoctors(actor: Actor, id: string, input: { main: string; second?: string; reason: string; version: number }) {
  const admission = await writableAdmission(actor, id);
  const reason = text(input.reason, "Reason", 300);
  const main = await secondDoctorOf(admission.branchId, input.main, "");
  if (!main) throw new Invalid("Choose the main doctor.");
  const second = await secondDoctorOf(admission.branchId, input.second, main.doctorId);
  const visit = { id: admission.visitId, patientId: admission.patientId, branchId: admission.branchId };
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const mainChanged = main.doctorId !== admission.mainDoctorId || main.departmentId !== admission.departmentId;
    if (!mainChanged && (second?.doctorId ?? null) === admission.secondDoctorId) throw new Invalid("Nothing was changed.");
    let encounterId = admission.encounterId;
    if (mainChanged) encounterId = (await changeInpatientDoctor(tx, actor, visit, { departmentId: main.departmentId, providerId: main.doctorId }, "Main doctor changed")).id;
    if (second && second.doctorId !== admission.secondDoctorId) await joinDepartment(tx, actor, visit, second.departmentId, second.doctorId);
    await touchAdmission(tx, actor, id, input.version, { mainDoctorId: main.doctorId, departmentId: main.departmentId, secondDoctorId: second?.doctorId ?? null, encounterId });
    if (mainChanged) await addEvent(tx, actor, id, "doctor_changed", { fromDoctorId: admission.mainDoctorId, toDoctorId: main.doctorId }, reason);
    if ((second?.doctorId ?? null) !== admission.secondDoctorId) await addEvent(tx, actor, id, "second_doctor_changed", { fromDoctorId: admission.secondDoctorId, toDoctorId: second?.doctorId ?? null }, reason);
    await auditAdmission(tx, actor, "admission.doctor_changed", admission);
    await announce(tx, "ward", admission.branchId, id);
  });
}

/** The attendant and the expected day of discharge. */
export async function changeDetails(actor: Actor, id: string, input: { attendantName: string; attendantRelation: string; attendantPhone: string; expectedDischargeOn: string; version: number }) {
  const admission = await writableAdmission(actor, id);
  const data = { ...attendantOf(input), expectedDischargeOn: expectedDate(input.expectedDischargeOn, admission.admittedAt, admission.branch.timezone) };
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    await touchAdmission(tx, actor, id, input.version, data);
    await addEvent(tx, actor, id, "details_changed");
    await auditAdmission(tx, actor, "admission.details_changed", admission);
    await announce(tx, "bed", admission.branchId, id);
  });
}

/** From now on this payer pays. Days and charges before now keep the payer they had. */
export async function changeAdmissionPayer(actor: Actor, id: string, input: { payerId: string; coverageId?: string }) {
  const admission = await admissionInReach(actor, id);
  if (admission.status !== "ADMITTED") throw new Invalid("This admission has ended.");
  await requireAtBranch(actor, "billing", "create", admission.branchId);
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    await lockAccount(tx, admission.accountId);
    if (input.payerId && !(uuid(input.payerId) && await tx.payer.count({ where: { id: input.payerId, allowsIp: true } }))) throw new Invalid("This payer does not pay for in-patients.");
    const before = await payerAt(admission.accountId, new Date(), tx);
    if ((before?.payerId ?? "") === input.payerId && (before?.coverageId ?? "") === (input.coverageId ?? "")) throw new Invalid("That is already the payer.");
    await changePayer(actor, admission.accountId, { payerId: input.payerId, coverageId: input.coverageId || null }, tx);
    await addEvent(tx, actor, id, "payer_changed", { fromPayerId: before?.payerId ?? null, toPayerId: input.payerId || null });
  });
}

/** A new estimate for the patient, given again when the plan changes. */
export async function addEstimate(actor: Actor, id: string, input: { amount: string; details: string }) {
  const admission = await admissionInReach(actor, id);
  await requireAtBranch(actor, "billing", "create", admission.branchId);
  const data = { amount: amountOf(input.amount, "Estimate"), details: optional(input.details, "Estimate details", 1000) };
  if (data.amount.lte(0)) throw new Invalid("Enter the estimated amount.");
  return getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    const last = await tx.estimate.findFirst({ where: { visitId: admission.visitId }, orderBy: { createdAt: "desc" } });
    if (last && last.amount.eq(data.amount) && last.details === data.details) return last;
    const estimate = await tx.estimate.create({ data: { ...data, patientId: admission.patientId, branchId: admission.branchId, visitId: admission.visitId, createdById: actor.userId } });
    await addEvent(tx, actor, id, "estimate_given", { estimateId: estimate.id });
    await auditAdmission(tx, actor, "admission.estimate_given", admission);
    return estimate;
  });
}

// ───── Reading ─────

const detail = {
  id: true, number: true, patientId: true, visitId: true, branchId: true, accountId: true, encounterId: true, departmentId: true, kind: true, status: true, version: true,
  mainDoctorId: true, secondDoctorId: true, attendantName: true, attendantRelation: true, attendantPhone: true, diagnosis: true, admittedAt: true, expectedDischargeOn: true,
  dischargeDecidedAt: true, dischargedAt: true, outcome: true,
  branch: { select: { name: true, hospitalId: true, timezone: true } }, department: { select: { name: true } }, mainDoctor: { select: { name: true } }, secondDoctor: { select: { name: true } },
  visit: { select: { visitNumber: true, caseType: true } }, account: { select: { number: true, creditLimit: true, version: true, status: true } },
  bedStays: { orderBy: { fromAt: "desc" as const }, select: { id: true, fromAt: true, toAt: true, reason: true, bed: { select: { id: true, code: true, bedType: { select: { name: true, isCritical: true } }, location: { select: { name: true } } } } } },
} satisfies Prisma.AdmissionSelect;

/** One admission for its page, or null when there is none or it is out of reach. */
export async function getAdmission(actor: Actor, id: string) {
  const access = await authorize(actor, "admission", "read");
  const admission = uuid(id) ? await getDb().admission.findFirst({ where: { AND: [{ id }, admissionWhere(access)] }, select: detail }) : null;
  if (!admission) return null;
  const [payer] = await Promise.all([
    payerAt(admission.accountId),
    recordAudit({ ...by(actor), action: "admission.view", outcome: "SUCCESS", entityType: "admission", entityId: id, patientId: admission.patientId, branchId: admission.branchId }),
  ]);
  const may = (action: "update" | "create" | "approve") => permits(actor, "admission", action, { hospitalId: admission.branch.hospitalId, branchId: admission.branchId });
  return {
    ...admission, bed: admission.bedStays.find((s) => !s.toAt)?.bed ?? null, payer: payer ? { id: payer.payerId, name: payer.payer.name, coverageId: payer.coverageId, policy: payer.coverage?.policyNumber ?? null } : null,
    /** Only shows forms; each action checks again. */
    mayUpdate: admission.status === "ADMITTED" && may("update"), mayCancel: admission.status === "ADMITTED" && may("approve"),
  };
}
export type AdmissionDetail = NonNullable<Awaited<ReturnType<typeof getAdmission>>>;

/** The history of an admission in words, newest first. */
export async function admissionHistory(actor: Actor, id: string) {
  await admissionInReach(actor, id);
  const events = await getDb().admissionEvent.findMany({ where: { admissionId: id }, orderBy: { createdAt: "desc" }, take: 100 });
  const ids = (names: string[]) => [...new Set(events.flatMap((e) => names.flatMap((n) => (e.details as Record<string, string | null> | null)?.[n] ?? [])))];
  const [users, beds, payers, types] = await Promise.all([
    getDb().user.findMany({ where: { id: { in: [...ids(["fromDoctorId", "toDoctorId", "doctorId"]), ...events.flatMap((e) => e.createdById ?? [])] } }, select: { id: true, name: true } }),
    getDb().bed.findMany({ where: { id: { in: ids(["fromBedId", "toBedId", "bedId"]) } }, select: { id: true, code: true } }),
    getDb().payer.findMany({ where: { id: { in: ids(["fromPayerId", "toPayerId"]) } }, select: { id: true, name: true } }),
    getDb().bedType.findMany({ where: { id: { in: ids(["aboveBedTypeId"]) } }, select: { id: true, name: true } }),
  ]);
  const user = new Map(users.map((u) => [u.id, u.name])), bed = new Map(beds.map((b) => [b.id, b.code])), payer = new Map(payers.map((p) => [p.id, p.name])), type = new Map(types.map((t) => [t.id, t.name]));
  const words = (kind: string, d: Record<string, string | null>) => {
    const above = d.aboveBedTypeId ? `, above the payer's ${type.get(d.aboveBedTypeId)}` : "";
    switch (kind) {
      case "admitted": return `Admitted to bed ${bed.get(d.bedId!)}${above}, under ${user.get(d.doctorId!)}`;
      case "bed_changed": return `Moved from bed ${bed.get(d.fromBedId ?? "") ?? "—"} to ${bed.get(d.toBedId!)}${above}`;
      case "doctor_changed": return `Main doctor changed from ${user.get(d.fromDoctorId!)} to ${user.get(d.toDoctorId!)}`;
      case "second_doctor_changed": return d.toDoctorId ? `Second doctor: ${user.get(d.toDoctorId)}` : "Second doctor removed";
      case "payer_changed": return `Payer changed from ${payer.get(d.fromPayerId ?? "") ?? "the patient"} to ${payer.get(d.toPayerId ?? "") ?? "the patient"}`;
      case "estimate_given": return "Estimate given";
      case "details_changed": return "Attendant or expected discharge changed";
      // Other parts of the hospital add their own steps; their names read as words.
      default: return kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll("_", " ");
    }
  };
  return events.map((e) => ({ id: e.id, at: e.createdAt, by: user.get(e.createdById ?? "") ?? "—", text: words(e.type, (e.details ?? {}) as Record<string, string | null>), note: e.note }));
}

/** Choices for moving the patient, changing doctors and changing payer, read when those forms are shown. */
export async function changeChoices(actor: Actor, id: string) {
  const admission = await admissionInReach(actor, id);
  const place = { id: admission.branchId, hospitalId: admission.branch.hospitalId };
  const [beds, people, rates] = await Promise.all([vacantBeds(actor, admission.branchId, admission.patientId), doctorChoices(admission.branchId), bedTypeRates(place)]);
  const payer = await payerAt(admission.accountId);
  return { beds, ...people, allowedRate: payer?.payer.bedTypeId ? rates.get(payer.payer.bedTypeId)?.toNumber() ?? null : null };
}
export async function payerChange(actor: Actor, id: string) {
  const admission = await admissionInReach(actor, id);
  await requireAtBranch(actor, "billing", "create", admission.branchId);
  return payerChoices(admission.branch.hospitalId, admission.patientId);
}

export const latestEstimate = async (actor: Actor, id: string) => {
  const { visitId } = await admissionInReach(actor, id);
  return getDb().estimate.findFirst({ where: { visitId }, orderBy: { createdAt: "desc" } });
};

/** Admissions of a branch, newest first: those in a bed now, or all recent ones. */
export async function listAdmissions(actor: Actor, input: { branchId: string; all?: boolean; mine?: boolean }) {
  const access = await authorize(actor, "admission", "read");
  const rows = await getDb().admission.findMany({
    where: { AND: [admissionWhere(access), { branchId: input.branchId }, input.all ? {} : { status: "ADMITTED" }, input.mine ? { OR: [{ mainDoctorId: actor.userId }, { secondDoctorId: actor.userId }] } : {}] },
    select: { id: true, number: true, patientId: true, status: true, kind: true, admittedAt: true, dischargedAt: true, expectedDischargeOn: true, department: { select: { name: true } }, mainDoctor: { select: { name: true } },
      bedStays: { where: { toAt: null }, select: { bed: { select: { code: true, location: { select: { name: true } } } } } } },
    orderBy: { admittedAt: "desc" }, take: 50,
  });
  await recordAudit({ ...by(actor), action: "admission.list", outcome: "SUCCESS", entityType: "admission", branchId: input.branchId, metadata: { results: rows.length } });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, bed: r.bedStays[0]?.bed ?? null, patient: labels.get(r.patientId) ?? null }));
}

/** What has been done for an admission that a cancellation would hide. Empty when it may be cancelled. */
async function doneFor(tx: Tx, a: { id: string; visitId: string; accountId: string }): Promise<string[]> {
  const [bills, paid, orders, doses, medicines, surgeries, records] = await Promise.all([
    tx.bill.count({ where: { accountId: a.accountId } }),
    tx.payment.groupBy({ by: ["kind"], where: { accountId: a.accountId }, _sum: { amount: true } }),
    tx.serviceRequest.count({ where: { visitId: a.visitId, status: { not: "CANCELLED" } } }),
    tx.medicineAdministration.count({ where: { admissionId: a.id } }),
    tx.pharmacySale.count({ where: { accountId: a.accountId } }),
    tx.surgeryBooking.count({ where: { visitId: a.visitId, status: { not: "CANCELLED" } } }),
    tx.clinicalRecord.count({ where: { visitId: a.visitId, clinicalRecordVersions: { some: { status: "SIGNED" } } } }),
  ]);
  const held = paid.reduce((t, p) => t + Number(p._sum.amount ?? 0) * (p.kind === "REFUND" ? -1 : 1), 0);
  return [
    ...(bills ? ["a bill was issued"] : []), ...(held > 0 ? ["money was taken and has to be refunded first"] : []), ...(orders ? ["tests or services were ordered"] : []),
    ...(doses || medicines ? ["medicines were given"] : []), ...(surgeries ? ["a surgery is booked"] : []), ...(records ? ["a note was signed"] : []),
  ];
}

/**
 * An admission made by mistake: the wrong patient, or one who never came to the ward. Its bed days are
 * taken back and it stays in the records as cancelled. Once anything was done it ends by discharge.
 */
export async function cancelAdmission(actor: Actor, id: string, input: { reason: string; version: number }) {
  const a = await admissionInReach(actor, id);
  await requirePermission(actor, "admission", "approve", { hospitalId: a.branch.hospitalId, branchId: a.branchId, patientId: a.patientId });
  const reason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    await lockAdmission(tx, id);
    await lockAccount(tx, a.accountId);
    const done = await doneFor(tx, a);
    if (done.length) throw new Invalid(`This admission cannot be cancelled: ${done.join("; ")}. Discharge the patient instead.`);
    await touchAdmission(tx, actor, id, input.version, { status: "CANCELLED" });
    const charges = await tx.charge.findMany({ where: { accountId: a.accountId, reversesId: null, reversals: { none: {} } }, select: { id: true } });
    if (charges.length) await takeBack(tx, actor.userId, a.accountId, charges.map((c) => ({ chargeId: c.id })), { reason, source: { type: "admission_cancelled", id } });
    const stay = await vacateBed(tx, actor, id, new Date());
    for (const e of await tx.encounter.findMany({ where: { visitId: a.visitId, status: { in: ["PLANNED", "IN_PROGRESS"] } } })) {
      await changeEncounter(tx, actor, e, e.status === "PLANNED" ? "CANCELLED" : "COMPLETED", "Admission cancelled");
    }
    await endVisit(tx, actor, a.visitId);
    await tx.prescription.updateMany({ where: { admissionId: id, status: "DRAFT" }, data: { status: "CANCELLED", version: { increment: 1 }, updatedById: actor.userId } });
    await tx.admissionRequest.updateMany({ where: { admission: { id } }, data: { status: "CANCELLED", cancelReason: reason, version: { increment: 1 }, updatedById: actor.userId } });
    await tx.patientAccount.update({ where: { id: a.accountId }, data: { status: "CLOSED", version: { increment: 1 }, updatedById: actor.userId } });
    await addEvent(tx, actor, id, "admission_cancelled", { bedId: stay?.bedId ?? null }, reason);
    await auditAdmission(tx, actor, "admission.cancelled", a);
    for (const topic of ["bed", "ward", "billing"] as const) await announce(tx, topic, a.branchId, id);
  }, { timeout: 20_000 });
}

/**
 * Radiology: booking a room, doing the scan, Form F for ultrasound in pregnancy, and the report.
 * Technicians book and do scans; only a Radiologist writes and signs a report or Form F.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, auditDenied, authorize, permits, type Actor } from "@/modules/access/service";
import { addDays, dateTimeIn, isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { orderPaid, ordersPaid } from "@/modules/billing/gates";
import { announce } from "@/modules/events/service";
import { OPEN_TASK } from "@/modules/laboratory/policy";
import { patientLabels, searchPatients } from "@/modules/patients/service";
import { SCANS_PER_ORDER } from "@/modules/images/policy";
import { keepImage, readImage, scansOf, withdrawImage } from "@/modules/images/service";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { currentOf, recordFor, saveDraft, type Content } from "@/modules/records/service";
import { ageText, type RadiologyContent } from "@/modules/results/policy";
import {
  by, departmentsOf, findOrders, lockOrder, orderOf, requireNotice, requireOpen, reportOfRequest, resultsOf, saved, SERVICE, signReport, uuid, type Hit, type Order,
} from "@/modules/results/service";
import { scanCautions } from "@/modules/results/cautions";
import { settingOf } from "@/modules/settings/service";
import { advanceRequest } from "@/modules/work/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";
import { refusedBy } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import {
  FORM_F_LABELS, FORM_F_PROCEDURES, missingInFormF, PREGNANCY_SCAN, SCAN_STATES, scanStateOf, starterTemplates, tellsSex, type FormF, type ScanState, type Template,
} from "./policy";

type Tx = Prisma.TransactionClient;
const PAGE = 50;
const STALE = "Someone else changed this scan. Reload and look again.";

async function radiologyOf(actor: Actor, branchId: string) {
  const departments = (await departmentsOf(actor, "radiology")).filter((d) => d.branchId === branchId).map((d) => d.id);
  if (!departments.length) {
    await auditDenied(actor, "result", "update");
    throw new AccessDenied();
  }
  return departments;
}

const listSelect = {
  id: true, status: true, dueAt: true, patientId: true, requestId: true,
  sourceDepartment: { select: { name: true } }, service: { select: { name: true, category: true } },
  request: { select: {
    number: true, priority: true, createdAt: true, orderedBy: { select: { name: true } }, requestedBy: { select: { name: true } },
    imagingStudy: { select: { number: true, status: true, scheduledStart: true, room: { select: { name: true } } } }, pcpndtForm: { select: { signedAt: true } },
    clinicalRecords: { where: { type: "RADIOLOGY_REPORT" as const }, select: { id: true, clinicalRecordVersions: { select: { status: true } } } },
  } },
} satisfies Prisma.WorkItemSelect;

const hasReport: Prisma.ServiceRequestWhereInput = { clinicalRecords: { some: { type: "RADIOLOGY_REPORT", clinicalRecordVersions: { some: {} } } } };
const signed: Prisma.ServiceRequestWhereInput = { clinicalRecords: { some: { type: "RADIOLOGY_REPORT", clinicalRecordVersions: { some: { status: "SIGNED" } } } } };
const open = { status: { in: OPEN_TASK } };
/** The same states as `scanStateOf`, as a question to the database. */
const STATE_WHERE: Record<ScanState, Prisma.WorkItemWhereInput> = {
  TO_BOOK: { ...open, request: { OR: [{ imagingStudy: null }, { imagingStudy: { status: "CANCELLED" } }] } },
  BOOKED: { ...open, request: { imagingStudy: { status: "BOOKED" } } },
  UNDER_WAY: { ...open, request: { imagingStudy: { status: "IN_PROGRESS" } } },
  DONE: { ...open, request: { imagingStudy: { status: "DONE" }, NOT: hasReport } },
  REPORTED: { ...open, request: { imagingStudy: { status: "DONE" }, AND: [hasReport] } },
  SIGNED: { status: { notIn: OPEN_TASK }, request: signed },
  CLOSED: { status: { notIn: OPEN_TASK }, request: { NOT: signed } },
};

/** Everything still open, urgent first, then what was finished today. A date shows scans ordered or booked that day. */
export async function scanList(actor: Actor, branch: { id: string; timezone: string }, filter: { state?: string; serviceId?: string; date?: string } = {}) {
  const departments = await radiologyOf(actor, branch.id);
  const db = getDb();
  const state = filter.state && Object.hasOwn(SCAN_STATES, filter.state) ? filter.state as ScanState : null;
  const date = filter.date && isDate(filter.date) ? filter.date : null;
  const day = (of: string) => ({ gte: zonedTime(of, 0, branch.timezone), lt: zonedTime(addDays(of, 1), 0, branch.timezone) });
  const find = (extra: Prisma.WorkItemWhereInput, orderBy: Prisma.WorkItemOrderByWithRelationInput[]) => db.workItem.findMany({
    where: { AND: [
      { branchId: branch.id, visitId: { not: null }, requestId: { not: null }, destinationDepartmentId: { in: departments }, service: SERVICE.radiology }, extra,
      ...(filter.serviceId && uuid(filter.serviceId) ? [{ serviceId: filter.serviceId }] : []), ...(state ? [STATE_WHERE[state]] : []),
      ...(date ? [{ OR: [{ createdAt: day(date) }, { request: { imagingStudy: { scheduledStart: day(date) } } }] }] : []),
    ] }, select: listSelect, orderBy, take: PAGE,
  });
  const [unfinished, finished, scans] = await Promise.all([
    find(open, [{ priority: "desc" }, { createdAt: "asc" }]),
    find({ status: { notIn: OPEN_TASK }, ...(date ? {} : { updatedAt: day(localParts(new Date(), branch.timezone).date) }) }, [{ updatedAt: "desc" }]),
    db.service.findMany({ where: { isActive: true, ...SERVICE.radiology }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const rows = [...unfinished, ...finished].slice(0, PAGE);
  const [labels, due] = await Promise.all([
    patientLabels(actor, rows.map((r) => r.patientId)), ordersPaid(rows.filter((r) => OPEN_TASK.includes(r.status)).map((r) => r.requestId!)),
  ]);
  await recordAudit({ ...by(actor), action: "radiology.list", outcome: "SUCCESS", entityType: "work_item", branchId: branch.id, metadata: { results: rows.length } });
  return {
    scans, state, date, more: unfinished.length + finished.length > PAGE,
    rows: rows.map((r) => {
      const versions = r.request!.clinicalRecords.flatMap((c) => c.clinicalRecordVersions.map((v) => v.status));
      const now = scanStateOf({ status: r.status, study: r.request!.imagingStudy?.status ?? null, versions });
      const waiting = now === "TO_BOOK" || now === "BOOKED";
      return {
        requestId: r.requestId!, number: r.request!.number, scan: r.service.name, state: now, priority: r.request!.priority, orderedAt: r.request!.createdAt,
        orderedBy: (r.request!.orderedBy ?? r.request!.requestedBy).name, from: r.sourceDepartment.name, patient: labels.get(r.patientId) ?? null,
        booked: now === "BOOKED" && r.request!.imagingStudy!.scheduledStart ? { at: r.request!.imagingStudy!.scheduledStart, room: r.request!.imagingStudy!.room?.name ?? null } : null,
        paymentDue: waiting && due.get(r.requestId!)?.paid === false, overdue: OPEN_TASK.includes(r.status) && !!r.dueAt && r.dueAt < new Date(), blocked: r.status === "BLOCKED",
        needsFormF: waiting && r.service.category === PREGNANCY_SCAN && !r.request!.pcpndtForm?.signedAt,
        correcting: now === "SIGNED" && versions.includes("DRAFT"), corrected: versions.filter((v) => v === "SIGNED").length > 1, recordId: r.request!.clinicalRecords[0]?.id ?? null,
      };
    }),
  };
}
export type ScanRow = Awaited<ReturnType<typeof scanList>>["rows"][number];

/** By Patient ID, name, mobile, study number or order number. */
export async function findScanOrders(actor: Actor, branchId: string, query: string): Promise<Hit[]> {
  await authorize(actor, "result", "update");
  const departments = await radiologyOf(actor, branchId);
  const typed = query.trim().toUpperCase();
  if (typed.length < 2 || typed.length > 80) return [];
  const patients = await searchPatients(actor, query);
  const rows = await findOrders("radiology", departments, branchId, { OR: [
    { patientId: { in: patients.map((p) => p.id) } }, { request: { OR: [{ number: typed }, { imagingStudy: { number: { endsWith: typed, mode: "insensitive" } } }] } },
  ] });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.filter((r) => labels.has(r.patientId)).map((r) => ({
    requestId: r.requestId!, title: `${labels.get(r.patientId)!.name} · ${labels.get(r.patientId)!.uhid}`,
    detail: `${r.service.name} · ${r.request!.number} · ${dateTimeIn(r.createdAt, r.request!.branch.timezone)}`,
  }));
}

/** Doctors of the branch, any of whom may approve a scan after a "yes". */
async function approversOf(order: Order) {
  const departments = await getDb().department.findMany({ where: { branchId: order.branchId, isActive: true }, select: { id: true } });
  return [...new Map((await doctorsIn(departments.map((d) => d.id))).map((d) => [d.id, d.name]))].map(([id, name]) => ({ id, name }));
}

const roomsOf = (order: Order) => getDb().location.findMany({
  where: { branchId: order.branchId, departmentId: order.destinationDepartmentId, type: "ROOM", isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" },
});
const ageOf = (order: Order, at: Date) =>
  ageText(order.patient.dateOfBirth, localParts(at, order.request.branch.timezone).date);

/** One order with its booking, form, report and the templates to start from. */
export async function openScan(actor: Actor, requestId: string) {
  const order = await orderOf(actor, "radiology", requestId);
  const { request } = order;
  const record = request.clinicalRecords[0];
  const study = request.imagingStudy?.status === "CANCELLED" ? null : request.imagingStudy;
  const maySign = permits(actor, "result", "approve", { branchId: order.branchId, departmentId: order.destinationDepartmentId });
  const [current, rooms, questions, diagnoses, templates, due, earlier, cautions, needsDoctor, approvers] = await Promise.all([
    record ? currentOf(record.id) : { signed: null, draft: null, versions: [] },
    roomsOf(order),
    settingOf("radiology.safetyQuestions", { hospitalId: request.branch.hospitalId }),
    // The diagnosis is for radiology to see; the doctor's note is not.
    getDb().diagnosis.findMany({ where: { visitId: request.visitId, status: "ACTIVE" }, select: { id: true, description: true, kind: true }, orderBy: [{ rank: "asc" }, { createdAt: "asc" }] }),
    maySign ? getDb().reportTemplate.findMany({
      where: { hospitalId: request.branch.hospitalId, type: "RADIOLOGY_REPORT", isActive: true, OR: [{ serviceId: null }, { serviceId: order.service.id }] }, orderBy: { name: "asc" },
    }) : [],
    ordersPaid([requestId]),
    resultsOf(actor, order.patient.mergedIntoId ?? order.patientId, 20),
    scanCautions(order.patient.mergedIntoId ?? order.patientId, requestId), settingOf("radiology.yesNeedsDoctor", { hospitalId: request.branch.hospitalId }), approversOf(order),
  ]);
  await recordAudit({ ...by(actor), action: "radiology.order.open", outcome: "SUCCESS", entityType: "service_request", entityId: requestId, patientId: order.patientId, branchId: order.branchId });
  const field = (content: Prisma.JsonValue, name: string) => String((content as Record<string, unknown> | null)?.[name] ?? "");
  const own = templates.map((t): Template => ({ name: t.name, technique: field(t.content, "technique"), findings: field(t.content, "findings"), impression: field(t.content, "impression") }));
  const reported = current.draft ?? current.signed;
  return {
    /** The next quarter of an hour, for a new booking. */
    nextSlot: new Date(Math.ceil(Date.now() / 900_000) * 900_000),
    order, study, rooms, questions, cautions, needsDoctor, approvers, diagnoses, maySign, age: ageOf(order, study?.performedAt ?? new Date()), recordId: record?.id ?? null, paymentDue: due.get(requestId)?.paid === false,
    draft: current.draft, signed: current.signed, versions: current.versions, content: (reported?.content ?? null) as unknown as RadiologyContent | null,
    templates: own.length ? own : starterTemplates(order.service.name), pregnancy: order.service.category === PREGNANCY_SCAN,
    formF: request.pcpndtForm ? { ...request.pcpndtForm, content: request.pcpndtForm.content as unknown as FormF } : null,
    images: await scansOf(requestId),
    earlier: earlier.filter((r) => r.kind === "radiology" && r.requestId !== requestId),
    state: scanStateOf({ status: order.status, study: study?.status ?? null, versions: current.versions.map((v) => v.status) }),
    history: [diagnoses.map((d) => d.description).join("; "), request.clinicalNote].filter(Boolean).join("\n"),
  };
}

// ───── Pictures ─────

/** Radiology sees the pictures of its own orders; others with a signed report they may open. */
export async function mayOpenScan(actor: Actor, requestId: string): Promise<boolean> {
  const departments = (await departmentsOf(actor, "radiology")).map((d) => d.id);
  if (departments.length && await getDb().workItem.count({ where: { requestId, destinationDepartmentId: { in: departments }, service: SERVICE.radiology } })) return true;
  return !!(await reportOfRequest(actor, requestId));
}

export async function addScanImage(actor: Actor, requestId: string, file: unknown) {
  const order = await orderOf(actor, "radiology", requestId);
  // A picture of a foetus may show its sex, which the law forbids telling.
  if (order.service.category === PREGNANCY_SCAN) throw new Invalid("Pictures of pregnancy scans are not kept here.");
  if (!order.request.imagingStudy?.performedAt) throw new Invalid("The scan is not done yet.");
  const image = await readImage(file, "SCAN");
  await getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    if (await tx.storedImage.count({ where: { serviceRequestId: requestId, withdrawnAt: null } }) >= SCANS_PER_ORDER) throw new Invalid(`Up to ${SCANS_PER_ORDER} pictures for one scan.`);
    await keepImage(tx, actor, "SCAN", { serviceRequestId: requestId }, image, { patientId: order.patientId, branchId: order.branchId });
    await announce(tx, "order", order.branchId, requestId);
  });
}

export async function removeScanImage(actor: Actor, requestId: string, imageId: string, reason: string) {
  const order = await orderOf(actor, "radiology", requestId);
  if (!uuid(imageId)) throw new Invalid("No such picture.");
  await getDb().$transaction((tx) => withdrawImage(tx, actor, imageId, { serviceRequestId: requestId }, reason, { patientId: order.patientId, branchId: order.branchId }));
}

// ───── Booking and doing the scan ─────

/** The order's study after `lockOrder`, with the version the person saw. */
async function studyOf(tx: Tx, requestId: string, version: number) {
  const study = await tx.imagingStudy.findUnique({ where: { serviceRequestId: requestId } });
  if ((study?.version ?? 0) !== version) throw new Invalid(STALE);
  return study;
}

/** Changes the study, or makes it on first use. */
async function putStudy(tx: Tx, actor: Actor, order: Order, study: { id: string; version: number } | null, data: Omit<Prisma.ImagingStudyUncheckedUpdateInput, "version">) {
  const row = study
    ? await tx.imagingStudy.update({ where: { id: study.id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } })
    : await tx.imagingStudy.create({ data: {
      ...(data as Partial<Prisma.ImagingStudyUncheckedCreateInput>), number: await nextNumber(tx, order.branchId, "IMG"), serviceRequestId: order.request.id, patientId: order.patientId, branchId: order.branchId, createdById: actor.userId,
    } });
  await announce(tx, "order", order.branchId, order.request.id);
  return row;
}

export async function bookScan(actor: Actor, requestId: string, input: { roomId: string; at: string; minutes: number; version: number }) {
  const order = await orderOf(actor, "radiology", requestId);
  const rooms = await roomsOf(order);
  if (!rooms.some((r) => r.id === input.roomId)) throw new Invalid("Choose a room.");
  const [date, time] = input.at.split("T");
  const minute = parseClock((time ?? "").slice(0, 5));
  if (!isDate(date) || minute === null) throw new Invalid("Choose a date and time.");
  if (!Number.isInteger(input.minutes) || input.minutes < 5 || input.minutes > 240) throw new Invalid("A scan takes from 5 to 240 minutes.");
  const start = zonedTime(date, minute, order.request.branch.timezone);
  if (start.getTime() < Date.now() - 10 * 60_000) throw new Invalid("That time has passed.");
  if (start.getTime() > Date.now() + 180 * 86_400_000) throw new Invalid("Choose a date within 180 days.");
  try {
    return await getDb().$transaction(async (tx) => {
      await lockOrder(tx, requestId);
      await requireOpen(tx, order.id);
      const study = await studyOf(tx, requestId, input.version);
      if (study && study.status !== "BOOKED" && study.status !== "CANCELLED") throw new Invalid("This scan has already started.");
      const row = await putStudy(tx, actor, order, study, { status: "BOOKED", roomId: input.roomId, scheduledStart: start, scheduledEnd: new Date(start.getTime() + input.minutes * 60_000) });
      await saved(tx, actor, "imaging.booked", order, "imaging_study", row.id);
      return row;
    });
  } catch (error) {
    if (refusedBy(error, "imaging_study_no_overlap")) throw new Invalid("That room is taken at that time. Choose another time or room.");
    throw error;
  }
}

/** Frees the room. The order goes back to "To book". */
export async function cancelBooking(actor: Actor, requestId: string, version: number) {
  const order = await orderOf(actor, "radiology", requestId);
  await getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const study = await studyOf(tx, requestId, version);
    if (study?.status !== "BOOKED") throw new Invalid("There is no booking to cancel.");
    await putStudy(tx, actor, order, study, { status: "CANCELLED" });
    await saved(tx, actor, "imaging.booking_cancelled", order, "imaging_study", study.id);
  });
}

/** Refused without payment, without every safety answer, after a "yes" that nobody explained or no doctor approved, and for a pregnancy scan without a signed Form F. */
export async function startScan(actor: Actor, requestId: string, input: { answers: Record<string, string>; remark?: string; approvedById?: string; version: number }) {
  const order = await orderOf(actor, "radiology", requestId);
  const questions = await settingOf("radiology.safetyQuestions", { hospitalId: order.request.branch.hospitalId });
  if (questions.some((q) => input.answers[q] !== "yes" && input.answers[q] !== "no")) throw new Invalid("Answer every safety question.");
  const yes = questions.filter((q) => input.answers[q] === "yes"), remark = input.remark?.trim().slice(0, 300) || null;
  let approvedBy: { id: string; name: string } | undefined;
  if (yes.length) {
    if (!remark) throw new Invalid(`Answered yes: ${yes.join(" ")} Write why the scan may still be done.`);
    approvedBy = (await approversOf(order)).find((d) => d.id === input.approvedById);
    if (!approvedBy && await settingOf("radiology.yesNeedsDoctor", { hospitalId: order.request.branch.hospitalId })) throw new Invalid(`Answered yes: ${yes.join(" ")} Ask a doctor, and choose who approved the scan.`);
  }
  await getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    await requireOpen(tx, order.id);
    const study = await studyOf(tx, requestId, input.version);
    if (study && study.status !== "BOOKED" && study.status !== "CANCELLED") throw new Invalid("This scan has already started.");
    if (!(await orderPaid(tx, requestId)).paid) throw new Invalid("Payment is due. The patient pays at the billing counter first.");
    if (order.service.category === PREGNANCY_SCAN && !await tx.pcpndtForm.count({ where: { serviceRequestId: requestId, signedAt: { not: null } } })) {
      throw new Invalid("Form F must be complete and signed by the radiologist before this scan.");
    }
    // A cancelled booking must not hold its room again.
    const room = study?.status === "BOOKED" ? {} : { roomId: null, scheduledStart: null, scheduledEnd: null };
    const row = await putStudy(tx, actor, order, study, {
      ...room, status: "IN_PROGRESS", safetyAnswers: { answers: Object.fromEntries(questions.map((q) => [q, input.answers[q]])), remark, ...(approvedBy ? { approvedBy } : {}) },
    });
    await advanceRequest(tx, actor, requestId, { to: "IN_PROGRESS", departmentIds: [order.destinationDepartmentId] });
    await saved(tx, actor, "imaging.started", order, "imaging_study", row.id);
  });
}

export async function finishScan(actor: Actor, requestId: string, input: { films: number; version: number }) {
  const order = await orderOf(actor, "radiology", requestId);
  if (!Number.isInteger(input.films) || input.films < 0 || input.films > 50) throw new Invalid("Films used must be from 0 to 50.");
  await getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    await requireOpen(tx, order.id);
    const study = await studyOf(tx, requestId, input.version);
    if (study?.status !== "IN_PROGRESS") throw new Invalid("Start the scan first.");
    await putStudy(tx, actor, order, study, { status: "DONE", performedById: actor.userId, performedAt: new Date(), filmsUsed: input.films });
    await saved(tx, actor, "imaging.done", order, "imaging_study", study.id);
  });
}

// ───── Form F ─────

const requirePregnancyScan = (order: Order) => {
  if (order.service.category !== PREGNANCY_SCAN) throw new Invalid("Form F is only for ultrasound in pregnancy.");
};

/** What the record already knows, for a new form. */
export const formFDefaults = (scan: Awaited<ReturnType<typeof openScan>>): FormF => {
  const { patient, request } = scan.order;
  return {
    patientName: `${patient.givenName} ${patient.familyName ?? ""}`.trim(), age: scan.age, relativeName: "", address: [patient.addressLine, patient.city, patient.state].filter(Boolean).join(", "),
    livingSons: "", livingDaughters: "", referredBy: (request.orderedBy ?? request.requestedBy).name, lastPeriod: "", weeks: "", procedure: FORM_F_PROCEDURES[0], indication: "", resultTo: "",
    patientDeclared: false, doctorDeclared: false, date: localParts(new Date(), request.branch.timezone).date,
  };
};

/** The hospital's present indications and declarations. A saved form keeps the declarations it was saved with. */
export async function formFWords(hospitalId: string) {
  const [indications, patient, doctor] = await Promise.all([
    settingOf("radiology.formFIndications", { hospitalId }), settingOf("radiology.formFPatient", { hospitalId }), settingOf("radiology.formFDoctor", { hospitalId }),
  ]);
  return { indications, patient, doctor };
}

export async function saveFormF(actor: Actor, requestId: string, input: Omit<FormF, "patientName" | "age">, version: number) {
  const order = await orderOf(actor, "radiology", requestId);
  requirePregnancyScan(order);
  const short = (key: "relativeName" | "address" | "referredBy" | "resultTo") => {
    const value = input[key].trim();
    if (value.length > 300) throw new Invalid(`${FORM_F_LABELS[key]}: up to 300 characters.`);
    if (key === "resultTo" && tellsSex(value)) throw new Invalid("Write only who will be told the result.");
    return value;
  };
  const children = (key: "livingSons" | "livingDaughters") => {
    if (input[key] && !/^\d{1,2}$/.test(input[key])) throw new Invalid(`${FORM_F_LABELS[key]}: enter a number, 0 when none.`);
    return input[key];
  };
  if (input.weeks && !(/^\d{1,2}$/.test(input.weeks) && Number(input.weeks) <= 45)) throw new Invalid("Weeks of pregnancy: enter a number up to 45.");
  const today = localParts(new Date(), order.request.branch.timezone).date;
  if (input.lastPeriod && (!isDate(input.lastPeriod) || input.lastPeriod > today || input.lastPeriod < addDays(today, -320))) throw new Invalid("First day of last period: enter a date in the last 320 days.");
  if (!isDate(input.date) || input.date < today) throw new Invalid("Date of procedure: today or later.");
  if (input.procedure && !FORM_F_PROCEDURES.includes(input.procedure)) throw new Invalid("Choose a procedure from the list.");
  const words = await formFWords(order.request.branch.hospitalId);
  if (input.indication && !words.indications.includes(input.indication)) throw new Invalid("Choose an indication from the list.");
  // Name and age come from the record and cannot be typed.
  const content: FormF = {
    patientName: `${order.patient.givenName} ${order.patient.familyName ?? ""}`.trim(), age: ageOf(order, new Date()), relativeName: short("relativeName"), address: short("address"),
    livingSons: children("livingSons"), livingDaughters: children("livingDaughters"), referredBy: short("referredBy"), lastPeriod: input.lastPeriod, weeks: input.weeks,
    procedure: input.procedure, indication: input.indication, resultTo: short("resultTo"), patientDeclared: input.patientDeclared, doctorDeclared: input.doctorDeclared, date: input.date, patientWords: words.patient, doctorWords: words.doctor,
  };
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    await requireOpen(tx, order.id);
    const form = await tx.pcpndtForm.findUnique({ where: { serviceRequestId: requestId } });
    if (form?.signedAt) throw new Invalid("This form is signed and cannot be changed.");
    if ((form?.version ?? 0) !== version) throw new Invalid("Someone else changed this form. Reload and look again.");
    const data = content as unknown as Prisma.InputJsonObject;
    const row = form
      ? await tx.pcpndtForm.update({ where: { id: form.id }, data: { content: data, version: { increment: 1 }, updatedById: actor.userId } })
      : await tx.pcpndtForm.create({ data: { number: await nextNumber(tx, order.branchId, "FRMF"), serviceRequestId: requestId, patientId: order.patientId, branchId: order.branchId, content: data, createdById: actor.userId } });
    await saved(tx, actor, "form_f.saved", order, "pcpndt_form", row.id);
    return row;
  });
}

/** No blank is allowed. After this nobody can change the form. */
export async function signFormF(actor: Actor, requestId: string, version: number) {
  const order = await orderOf(actor, "radiology", requestId, "approve");
  requirePregnancyScan(order);
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    await requireOpen(tx, order.id);
    const form = await tx.pcpndtForm.findUnique({ where: { serviceRequestId: requestId } });
    if (!form) throw new Invalid("Fill in the form first.");
    if (form.signedAt) throw new Invalid("This form is already signed.");
    if (form.version !== version) throw new Invalid("Someone else changed this form. Reload and read it again.");
    const missing = missingInFormF(form.content as unknown as FormF);
    if (missing.length) throw new Invalid(`Still empty: ${missing.join(", ")}.`);
    const row = await tx.pcpndtForm.update({ where: { id: form.id }, data: { signedById: actor.userId, signedAt: new Date(), version: { increment: 1 }, updatedById: actor.userId } });
    await saved(tx, actor, "form_f.signed", order, "pcpndt_form", row.id);
    await announce(tx, "order", order.branchId, requestId);
    return row;
  });
}

/** The forms of one month, newest first. `month` is "2026-12". */
export async function formFRegister(actor: Actor, branch: { id: string; timezone: string }, month?: string) {
  const departments = await radiologyOf(actor, branch.id);
  const shown = month && isDate(`${month}-01`) ? month : localParts(new Date(), branch.timezone).date.slice(0, 7);
  const next = addDays(`${shown}-01`, 32).slice(0, 7);
  const rows = await getDb().pcpndtForm.findMany({
    where: {
      branchId: branch.id, createdAt: { gte: zonedTime(`${shown}-01`, 0, branch.timezone), lt: zonedTime(`${next}-01`, 0, branch.timezone) },
      serviceRequest: { workItems: { some: { destinationDepartmentId: { in: departments } } } },
    },
    select: { id: true, number: true, content: true, signedAt: true, signedBy: { select: { name: true } }, serviceRequestId: true, patient: { select: { uhid: true } } },
    orderBy: { number: "desc" }, take: 200,
  });
  await recordAudit({ ...by(actor), action: "form_f.register", outcome: "SUCCESS", entityType: "pcpndt_form", branchId: branch.id, metadata: { results: rows.length } });
  return { month: shown, rows: rows.map((r) => ({ ...r, content: r.content as unknown as FormF })) };
}

/** Only a signed form is printed. */
export async function printFormF(actor: Actor, id: string) {
  await authorize(actor, "result", "update");
  const departments = (await departmentsOf(actor, "radiology")).map((d) => d.id);
  const form = uuid(id) ? await getDb().pcpndtForm.findFirst({
    where: { id, signedAt: { not: null }, serviceRequest: { workItems: { some: { destinationDepartmentId: { in: departments } } } } },
    include: { patient: { select: { uhid: true } }, branch: { select: { timezone: true } }, signedBy: { select: { name: true, doctorProfile: true } } },
  }) : null;
  if (!form) {
    await auditDenied(actor, "result", "read");
    throw new AccessDenied();
  }
  return {
    form: { ...form, content: form.content as unknown as FormF }, letterhead: await letterheadOf(form.branchId, "form-f"),
    copy: await countCopy(actor, "form-f", form.id, { patientId: form.patientId, branchId: form.branchId }),
  };
}

// ───── The report ─────

export interface ReportInput {
  history: string;
  technique: string;
  findings: string;
  impression: string;
  urgent: boolean;
  version: number;
  /** For a correction of a signed report. */
  reason?: string;
}

/** Saves the draft. Nobody outside radiology sees it. */
export async function saveReport(actor: Actor, requestId: string, input: ReportInput) {
  const order = await orderOf(actor, "radiology", requestId, "approve");
  const { request } = order;
  const part = (key: "history" | "technique" | "findings" | "impression", label: string, max: number) => {
    const value = input[key].trim();
    if (value.length > max) throw new Invalid(`${label}: up to ${max} characters.`);
    if (order.service.category === PREGNANCY_SCAN && tellsSex(value)) {
      throw new Invalid(`${label}: remove words such as "male", "female", "boy" or "girl". The law forbids any mention of the sex of the foetus.`);
    }
    return value;
  };
  const text = { history: part("history", "Clinical history", 1000), technique: part("technique", "Technique", 1000), findings: part("findings", "Findings", 8000), impression: part("impression", "Impression", 2000) };
  if (!text.findings && !text.impression) throw new Invalid("Write the findings or the impression.");
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const study = await tx.imagingStudy.findUnique({ where: { serviceRequestId: requestId } });
    if (study?.status !== "DONE" || !study.performedAt) throw new Invalid("The scan is not done yet.");
    const record = await recordFor(tx, actor.userId, {
      type: "RADIOLOGY_REPORT", patientId: order.patientId, visitId: request.visitId, branchId: order.branchId, encounterId: request.encounterId, serviceRequestId: requestId, departmentId: order.destinationDepartmentId,
    });
    const { signed: before, draft } = await currentOf(record.id, tx);
    if (!before) await requireOpen(tx, order.id);
    const last = (draft ?? before)?.content as unknown as RadiologyContent | undefined;
    const content: RadiologyContent = {
      ...text, test: order.service.name, studyNumber: study.number, performedAt: study.performedAt.toISOString(), age: ageOf(order, study.performedAt),
      urgentAt: input.urgent ? last?.urgentAt ?? new Date().toISOString() : null,
    };
    const version = await saveDraft(tx, actor.userId, record.id, { content: { ...content } as unknown as Content, version: input.version, reason: input.reason?.trim().slice(0, 300) || undefined, shared: true });
    await saved(tx, actor, "result.saved", order, "clinical_record_version", version.id);
    await announce(tx, "result", order.branchId, requestId);
    return { version: version.version };
  });
}

/** Locks the report, completes the order and lets the doctor see it. */
export async function signScanReport(actor: Actor, requestId: string, version: number) {
  const order = await orderOf(actor, "radiology", requestId, "approve");
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const recordId = order.request.clinicalRecords[0]?.id;
    const { signed: before, draft } = recordId ? await currentOf(recordId, tx) : { signed: null, draft: null };
    if (!recordId || !draft) throw new Invalid("There is no report to sign.");
    const content = draft.content as unknown as RadiologyContent;
    if (!content.findings || !content.impression) throw new Invalid("A report needs findings and an impression before it is signed.");
    if (content.urgentAt) await requireNotice(tx, requestId, content.urgentAt, "The finding is marked urgent.");
    if (!before) await requireOpen(tx, order.id);
    return signReport(tx, actor, order, recordId, { content: draft.content as Content, version, first: !before });
  });
}

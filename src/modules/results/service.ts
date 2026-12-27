/**
 * What the laboratory and radiology share: finding an order that is theirs to work on, telling
 * somebody about a critical finding, signing, and showing signed reports to the people who care for
 * the patient. Drafts are never shown outside the department.
 */
import "server-only";

import type { Prisma, RecordType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { grantsFor, visitWhere, type Access } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, requirePermission, type Actor } from "@/modules/access/service";
import { isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { announce } from "@/modules/events/service";
import { patientLabels } from "@/modules/patients/service";
import { imageOf } from "@/modules/images/service";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { saveDraft, signDraft, type Content } from "@/modules/records/service";
import { advanceRequest } from "@/modules/work/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import type { LabContent, RadiologyContent, Signer } from "./policy";

type Tx = Prisma.TransactionClient;
export const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
export const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// ───── The department's side ─────

export type Kind = "laboratory" | "radiology";
export const RECORD_TYPE: Record<Kind, RecordType> = { laboratory: "LAB_REPORT", radiology: "RADIOLOGY_REPORT" };
/** The tasks that belong on each department's screen. Matches `ownScreen` in work/policy.ts. */
export const SERVICE: Record<Kind, Prisma.ServiceWhereInput> = {
  laboratory: { labTestSetup: { isNot: null } }, radiology: { labTestSetup: null, module: { code: "radiology" } },
};

/** The laboratories or radiology departments in which the person enters results. */
export async function departmentsOf(actor: Actor, kind: Kind) {
  const ids = [...new Set(grantsFor(actor.grants, "result", "update").flatMap((g) => g.departmentId ?? []))];
  return ids.length ? getDb().department.findMany({
    where: { id: { in: ids }, departmentModules: { some: { isEnabled: true, module: { code: kind } } } },
    select: { id: true, name: true, branchId: true }, orderBy: { name: "asc" },
  }) : [];
}

export const orderSelect = (kind: Kind) => ({
  id: true, status: true, priority: true, dueAt: true, createdAt: true, branchId: true, patientId: true, destinationDepartmentId: true, sourceDepartmentId: true,
  sourceDepartment: { select: { name: true } },
  service: { select: { id: true, name: true, category: true, labTestSetup: true } },
  patient: { select: { uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, addressLine: true, city: true, state: true, mergedIntoId: true } },
  request: { select: {
    id: true, number: true, status: true, priority: true, visitId: true, encounterId: true, clinicalNote: true, createdAt: true, branch: { select: { timezone: true, hospitalId: true } },
    requestedBy: { select: { name: true } }, orderedBy: { select: { name: true } },
    sampleRequests: { select: { sample: { include: { collectedBy: { select: { name: true } }, replaces: { select: { number: true } } } } }, orderBy: { sample: { createdAt: "desc" } } },
    imagingStudy: { include: { room: { select: { name: true } } } }, pcpndtForm: true,
    criticalNotices: { orderBy: { createdAt: "desc" } },
    clinicalRecords: { where: { type: RECORD_TYPE[kind] }, select: { id: true, clinicalRecordVersions: { select: { number: true, status: true, signedAt: true }, orderBy: { number: "desc" } } } },
  } },
}) satisfies Prisma.WorkItemSelect;

type Row = Prisma.WorkItemGetPayload<{ select: ReturnType<typeof orderSelect> }>;
/** A department's task with its request, which only old rows lack. */
export type Order = Row & { request: NonNullable<Row["request"]> & { visitId: string } };

/** An order of the person's own department, or a refusal that looks the same as a missing one. */
export async function orderOf(actor: Actor, kind: Kind, requestId: string, action: "update" | "approve" = "update"): Promise<Order> {
  await authorize(actor, "result", action);
  const departments = (await departmentsOf(actor, kind)).map((d) => d.id);
  const order = uuid(requestId) && departments.length ? await getDb().workItem.findFirst({
    where: { requestId, visitId: { not: null }, destinationDepartmentId: { in: departments }, service: SERVICE[kind] }, select: orderSelect(kind), orderBy: { number: "asc" },
  }) : null;
  if (!order?.request?.visitId) {
    await auditDenied(actor, "result", action);
    throw new Invalid("No such order.");
  }
  await requirePermission(actor, "result", action, { branchId: order.branchId, departmentId: order.destinationDepartmentId, patientId: order.patientId });
  return order as Order;
}

/** Holds the order for the rest of the transaction, as the tasks module does. */
export const lockOrder = (tx: Tx, requestId: string) => lock(tx, "sr:" + requestId);

/** The task can still be worked on. Read again inside the transaction, after `lockOrder`. */
export async function requireOpen(tx: Tx, taskId: string) {
  const { status } = await tx.workItem.findUniqueOrThrow({ where: { id: taskId }, select: { status: true } });
  if (status === "BLOCKED") throw new Invalid("This order is waiting for another department.");
  if (status === "COMPLETED") throw new Invalid("This order is already finished.");
  if (status === "CANCELLED" || status === "REJECTED") throw new Invalid("This order was cancelled.");
}

export const saved = (tx: Tx, actor: Actor, action: string, order: { patientId: string; branchId: string }, entityType: string, entityId: string) =>
  recordAudit({ ...by(actor), action, outcome: "SUCCESS", entityType, entityId, patientId: order.patientId, branchId: order.branchId }, tx);

/** Records that a critical result or urgent finding was told to somebody. It can never be changed. */
export async function recordNotice(actor: Actor, kind: Kind, requestId: string, input: { toldName: string; toldAt: string; readBack: boolean }) {
  const order = await orderOf(actor, kind, requestId);
  const toldName = text(input.toldName, "Who was told", 120);
  const [date, time] = input.toldAt.split("T");
  const minute = parseClock((time ?? "").slice(0, 5));
  if (!isDate(date) || minute === null) throw new Invalid("Enter when they were told.");
  const toldAt = zonedTime(date, minute, order.request.branch.timezone);
  if (toldAt.getTime() > Date.now() + 60_000) throw new Invalid("The time is in the future.");
  if (toldAt < order.request.createdAt) throw new Invalid("The time is before the order was made.");
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const last = await tx.criticalNotice.findFirst({ where: { serviceRequestId: requestId, toldName, toldAt, createdAt: { gte: new Date(Date.now() - 60_000) } } });
    if (last) return last;
    const notice = await tx.criticalNotice.create({ data: { patientId: order.patientId, serviceRequestId: requestId, toldName, toldAt, readBack: input.readBack, createdById: actor.userId } });
    await saved(tx, actor, "result.critical_told", order, "critical_notice", notice.id);
    await announce(tx, "result", order.branchId, requestId);
    return notice;
  });
}

/** Somebody was told, and read the message back, after the finding was entered. */
export async function requireNotice(tx: Tx, requestId: string, since: string, what: string) {
  if (!await tx.criticalNotice.count({ where: { serviceRequestId: requestId, readBack: true, createdAt: { gte: new Date(since) } } })) {
    throw new Invalid(`${what} First tell the doctor or nurse, and record who was told and that they read it back.`);
  }
}

/** The name and registration number as they are today, kept in the report. */
async function signerOf(tx: Tx, userId: string): Promise<Signer> {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, doctorProfile: { select: { qualification: true, registrationNumber: true } } } });
  return { name: user.name, qualification: user.doctorProfile?.qualification ?? null, registrationNumber: user.doctorProfile?.registrationNumber ?? null, signatureId: await imageOf({ userId }) };
}

/** Freezes the draft, completes the order when it was its first report, and tells other screens. */
export async function signReport(tx: Tx, actor: Actor, order: Order, recordId: string, input: { content: Content; version: number; first: boolean }) {
  const signer = await signerOf(tx, actor.userId);
  const draft = await saveDraft(tx, actor.userId, recordId, { content: { ...input.content, signer: { ...signer } }, version: input.version, shared: true });
  const signed = await signDraft(tx, actor.userId, recordId, draft.version);
  if (input.first) await advanceRequest(tx, actor, order.request.id, { to: "COMPLETED", departmentIds: [order.destinationDepartmentId], outcome: "Report signed" });
  await saved(tx, actor, input.first ? "result.signed" : "result.corrected", order, "clinical_record_version", signed.id);
  await announce(tx, "result", order.branchId, order.request.id);
  return signed;
}

export interface Hit { requestId: string; title: string; detail: string }

/** For the find box: orders of the person's departments by patient ID, name or number. */
export const findOrders = (kind: Kind, departmentIds: string[], branchId: string, match: Prisma.WorkItemWhereInput) => getDb().workItem.findMany({
  where: { AND: [{ branchId, visitId: { not: null }, destinationDepartmentId: { in: departmentIds }, service: SERVICE[kind], requestId: { not: null } }, match] },
  select: { requestId: true, patientId: true, createdAt: true, service: { select: { name: true } }, request: { select: { number: true, branch: { select: { timezone: true } } } } },
  orderBy: { createdAt: "desc" }, take: 20,
});

// ───── Signed results, for the people who care for the patient ─────

/** The visits the person may see. A confidential one is shown to its own departments and doctors only. */
function resultWhere(access: Access): Prisma.ClinicalRecordWhereInput {
  const departments = access.grants.flatMap((g) => g.departmentId ?? []);
  return {
    type: { in: ["LAB_REPORT", "RADIOLOGY_REPORT"] },
    clinicalRecordVersions: { some: { status: "SIGNED" } },
    AND: [{ visit: visitWhere(access) }, { OR: [
      { visit: { isConfidential: false } },
      { visit: { OR: [{ providerId: access.userId }, { encounters: { some: { OR: [{ providerId: access.userId }, { departmentId: { in: departments } }] } } }] } },
      { departmentId: { in: departments } },
      { patientId: { in: access.emergencyPatientIds } },
    ] }],
  };
}
/** The signed report of an order, when the person may open it. */
export const reportOfRequest = async (actor: Actor, serviceRequestId: string) => getDb().clinicalRecord.findFirst({
  where: { AND: [resultWhere(await authorize(actor, "result", "read")), { serviceRequestId }] }, select: { id: true },
});

/** A merged record's history belongs to the survivor. */
const ofPatient = (patientId: string): Prisma.ClinicalRecordWhereInput => ({ patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } });

const reportSelect = {
  id: true, type: true, patientId: true, branchId: true,
  branch: { select: { timezone: true } },
  serviceRequest: { select: { id: true, number: true, createdAt: true, requestedBy: { select: { name: true } }, orderedBy: { select: { name: true } } } },
  clinicalRecordVersions: {
    where: { status: "SIGNED" as const }, orderBy: { number: "desc" as const },
    select: { id: true, number: true, content: true, reason: true, signedAt: true },
  },
} satisfies Prisma.ClinicalRecordSelect;

type ReportRow = Prisma.ClinicalRecordGetPayload<{ select: typeof reportSelect }>;

const reportView = (row: ReportRow) => {
  const [current] = row.clinicalRecordVersions;
  const common = {
    recordId: row.id, patientId: row.patientId, branchId: row.branchId, timezone: row.branch.timezone, requestId: row.serviceRequest!.id, orderNumber: row.serviceRequest!.number,
    orderedAt: row.serviceRequest!.createdAt, orderedBy: (row.serviceRequest!.orderedBy ?? row.serviceRequest!.requestedBy).name,
    signedAt: current.signedAt!, corrected: current.number > 1, reason: current.reason, versionId: current.id, number: current.number,
  };
  return row.type === "LAB_REPORT"
    ? { ...common, kind: "laboratory" as const, content: current.content as unknown as LabContent, attention: !!(current.content as unknown as LabContent).criticalAt }
    : { ...common, kind: "radiology" as const, content: current.content as unknown as RadiologyContent, attention: !!(current.content as unknown as RadiologyContent).urgentAt };
};
export type Report = ReturnType<typeof reportView>;

/** Signed reports of a patient, newest first. */
export async function resultsOf(actor: Actor, patientId: string, take = 50): Promise<Report[]> {
  const access = await authorize(actor, "result", "read");
  if (!uuid(patientId)) return [];
  const rows = await getDb().clinicalRecord.findMany({ where: { AND: [resultWhere(access), ofPatient(patientId)] }, select: reportSelect, orderBy: { createdAt: "desc" }, take });
  await recordAudit({ ...by(actor), action: "result.list", outcome: "SUCCESS", entityType: "clinical_record", patientId, metadata: { results: rows.length } });
  return rows.map(reportView).sort((a, b) => b.signedAt.getTime() - a.signedAt.getTime());
}

/** One line of the laboratory reports over time, oldest first. */
export async function trendOf(actor: Actor, patientId: string, parameterId: string) {
  const access = await authorize(actor, "result", "read");
  if (!uuid(patientId) || !uuid(parameterId)) return [];
  const rows = await getDb().clinicalRecord.findMany({
    where: { AND: [resultWhere(access), ofPatient(patientId), { clinicalRecordVersions: { some: { status: "SIGNED", testResults: { some: { parameterId } } } } }] },
    select: reportSelect, orderBy: { createdAt: "desc" }, take: 50,
  });
  return rows.map(reportView).flatMap((r) => {
    const line = r.kind === "laboratory" ? r.content.lines.find((l) => l.parameterId === parameterId && l.value) : undefined;
    return line && r.kind === "laboratory" ? [{ recordId: r.recordId, at: new Date(r.content.collectedAt), timezone: r.timezone, line }] : [];
  }).sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Reports of the person's own orders signed in the last three days, newest first: for the doctor's list. */
export async function resultsReady(actor: Actor, days = 3) {
  const access = await authorize(actor, "result", "read");
  const rows = await getDb().clinicalRecord.findMany({
    where: { AND: [resultWhere(access), {
      serviceRequest: { OR: [{ requestedById: actor.userId }, { orderedById: actor.userId }] },
      clinicalRecordVersions: { some: { status: "SIGNED", signedAt: { gte: new Date(Date.now() - days * 86_400_000) } } },
    }] },
    select: reportSelect, orderBy: { createdAt: "desc" }, take: 50,
  });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map(reportView).sort((a, b) => b.signedAt.getTime() - a.signedAt.getTime()).map((r) => ({
    recordId: r.recordId, requestId: r.requestId, patient: labels.get(r.patientId) ?? null, test: r.content.test, kind: r.kind,
    signedAt: r.signedAt, timezone: r.timezone, corrected: r.corrected, attention: r.attention,
  }));
}

/** A signed report for paper. `number` opens an earlier version. */
export async function printReport(actor: Actor, recordId: string, number?: number) {
  const access = await authorize(actor, "result", "read");
  const row = uuid(recordId) ? await getDb().clinicalRecord.findFirst({ where: { AND: [resultWhere(access), { id: recordId }] }, select: reportSelect }) : null;
  const wanted = row?.clinicalRecordVersions.find((v) => (number ? v.number === number : true));
  if (!row || !wanted) {
    await auditDenied(actor, "result", "read");
    throw new AccessDenied();
  }
  const patient = await getDb().patient.findUniqueOrThrow({ where: { id: row.patientId }, select: { id: true, uhid: true, givenName: true, familyName: true, sex: true, mergedIntoId: true } });
  const report = reportView({ ...row, clinicalRecordVersions: [wanted] });
  const kind = report.kind === "laboratory" ? "lab-report" as const : "radiology-report" as const;
  const latest = row.clinicalRecordVersions[0].number;
  return {
    report, replaced: wanted.number < latest, patient, letterhead: await letterheadOf(row.branchId, kind),
    copy: await countCopy(actor, kind, wanted.id, { patientId: row.patientId, branchId: row.branchId }),
  };
}

/** The branch's calendar day of a moment. */
export const dayOf = (at: Date, timezone: string) => localParts(at, timezone).date;

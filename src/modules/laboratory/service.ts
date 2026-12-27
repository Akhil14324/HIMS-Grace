/**
 * The laboratory: samples, results, signing. Only a Pathologist signs. A nurse may take samples for
 * the orders of the nurse's own department; everything else is done by the laboratory.
 */
import "server-only";

import type { Prisma, SampleStatus } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { addDays, dateTimeIn, isDate, localParts, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { orderPaid, ordersPaid } from "@/modules/billing/gates";
import { announce } from "@/modules/events/service";
import { patientLabels, searchPatients } from "@/modules/patients/service";
import { countCopy } from "@/modules/printing/service";
import { currentOf, recordFor, saveDraft, type Content } from "@/modules/records/service";
import { ageText, type LabContent, type LabLine } from "@/modules/results/policy";
import {
  by, departmentsOf, findOrders, lockOrder, orderOf, requireNotice, requireOpen, saved, SERVICE, signReport, uuid, type Hit, type Order,
} from "@/modules/results/service";
import { advanceRequest } from "@/modules/work/service";
import { startingText } from "@/modules/settings/templates";
import { getDb } from "@/server/db/client";
import { nextNumber } from "@/server/db/number";

import { ageInDays, checkValue, flagOf, inSecondUnit, isCritical, LAB_STATES, labStateOf, OPEN_TASK, rangeFor, rangeText, type LabState, type Range } from "./policy";

type Tx = Prisma.TransactionClient;
const LIVE: SampleStatus[] = ["COLLECTED", "RECEIVED"];
const PAGE = 50;

/** Where the person works with samples: laboratories, and the wards or clinics they may collect for. */
export async function workplaces(actor: Actor, branchId?: string) {
  const laboratories = (await departmentsOf(actor, "laboratory")).filter((d) => !branchId || d.branchId === branchId).map((d) => d.id);
  const wards = [...new Set(grantsFor(actor.grants, "encounter", "update").filter((g) => !branchId || g.branchId === branchId).flatMap((g) => g.departmentId ?? []))];
  return { laboratories, wards };
}
const within = (place: { laboratories: string[]; wards: string[] }): Prisma.WorkItemWhereInput => ({
  visitId: { not: null }, requestId: { not: null }, service: SERVICE.laboratory,
  OR: [{ destinationDepartmentId: { in: place.laboratories } }, { sourceDepartmentId: { in: place.wards } }],
});

const listSelect = {
  id: true, status: true, dueAt: true, patientId: true, requestId: true, sourceDepartmentId: true, destinationDepartmentId: true, branchId: true,
  sourceDepartment: { select: { name: true } }, destinationDepartment: { select: { name: true } },
  service: { select: { name: true, labTestSetup: true } },
  request: { select: {
    id: true, number: true, priority: true, createdAt: true, visitId: true, branch: { select: { timezone: true } }, orderedBy: { select: { name: true } }, requestedBy: { select: { name: true } },
    sampleRequests: { select: { sample: { select: { id: true, number: true, status: true, rejectReason: true, createdAt: true } } }, orderBy: { sample: { createdAt: "desc" as const } } },
    clinicalRecords: { where: { type: "LAB_REPORT" as const }, select: { id: true, clinicalRecordVersions: { select: { status: true, number: true } } } },
  } },
} satisfies Prisma.WorkItemSelect;

const hasSample = (status: SampleStatus[]): Prisma.ServiceRequestWhereInput => ({ sampleRequests: { some: { sample: { status: { in: status } } } } });
const hasReport: Prisma.ServiceRequestWhereInput = { clinicalRecords: { some: { type: "LAB_REPORT", clinicalRecordVersions: { some: {} } } } };
const signed: Prisma.ServiceRequestWhereInput = { clinicalRecords: { some: { type: "LAB_REPORT", clinicalRecordVersions: { some: { status: "SIGNED" } } } } };
/** The same states as `labStateOf`, as a question to the database. */
const STATE_WHERE: Record<LabState, Prisma.WorkItemWhereInput> = {
  TO_COLLECT: { status: { in: OPEN_TASK }, request: { NOT: hasSample(LIVE) } },
  COLLECTED: { status: { in: OPEN_TASK }, request: { AND: [hasSample(["COLLECTED"])], NOT: hasSample(["RECEIVED"]) } },
  RECEIVED: { status: { in: OPEN_TASK }, request: { AND: [hasSample(["RECEIVED"])], NOT: hasReport } },
  ENTERED: { status: { in: OPEN_TASK }, request: { AND: [hasSample(["RECEIVED"]), hasReport] } },
  SIGNED: { status: { notIn: OPEN_TASK }, request: signed },
  CLOSED: { status: { notIn: OPEN_TASK }, request: { NOT: signed } },
};

/** Everything still open, urgent first, then what was finished today. A date shows the orders made that day. */
export async function labList(actor: Actor, branch: { id: string; timezone: string }, filter: { state?: string; serviceId?: string; date?: string } = {}) {
  const place = await workplaces(actor, branch.id);
  if (!place.laboratories.length && !place.wards.length) {
    await auditDenied(actor, "result", "update");
    throw new AccessDenied();
  }
  const db = getDb();
  const today = localParts(new Date(), branch.timezone).date;
  const state = filter.state && Object.hasOwn(LAB_STATES, filter.state) ? filter.state as LabState : null;
  const date = filter.date && isDate(filter.date) ? filter.date : null;
  const day = (of: string) => ({ gte: zonedTime(of, 0, branch.timezone), lt: zonedTime(addDays(of, 1), 0, branch.timezone) });
  const where = (extra: Prisma.WorkItemWhereInput): Prisma.WorkItemWhereInput => ({ AND: [
    { branchId: branch.id }, within(place), extra,
    ...(filter.serviceId && uuid(filter.serviceId) ? [{ serviceId: filter.serviceId }] : []), ...(date ? [{ createdAt: day(date) }] : []), ...(state ? [STATE_WHERE[state]] : []),
  ] });
  const find = (extra: Prisma.WorkItemWhereInput, orderBy: Prisma.WorkItemOrderByWithRelationInput[]) => db.workItem.findMany({ where: where(extra), select: listSelect, orderBy, take: PAGE });
  const [open, finished, tests] = await Promise.all([
    find({ status: { in: OPEN_TASK } }, [{ priority: "desc" }, { createdAt: "asc" }]),
    find({ status: { notIn: OPEN_TASK }, ...(date ? {} : { updatedAt: day(today) }) }, [{ updatedAt: "desc" }]),
    db.service.findMany({ where: { isActive: true, labTestSetup: { isNot: null } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const rows = [...open, ...finished].slice(0, PAGE);
  const [labels, due] = await Promise.all([
    patientLabels(actor, rows.map((r) => r.patientId)),
    ordersPaid(rows.filter((r) => OPEN_TASK.includes(r.status)).map((r) => r.requestId!)),
  ]);
  await recordAudit({ ...by(actor), action: "lab.list", outcome: "SUCCESS", entityType: "work_item", branchId: branch.id, metadata: { results: rows.length } });
  return {
    tests, state, date, laboratory: place.laboratories.length > 0, more: open.length + finished.length > PAGE,
    rows: rows.map((r) => {
      const samples = r.request!.sampleRequests.map((s) => s.sample);
      const versions = r.request!.clinicalRecords.flatMap((c) => c.clinicalRecordVersions);
      const now = labStateOf({ status: r.status, samples: samples.map((s) => s.status), versions: versions.map((v) => v.status) });
      return {
        requestId: r.requestId!, number: r.request!.number, state: now, test: r.service.name, setup: r.service.labTestSetup!, priority: r.request!.priority,
        orderedAt: r.request!.createdAt, orderedBy: (r.request!.orderedBy ?? r.request!.requestedBy).name, from: r.sourceDepartment.name,
        patient: labels.get(r.patientId) ?? null, sample: samples.find((s) => s.status !== "REJECTED") ?? null,
        needsNewSample: now === "TO_COLLECT" && samples.some((s) => s.status === "REJECTED"), blocked: r.status === "BLOCKED",
        paymentDue: now === "TO_COLLECT" && due.get(r.requestId!)?.paid === false, overdue: OPEN_TASK.includes(r.status) && !!r.dueAt && r.dueAt < new Date(),
        correcting: now === "SIGNED" && versions.some((v) => v.status === "DRAFT"), corrected: versions.filter((v) => v.status === "SIGNED").length > 1,
        /** The person belongs to the laboratory that does the test, not only to the department that ordered it. */
        ours: place.laboratories.includes(r.destinationDepartmentId), recordId: r.request!.clinicalRecords[0]?.id ?? null,
      };
    }),
  };
}
export type LabRow = Awaited<ReturnType<typeof labList>>["rows"][number];

/** By Patient ID, name, mobile, sample number or order number. */
export async function findLabOrders(actor: Actor, branchId: string, query: string): Promise<Hit[]> {
  await authorize(actor, "result", "update");
  const { laboratories } = await workplaces(actor, branchId);
  const typed = query.trim().toUpperCase();
  if (typed.length < 2 || typed.length > 80 || !laboratories.length) return [];
  const patients = await searchPatients(actor, query);
  const rows = await findOrders("laboratory", laboratories, branchId, { OR: [
    { patientId: { in: patients.map((p) => p.id) } },
    { request: { OR: [{ number: typed }, { sampleRequests: { some: { sample: { number: { endsWith: typed, mode: "insensitive" } } } } }] } },
  ] });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.filter((r) => labels.has(r.patientId)).map((r) => ({
    requestId: r.requestId!, title: `${labels.get(r.patientId)!.name} · ${labels.get(r.patientId)!.uhid}`,
    detail: `${r.service.name} · ${r.request!.number} · ${dateTimeIn(r.createdAt, r.request!.branch.timezone)}`,
  }));
}

// ───── Samples ─────

/** The orders with these IDs that the person may take a sample for. Any other ID is refused. */
async function collectable(actor: Actor, requestIds: string[]) {
  const ids = [...new Set(requestIds)];
  const place = await workplaces(actor);
  const orders = ids.length && ids.length <= 30 && ids.every(uuid)
    ? await getDb().workItem.findMany({ where: { AND: [{ requestId: { in: ids } }, within(place)] }, select: listSelect, orderBy: { number: "asc" } }) : [];
  if (!ids.length) throw new Invalid("Choose at least one test.");
  if (new Set(orders.map((o) => o.requestId)).size !== ids.length) {
    await auditDenied(actor, "encounter", "update");
    throw new Invalid("No such order.");
  }
  const [first] = orders;
  if (orders.some((o) => o.patientId !== first.patientId || o.branchId !== first.branchId)) throw new Invalid("Choose tests of one patient.");
  // One check for each department involved; the patient is the same.
  const checked = new Set<string>();
  for (const o of orders) {
    const lab = place.laboratories.includes(o.destinationDepartmentId);
    const departmentId = lab ? o.destinationDepartmentId : o.sourceDepartmentId;
    if (checked.has(departmentId)) continue;
    checked.add(departmentId);
    await requirePermission(actor, lab ? "result" : "encounter", "update", { branchId: o.branchId, departmentId, patientId: o.patientId });
  }
  return { orders, place };
}

/** The collection screen: this order and the patient's others that also wait for a sample. */
export async function toCollect(actor: Actor, requestId: string) {
  const { orders: [order], place } = await collectable(actor, [requestId]);
  const rows = await getDb().workItem.findMany({
    where: { AND: [{ patientId: order.patientId, branchId: order.branchId, OR: [STATE_WHERE.TO_COLLECT, STATE_WHERE.COLLECTED] }, within(place)] },
    select: listSelect, orderBy: { createdAt: "asc" }, take: PAGE,
  });
  const [labels, due] = await Promise.all([patientLabels(actor, [order.patientId]), ordersPaid(rows.map((r) => r.requestId!))]);
  const waiting = rows.filter((r) => !r.request!.sampleRequests.some((s) => s.sample.status !== "REJECTED"));
  return {
    patient: labels.get(order.patientId) ?? null, timezone: order.request!.branch.timezone, branchId: order.branchId, laboratory: place.laboratories.includes(order.destinationDepartmentId),
    waiting: waiting.map((r) => ({
      requestId: r.requestId!, test: r.service.name, setup: r.service.labTestSetup!, priority: r.request!.priority, from: r.sourceDepartment.name, orderedAt: r.request!.createdAt,
      paymentDue: due.get(r.requestId!)?.paid === false, blocked: r.status === "BLOCKED",
      rejected: r.request!.sampleRequests.map((s) => s.sample).find((s) => s.status === "REJECTED") ?? null,
    })),
    taken: [...new Map(rows.flatMap((r) => r.request!.sampleRequests.filter((s) => s.sample.status === "COLLECTED").map((s) => [s.sample.id, s.sample] as const))).values()],
  };
}

/** One sample for each kind of tube, shared by the tests that use it. Pressing twice gives the same samples. */
export async function collect(actor: Actor, requestIds: string[]) {
  const { orders, place } = await collectable(actor, requestIds);
  const ids = [...new Set(orders.map((o) => o.requestId!))].sort();
  const setups = new Map(orders.map((o) => [o.requestId!, o]));
  return getDb().$transaction(async (tx) => {
    for (const id of ids) await lockOrder(tx, id);
    const fresh = await tx.workItem.findMany({ where: { id: { in: orders.map((o) => o.id) } }, select: listSelect, orderBy: { number: "asc" } });
    const samplesOf = (o: (typeof fresh)[number]) => o.request!.sampleRequests.map((s) => s.sample);
    const already = fresh.flatMap((o) => samplesOf(o).filter((s) => s.status !== "REJECTED"));
    const groups = new Map<string, typeof fresh>();
    for (const o of fresh.filter((f) => !samplesOf(f).some((s) => s.status !== "REJECTED"))) {
      await requireOpen(tx, o.id);
      if (!(await orderPaid(tx, o.requestId!)).paid) throw new Invalid(`${o.service.name}: payment is due. The patient pays at the billing counter first.`);
      const { sampleType, container } = setups.get(o.requestId!)!.service.labTestSetup!;
      const key = JSON.stringify([o.request!.visitId, container ? `${sampleType}, ${container.toLowerCase()}` : sampleType]);
      groups.set(key, [...(groups.get(key) ?? []), o]);
    }
    const taken = [];
    for (const [key, tests] of groups) {
      const [visitId, sampleType] = JSON.parse(key) as [string, string];
      const [{ branchId, patientId }] = tests;
      const replaced = tests.flatMap(samplesOf).find((s) => s.status === "REJECTED");
      const sample = await tx.sample.create({ data: {
        number: await nextNumber(tx, branchId, "LAB"), patientId, visitId, branchId, sampleType, collectedById: actor.userId, createdById: actor.userId,
        replacesId: replaced?.id ?? null, sampleRequests: { create: [...new Set(tests.map((t) => t.requestId!))].map((serviceRequestId) => ({ serviceRequestId })) },
      } });
      taken.push(sample);
      for (const t of tests) {
        await advanceRequest(tx, actor, t.requestId!, { to: "IN_PROGRESS", departmentIds: [t.destinationDepartmentId], assign: place.laboratories.includes(t.destinationDepartmentId) });
      }
      await saved(tx, actor, "sample.collected", sample, "sample", sample.id);
      await announce(tx, "order", branchId, sample.id);
    }
    return [...new Map([...already, ...taken].map((s) => [s.id, { id: s.id, number: s.number }])).values()];
  });
}

/** A sample of the person's own laboratory. */
async function sampleOf(actor: Actor, id: string) {
  await authorize(actor, "result", "update");
  const { laboratories } = await workplaces(actor);
  const sample = uuid(id) ? await getDb().sample.findFirst({
    where: { id, sampleRequests: { some: { serviceRequest: { workItems: { some: { destinationDepartmentId: { in: laboratories }, service: SERVICE.laboratory } } } } } },
    include: { sampleRequests: { select: { serviceRequestId: true, serviceRequest: { select: { workItems: { where: { destinationDepartmentId: { in: laboratories } }, select: { destinationDepartmentId: true } } } } } } },
  }) : null;
  if (!sample) {
    await auditDenied(actor, "result", "update");
    throw new Invalid("No such sample.");
  }
  await requirePermission(actor, "result", "update", {
    branchId: sample.branchId, patientId: sample.patientId, departmentId: sample.sampleRequests.flatMap((s) => s.serviceRequest.workItems)[0].destinationDepartmentId,
  });
  return sample;
}

async function changeSample(actor: Actor, id: string, version: number, change: { action: string; from: SampleStatus[]; data: Prisma.SampleUncheckedUpdateManyInput }) {
  const sample = await sampleOf(actor, id);
  const orders = sample.sampleRequests.map((s) => s.serviceRequestId).sort();
  await getDb().$transaction(async (tx) => {
    for (const order of orders) await lockOrder(tx, order);
    if (change.data.status === "REJECTED" && await tx.clinicalRecordVersion.count({ where: { status: "SIGNED", record: { type: "LAB_REPORT", serviceRequestId: { in: orders } } } })) {
      throw new Invalid("A report made from this sample is signed. Correct the report instead.");
    }
    const { count } = await tx.sample.updateMany({ where: { id, version, status: { in: change.from } }, data: { ...change.data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("Someone else changed this sample. Reload and look again.");
    await saved(tx, actor, change.action, sample, "sample", id);
    await announce(tx, "order", sample.branchId, id);
  });
}

export const receiveSample = (actor: Actor, id: string, version: number) =>
  changeSample(actor, id, version, { action: "sample.received", from: ["COLLECTED"], data: { status: "RECEIVED", receivedById: actor.userId, receivedAt: new Date() } });

/** The rejected sample is kept. The tests go back to "To collect". */
export async function rejectSample(actor: Actor, id: string, version: number, reason: string) {
  await authorize(actor, "result", "update");
  await changeSample(actor, id, version, { action: "sample.rejected", from: LIVE, data: { status: "REJECTED", rejectReason: text(reason, "Why it is rejected", 200) } });
}

/** Labels for the tubes. For the laboratory and for whoever may collect these samples. */
export async function sampleLabels(actor: Actor, ids: string[]) {
  const place = await workplaces(actor);
  const wanted = [...new Set(ids)].filter(uuid).slice(0, 30);
  const rows = wanted.length ? await getDb().sample.findMany({
    where: { id: { in: wanted }, status: { not: "REJECTED" }, sampleRequests: { some: { serviceRequest: { workItems: { some: within(place) } } } } },
    include: {
      branch: { select: { timezone: true } }, patient: { select: { uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true } },
      sampleRequests: { select: { serviceRequest: { select: { priority: true, service: { select: { name: true } } } } } },
    }, orderBy: { number: "asc" },
  }) : [];
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  if (!rows.length || rows.length !== wanted.length || rows.some((r) => !labels.has(r.patientId))) {
    await auditDenied(actor, "result", "read");
    throw new AccessDenied();
  }
  const copies = [];
  for (const row of rows) copies.push({ ...row, copy: await countCopy(actor, "sample-label", row.id, { patientId: row.patientId, branchId: row.branchId }) });
  return copies;
}

// ───── Results ─────

const n = (value: Prisma.Decimal | null) => (value === null ? null : value.toNumber());

async function parametersOf(serviceId: string, keep: string[], db: Tx = getDb()) {
  const rows = await db.testParameter.findMany({
    // A line switched off since the first report still belongs to its correction.
    where: { serviceId, OR: [{ isActive: true }, { id: { in: keep } }] }, include: { referenceRanges: { where: { isActive: true } } }, orderBy: [{ rank: "asc" }, { name: "asc" }],
  });
  return rows.map((p) => ({ ...p, secondFactor: n(p.secondFactor), ranges: p.referenceRanges.map((r): Range => ({
    sex: r.sex, ageFromDays: r.ageFromDays, ageToDays: r.ageToDays, low: n(r.low), high: n(r.high), criticalLow: n(r.criticalLow), criticalHigh: n(r.criticalHigh), textValue: r.textValue,
  })) }));
}

const liveSample = (order: Order) => order.request.sampleRequests.map((s) => s.sample).find((s) => s.status !== "REJECTED") ?? null;
const ageOf = (order: Order, at: Date) => ageText(order.patient.dateOfBirth, localParts(at, order.request.branch.timezone).date);
const ageDaysOf = (order: Order, at: Date) => (order.patient.dateOfBirth ? ageInDays(order.patient.dateOfBirth, localParts(at, order.request.branch.timezone).date) : null);

/** The last signed value of each line in the patient's other reports. */
async function previousValues(order: Order, parameterIds: string[]) {
  const patientId = order.patient.mergedIntoId ?? order.patientId;
  const rows = await getDb().testResult.findMany({
    where: { parameterId: { in: parameterIds }, value: { not: "" }, recordVersion: { status: "SIGNED", record: {
      serviceRequestId: { not: order.request.id }, patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] },
      OR: [{ visit: { isConfidential: false } }, { visitId: order.request.visitId }, { departmentId: order.destinationDepartmentId }],
    } } },
    select: { parameterId: true, value: true, recordVersion: { select: { number: true, recordId: true, content: true } } },
    orderBy: [{ recordVersion: { signedAt: "desc" } }], take: 200,
  });
  const latest = new Map<string, number>();
  for (const r of rows) latest.set(r.recordVersion.recordId, Math.max(latest.get(r.recordVersion.recordId) ?? 0, r.recordVersion.number));
  const values = rows.filter((r) => latest.get(r.recordVersion.recordId) === r.recordVersion.number)
    .map((r) => ({ parameterId: r.parameterId, value: r.value, at: new Date((r.recordVersion.content as unknown as LabContent).collectedAt) }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  return new Map(parameterIds.map((id) => [id, values.filter((v) => v.parameterId === id).slice(0, 3)]));
}

/** One order with its samples, form, earlier values and versions. */
export async function openLabOrder(actor: Actor, requestId: string) {
  const order = await orderOf(actor, "laboratory", requestId);
  const record = order.request.clinicalRecords[0];
  const current = record ? await currentOf(record.id) : { signed: null, draft: null, versions: [] };
  const samples = order.request.sampleRequests.map((s) => s.sample);
  const sample = liveSample(order);
  const latest = (current.draft ?? current.signed)?.content as unknown as LabContent | undefined;
  // Values measured in a sample that was rejected since are not offered for the new one.
  const shown = latest && (current.signed || latest.sampleNumber === sample?.number) ? latest : undefined;
  const parameters = await parametersOf(order.service.id, shown?.lines.map((l) => l.parameterId) ?? []);
  const [previous, due, wording] = await Promise.all([
    previousValues(order, parameters.map((p) => p.id)), ordersPaid([requestId]), startingText("LAB_REPORT", order.request.branch.hospitalId, order.service.id),
  ]);
  await recordAudit({ ...by(actor), action: "lab.order.open", outcome: "SUCCESS", entityType: "service_request", entityId: requestId, patientId: order.patientId, branchId: order.branchId });
  const ageDays = ageDaysOf(order, sample?.createdAt ?? new Date());
  return {
    order, samples, sample, recordId: record?.id ?? null, draft: current.draft, signed: current.signed, versions: current.versions,
    content: shown ?? null, comment: shown?.comment ?? wording.comment ?? "", paymentDue: due.get(requestId)?.paid === false, age: ageOf(order, sample?.createdAt ?? new Date()), maySign: permits(actor, "result", "approve", { branchId: order.branchId, departmentId: order.destinationDepartmentId }),
    state: labStateOf({ status: order.status, samples: samples.map((s) => s.status), versions: current.versions.map((v) => v.status) }),
    lines: parameters.map((p) => ({
      id: p.id, name: p.name, unit: p.unit, kind: p.kind, choices: p.choices, range: rangeText(rangeFor(p.ranges, { sex: order.patient.sex, ageDays }) ?? { low: null, high: null, textValue: null }),
      previous: previous.get(p.id)!, now: shown?.lines.find((l) => l.parameterId === p.id) ?? null,
    })),
  };
}

export interface Results {
  /** The draft the person had open; 0 when there was none. */
  version: number;
  values: Record<string, string>;
  notes?: Record<string, string>;
  method?: string;
  comment?: string;
  /** For a correction of a signed report. */
  reason?: string;
}

const short = (value: string | undefined, max: number) => value?.trim().slice(0, max) || null;

/** Saves the draft. Nobody outside the laboratory sees it. */
export async function saveResults(actor: Actor, requestId: string, input: Results) {
  const order = await orderOf(actor, "laboratory", requestId);
  const { request } = order;
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const record = await recordFor(tx, actor.userId, {
      type: "LAB_REPORT", patientId: order.patientId, visitId: request.visitId, branchId: order.branchId, encounterId: request.encounterId, serviceRequestId: requestId, departmentId: order.destinationDepartmentId,
    });
    const { signed: before, draft } = await currentOf(record.id, tx);
    if (before) {
      // Only somebody who signs may correct what was signed.
      await requirePermission(actor, "result", "approve", { branchId: order.branchId, departmentId: order.destinationDepartmentId, patientId: order.patientId });
    } else {
      await requireOpen(tx, order.id);
    }
    const sample = await tx.sample.findFirst({ where: { status: "RECEIVED", sampleRequests: { some: { serviceRequestId: requestId } } }, orderBy: { createdAt: "desc" } });
    if (!sample) throw new Invalid("Receive the sample first.");
    const last = (draft ?? before)?.content as unknown as LabContent | undefined;
    const parameters = await parametersOf(order.service.id, before ? (before.content as unknown as LabContent).lines.map((l) => l.parameterId) : [], tx);
    if (!parameters.length) throw new Invalid("This test has no lines yet. An administrator adds them in the laboratory setup.");
    const ageDays = ageDaysOf(order, sample.createdAt);
    const problems: string[] = [];
    const results = parameters.flatMap((p) => {
      const checked = checkValue(p, input.values[p.id] ?? "");
      if ("problem" in checked) { problems.push(checked.problem); return []; }
      const range = rangeFor(p.ranges, { sex: order.patient.sex, ageDays });
      const second = inSecondUnit(checked.number, p.secondFactor);
      const line: LabLine = {
        parameterId: p.id, name: p.name, unit: p.unit, value: checked.value, second: second && p.secondUnit ? `${second} ${p.secondUnit}` : null,
        range: range ? rangeText(range) : "", flag: flagOf(checked, range), comment: short(input.notes?.[p.id], 200),
      };
      return [{ line, number: checked.number, range }];
    });
    if (problems.length) throw new Invalid(problems.join(" "));
    if (!results.some((r) => r.line.value)) throw new Invalid("Enter at least one value.");
    const critical = (lines: LabLine[]) => lines.filter((l) => isCritical(l.flag)).map((l) => `${l.parameterId}=${l.value}`).sort().join();
    const lines = results.map((r) => r.line);
    const content: LabContent = {
      test: order.service.name, outsideLab: order.service.labTestSetup!.outsideLab, sampleNumber: sample.number, sampleType: sample.sampleType,
      collectedAt: sample.createdAt.toISOString(), receivedAt: sample.receivedAt?.toISOString() ?? null, age: ageOf(order, sample.createdAt),
      method: short(input.method, 120), comment: short(input.comment, 1000), lines,
      criticalAt: !critical(lines) ? null : last?.criticalAt && critical(last.lines) === critical(lines) && last.sampleNumber === sample.number ? last.criticalAt : new Date().toISOString(),
    };
    const version = await saveDraft(tx, actor.userId, record.id, { content: { ...content } as unknown as Content, version: input.version, reason: short(input.reason, 300) ?? undefined, shared: true });
    await tx.testResult.deleteMany({ where: { recordVersionId: version.id } });
    await tx.testResult.createMany({ data: results.map(({ line, number, range }) => ({
      recordVersionId: version.id, parameterId: line.parameterId, value: line.value, numericValue: number, unit: line.unit, low: range?.low, high: range?.high,
      flag: line.flag ?? "NORMAL", method: content.method, comment: line.comment,
    })) });
    await saved(tx, actor, "result.saved", order, "clinical_record_version", version.id);
    await announce(tx, "result", order.branchId, requestId);
    return { version: version.version, critical: !!content.criticalAt };
  });
}

/** Locks the report, completes the order and lets the doctor see it. */
export async function signResults(actor: Actor, requestId: string, version: number) {
  const order = await orderOf(actor, "laboratory", requestId, "approve");
  return getDb().$transaction(async (tx) => {
    await lockOrder(tx, requestId);
    const recordId = order.request.clinicalRecords[0]?.id;
    const { signed: before, draft } = recordId ? await currentOf(recordId, tx) : { signed: null, draft: null };
    if (!recordId || !draft) throw new Invalid("There are no results to sign.");
    const content = draft.content as unknown as LabContent;
    if (!await tx.sample.count({ where: { number: content.sampleNumber, status: "RECEIVED" } })) throw new Invalid("The sample of these results was rejected. Enter results of the new sample.");
    const missing = content.lines.filter((l) => !l.value).map((l) => l.name);
    if (missing.length) throw new Invalid(`Still empty: ${missing.join(", ")}. Enter a value, or "Not done".`);
    if (content.criticalAt) await requireNotice(tx, requestId, content.criticalAt, "There is a critical value.");
    if (!before) await requireOpen(tx, order.id);
    return signReport(tx, actor, order, recordId, { content: draft.content as Content, version, first: !before });
  });
}

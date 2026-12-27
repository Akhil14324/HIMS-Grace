/**
 * Service requests and their tasks. Raising a task puts the patient under the care of the
 * department that receives it (access/policy.ts), so the department is chosen by routing only.
 * Audit and history entries hold IDs and status names; typed reasons and notes stay on the task.
 */
import "server-only";

import type { Prisma, Priority, VisitType, WorkItemStatus } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { workItemWhere } from "@/modules/access/policy";
import { auditDenied, authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { payerAt } from "@/modules/billing/accounts";
import { rupees } from "@/modules/billing/money";
import { chargeRequest, unchargeRequest, type GivenPrice } from "@/modules/billing/orders";
import { encounterInReach, visitInReach } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { patientLabels, patientWorkState } from "@/modules/patients/service";
import { pricesOf } from "@/modules/pricing/service";
import { scanCautions } from "@/modules/results/cautions";
import { settingOf } from "@/modules/settings/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";

import {
  BEFORE_WORK, groupOf, mayTake, NOT_ORDERED, ORDER_GROUPS, ownScreen, PRIORITIES, QUEUE_STATES, requestStatus, STEPS, UNFINISHED, type OrderGroup, type QueueState,
  type Standing, type Step,
} from "./policy";
import { countUnfinished, requestDetail, stepsWithTasks, workItemsScoped, type RequestRow, type TaskRow } from "./repository";
import { planRoute, type Plan } from "./routing";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const lock = (tx: Prisma.TransactionClient, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
const STALE = "Someone else changed this task. Reload and try again.";

/** Returns no task data. */
export const hasUnfinishedTask = async (patientId: string) => (await countUnfinished(patientId)) > 0;

export async function listWorkItems(actor: Actor) {
  return workItemsScoped(await authorize(actor, "work-item", "read"));
}

/** The departments in which the person holds this permission. */
const departmentsFor = (actor: Actor, action: "create" | "update" | "approve") => [...new Set(
  actor.grants.filter((g) => g.resource === "work-item" && g.action === action && g.departmentId).map((g) => g.departmentId!),
)];

async function number(tx: Prisma.TransactionClient, prefix: "SR" | "T", at: Date) {
  const [{ n }] = prefix === "SR"
    ? await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('service_request_number_seq') AS n`
    : await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('work_item_number_seq') AS n`;
  return `${prefix}${String(at.getUTCFullYear()).slice(2)}-${String(n).padStart(7, "0")}`;
}

/** Active departments of a branch in which the person may raise a request, for those with no own one. */
export async function sourceDepartments(actor: Actor, branchId: string) {
  await authorize(actor, "work-item", "create");
  const own = departmentsFor(actor, "create");
  return getDb().department.findMany({
    where: { branchId, isActive: true, ...(own.length ? { id: { in: own } } : {}) },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
}

export interface NewRequest {
  serviceId: string;
  priority: string;
  /** One per form, so a double click raises one request. */
  key: string;
  encounterId?: string;
  /** The reason, or a question for the department. */
  note?: string;
  quantity?: number;
  /** The doctor who asked for it, when someone else enters it. */
  orderedById?: string;
  /** For a counter, whose people do not open encounters: the request belongs to the visit's latest one. */
  visitId?: string;
  /** A price or discount the counter has checked it may give. */
  charge?: GivenPrice;
  /** Needed only without an encounter or a visit. */
  patientId?: string;
  branchId?: string;
  departmentId?: string;
  /** The warnings before a scan were read. */
  cautionSeen?: boolean;
}

interface Origin {
  patientId: string;
  branchId: string;
  visitId: string | null;
  encounterId: string | null;
  sourceDepartmentId: string;
  visitType: VisitType | null;
}

async function originOf(actor: Actor, input: Pick<NewRequest, "encounterId" | "visitId" | "patientId" | "branchId" | "departmentId">): Promise<Origin> {
  if (input.encounterId) {
    const encounter = await encounterInReach(actor, input.encounterId);
    if (!encounter) throw new Invalid("No such encounter.");
    if (encounter.status === "CANCELLED") throw new Invalid("This encounter was cancelled.");
    return {
      patientId: encounter.patientId, branchId: encounter.branchId, visitId: encounter.visitId,
      encounterId: encounter.id, sourceDepartmentId: encounter.departmentId, visitType: encounter.visit.type,
    };
  }
  if (input.visitId) {
    const visit = await visitInReach(actor, input.visitId);
    if (!visit?.encounter) throw new Invalid("No such visit.");
    if (visit.status !== "OPEN") throw new Invalid("This visit has ended.");
    return {
      patientId: visit.patientId, branchId: visit.branchId, visitId: visit.id,
      encounterId: visit.encounter.id, sourceDepartmentId: visit.encounter.departmentId, visitType: visit.type,
    };
  }
  const { patientId = "", branchId = "", departmentId = "" } = input;
  if (!uuid(patientId) || !uuid(branchId)) throw new Invalid("Choose a patient and a branch.");
  const departments = await sourceDepartments(actor, branchId);
  if (!departments.some((d) => d.id === departmentId)) throw new Invalid("Choose the department the request comes from.");
  return { patientId, branchId, visitId: null, encounterId: null, sourceDepartmentId: departmentId, visitType: null };
}

async function insured(tx: Prisma.TransactionClient, patientId: string, now: Date) {
  return (await patientWorkState(patientId, now, tx)).insured;
}

/** Creates the tasks, their documents, dependencies, history and outbox entries. */
async function createTasks(
  tx: Prisma.TransactionClient, actor: Actor,
  request: {
    id: string; patientId: string; branchId: string; visitId: string | null; encounterId: string | null;
    sourceDepartmentId: string; requestedById: string; priority: Priority;
  },
  plan: Plan, now: Date, charge?: GivenPrice,
) {
  const { id: requestId, ...shared } = request;
  const ids = new Map<string, string>();
  for (const step of plan.steps) {
    const blocked = step.dependsOnStepKeys.length > 0;
    const task = await tx.workItem.create({
      data: {
        ...shared, requestId, stepKey: step.stepKey, number: await number(tx, "T", now), serviceId: step.serviceId,
        destinationDepartmentId: step.departmentId, serviceDepartmentId: step.serviceDepartmentId,
        assignedTeamId: step.teamId, status: blocked ? "BLOCKED" : "PENDING", pendingOn: blocked ? "DEPENDENCY" : "DEPARTMENT",
        dueAt: step.dueWithinMinutes ? new Date(now.getTime() + step.dueWithinMinutes * 60_000) : null,
        workItemDocuments: { create: step.documents },
      },
      select: { id: true, status: true },
    });
    ids.set(step.stepKey, task.id);
    await tx.workItemEvent.create({ data: { workItemId: task.id, actorId: actor.userId, type: "created", toStatus: task.status } });
    await tx.outboxEvent.create({ data: { name: "work_item.created", payload: { id: task.id } } });
  }
  for (const step of plan.steps) {
    for (const on of step.dependsOnStepKeys) {
      await tx.workItemDependency.create({ data: { workItemId: ids.get(step.stepKey)!, dependsOnId: ids.get(on)! } });
    }
  }
  await chargeRequest(tx, actor.userId, requestId, charge);
  await announce(tx, "order", request.branchId, requestId);
}

/** The doctor an order is for, when someone who may not order enters it from a consultation or ward. */
async function orderingDoctor(actor: Actor, origin: Origin, orderedById?: string) {
  if (!origin.encounterId || permits(actor, "order", "create", { branchId: origin.branchId })) return null;
  if (!orderedById) throw new Invalid("Choose the doctor who ordered this.");
  if (!(await doctorsIn([origin.sourceDepartmentId])).some((d) => d.id === orderedById)) throw new Invalid("Choose a doctor of this department.");
  return orderedById;
}

/** Doctors to choose from; null when the person orders for themselves. */
export async function orderingDoctors(actor: Actor, encounterId: string) {
  const origin = await originOf(actor, { encounterId });
  if (permits(actor, "order", "create", { branchId: origin.branchId })) return null;
  return (await doctorsIn([origin.sourceDepartmentId])).map(({ id, name }) => ({ id, name }));
}

interface Wanted {
  serviceId: string;
  priority: string;
  note?: string;
  quantity?: number;
}

/** Checks what was asked for against the catalogue and the hospital's rules. */
async function checkWanted(origin: Origin, wanted: Wanted[], atCounter = false) {
  const ids = wanted.map((w) => w.serviceId);
  if (!ids.every(uuid)) throw new Invalid("Choose a service.");
  const services = new Map((await getDb().service.findMany({ where: { id: { in: ids }, isActive: true, module: { isActive: true } } })).map((s) => [s.id, s]));
  const scanNeedsReason = !atCounter && await settingOf("clinical.scanNeedsReason", { branchId: origin.branchId });
  return wanted.map((w) => {
    const priority = PRIORITIES.find((p) => p === w.priority);
    if (!priority) throw new Invalid("Choose a priority.");
    const service = services.get(w.serviceId);
    if (!service) throw new Invalid("Choose a service.");
    if (service.requiresEncounter && !origin.encounterId) throw new Invalid("This service is requested from an encounter.");
    const quantity = w.quantity ?? 1;
    if (!(quantity > 0 && quantity <= 1000)) throw new Invalid("Quantity must be from 1 to 1000.");
    const note = w.note?.trim().slice(0, 300) || null;
    if (!note && scanNeedsReason && groupOf(service.category) === "SCAN") throw new Invalid(`${service.name}: write the reason for the scan.`);
    return { service, priority, quantity, note };
  });
}

/** Creates one request and its tasks. The caller holds the lock on its key. */
async function createRequest(
  tx: Prisma.TransactionClient, actor: Actor, origin: Origin, wanted: Awaited<ReturnType<typeof checkWanted>>[number],
  given: { idempotencyKey: string; orderedById: string | null; now: Date; insured: boolean; charge?: GivenPrice },
) {
  const { visitType, ...where } = origin;
  const plan = await planRoute(tx, {
    serviceId: wanted.service.id, branchId: origin.branchId, visitType, priority: wanted.priority, insured: given.insured,
  }, given.now);
  const unrouted = plan.missing.length > 0;
  const request = await tx.serviceRequest.create({
    data: {
      ...where, number: await number(tx, "SR", given.now), serviceId: wanted.service.id, requestedById: actor.userId,
      priority: wanted.priority, status: unrouted ? "UNROUTED" : "ROUTED", routingRuleId: plan.ruleId, idempotencyKey: given.idempotencyKey,
      clinicalNote: wanted.note, quantity: wanted.quantity, orderedById: given.orderedById,
    },
    select: { id: true, number: true, status: true },
  });
  if (!unrouted) {
    await createTasks(tx, actor, { ...where, id: request.id, requestedById: actor.userId, priority: wanted.priority }, plan, given.now, given.charge);
  }
  await recordAudit({
    ...by(actor), action: unrouted ? "service_request.unrouted" : "service_request.raised", outcome: "SUCCESS",
    entityType: "service_request", entityId: request.id, patientId: origin.patientId, branchId: origin.branchId,
  }, tx);
  return request;
}

async function originFor(actor: Actor, input: Omit<NewRequest, "serviceId" | "priority">) {
  await authorize(actor, "work-item", "create");
  if (!uuid(input.key)) throw new Invalid("Reload the page and try again.");
  const origin = await originOf(actor, input);
  await requirePermission(actor, "work-item", "create", {
    branchId: origin.branchId, departmentId: origin.sourceDepartmentId, patientId: origin.patientId,
  });
  return origin;
}

async function openRecord(tx: Prisma.TransactionClient, patientId: string, now: Date) {
  const state = await patientWorkState(patientId, now, tx);
  if (!state.open) throw new Invalid("This patient record is closed. Open the current record.");
  return state;
}

/** The person was not told yet of something that may speak against the scan. */
export class ScanCaution extends Invalid {}

const isScan = (wanted: { service: { category: string } }[]) => wanted.some((w) => groupOf(w.service.category) === "SCAN");

/** A warning that cannot be passed over: whoever orders says that it was considered. */
async function refuseUnseenCautions(tx: Prisma.TransactionClient, actor: Actor, patientId: string) {
  const cautions = await scanCautions(patientId, undefined, tx);
  if (!cautions.length) return;
  throw new ScanCaution(permits(actor, "clinical-history", "read")
    ? `Before ordering a scan: ${cautions.map((c) => c.text).join(" ")} Nothing was sent.`
    : "An earlier scan had a safety warning. Ask the doctor before ordering this one. Nothing was sent.");
}

/** Saves by itself, or as part of the caller's transaction when one is given. */
export async function raiseRequest(actor: Actor, input: NewRequest, given?: Prisma.TransactionClient) {
  const origin = await originFor(actor, input);
  // Added at a billing counter, it is what the patient asked to buy: nobody ordered it.
  const atCounter = !input.encounterId;
  const orderedById = atCounter ? null : await orderingDoctor(actor, origin, input.orderedById);
  const [wanted] = await checkWanted(origin, [input], atCounter);
  const idempotencyKey = `${actor.userId}:${input.key}`;
  const save = async (tx: Prisma.TransactionClient) => {
    await lock(tx, "request:" + idempotencyKey);
    const repeated = await tx.serviceRequest.findUnique({ where: { idempotencyKey }, select: { id: true, number: true, status: true } });
    if (repeated) return { ...repeated, repeated: true };
    const now = new Date();
    const { insured } = await openRecord(tx, origin.patientId, now);
    // At a counter nobody orders anything; radiology is shown the warning before the scan.
    if (!atCounter && !input.cautionSeen && isScan([wanted])) await refuseUnseenCautions(tx, actor, origin.patientId);
    return { ...await createRequest(tx, actor, origin, wanted, { idempotencyKey, orderedById, now, insured, charge: input.charge }), repeated: false };
  };
  return given ? save(given) : getDb().$transaction(save);
}

export interface NewRequests {
  encounterId: string;
  /** One per form, so a double click sends them once. */
  key: string;
  items: Wanted[];
  orderedById?: string;
  /** Send although the same test was asked for in the last 24 hours. */
  repeatAnyway?: boolean;
  /** The warnings before a scan were read. */
  cautionSeen?: boolean;
}

/** The person was not told yet that the same test was asked for in the last 24 hours. */
export class AskedBefore extends Invalid {}

/** Sends several tests at once: all of them, or none. */
export async function raiseRequests(actor: Actor, input: NewRequests) {
  const origin = await originFor(actor, input);
  if (!input.items.length) throw new Invalid("Add at least one test or service.");
  if (input.items.length > 30) throw new Invalid("Send up to 30 at a time.");
  if (new Set(input.items.map((i) => i.serviceId)).size < input.items.length) throw new Invalid("The same test is listed twice. Change its quantity instead.");
  const orderedById = await orderingDoctor(actor, origin, input.orderedById);
  const wanted = await checkWanted(origin, input.items);
  const key = `${actor.userId}:${input.key}:`;
  return getDb().$transaction(async (tx) => {
    // One at a time for a patient, so that two people sending the same test see each other's.
    await lock(tx, "orders:" + origin.patientId);
    const sent = await tx.serviceRequest.findMany({ where: { idempotencyKey: { startsWith: key } }, select: { id: true, number: true, status: true }, orderBy: { number: "asc" } });
    if (sent.length) return sent;
    const now = new Date();
    const { insured } = await openRecord(tx, origin.patientId, now);
    if (!input.repeatAnyway) {
      const earlier = await tx.serviceRequest.findMany({
        where: {
          serviceId: { in: input.items.map((i) => i.serviceId) }, status: { not: "CANCELLED" }, createdAt: { gt: new Date(now.getTime() - 86_400_000) },
          patient: { OR: [{ id: origin.patientId }, { mergedIntoId: origin.patientId }] },
        },
        select: { number: true, service: { select: { name: true } } }, distinct: ["serviceId"],
      });
      if (earlier.length) {
        throw new AskedBefore(`Already asked for in the last 24 hours: ${earlier.map((e) => `${e.service.name} (${e.number})`).join(", ")}. Nothing was sent.`);
      }
    }
    if (!input.cautionSeen && isScan(wanted)) await refuseUnseenCautions(tx, actor, origin.patientId);
    const made = [];
    for (const item of wanted) {
      made.push(await createRequest(tx, actor, origin, item, { idempotencyKey: key + item.service.id, orderedById, now, insured }));
    }
    return made;
  });
}

/** Tests and services to order, by typing or by group, with the price for this patient's payer. */
export async function findTests(actor: Actor, input: { encounterId: string; query?: string; group?: string }) {
  await authorize(actor, "work-item", "create");
  const origin = await originOf(actor, input);
  const words = (input.query ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  const group = input.group && Object.hasOwn(ORDER_GROUPS, input.group) ? ORDER_GROUPS[input.group as OrderGroup] : null;
  if (words.join("").length < 2 && !group) return [];
  const listed = Object.values(ORDER_GROUPS).flatMap((g) => g.categories);
  const found = await getDb().service.findMany({
    where: { AND: [
      { isActive: true, module: { isActive: true }, category: { notIn: NOT_ORDERED }, billHeading: { not: "ADMISSION" } },
      group ? { category: group.categories.length ? { in: group.categories } : { notIn: listed } } : {},
      ...words.map((w) => ({ OR: [{ name: { contains: w, mode: "insensitive" as const } }, { code: { contains: w, mode: "insensitive" as const } }] })),
    ] },
    select: { id: true, name: true, category: true, defaultPriority: true }, orderBy: { name: "asc" }, take: 20,
  });
  const prices = await pricesFor(actor, origin, found.map((s) => s.id));
  return found.map((s) => ({ id: s.id, name: s.name, group: groupOf(s.category), priority: s.defaultPriority, price: prices.get(s.id) ?? null }));
}

/** In rupees, or nothing when the role or the hospital does not show prices to clinicians. */
async function pricesFor(actor: Actor, origin: Origin, serviceIds: string[]): Promise<Map<string, string>> {
  if (!serviceIds.length || !permits(actor, "price", "read", { branchId: origin.branchId })) return new Map();
  if (!(await settingOf("clinical.doctorsSeePrices", { branchId: origin.branchId }))) return new Map();
  const [branch, account] = await Promise.all([
    getDb().branch.findUniqueOrThrow({ where: { id: origin.branchId }, select: { hospitalId: true } }),
    origin.visitId ? getDb().patientAccount.findUnique({ where: { visitId: origin.visitId }, select: { id: true } }) : null,
  ]);
  const payer = account && await payerAt(account.id);
  const prices = await pricesOf({ serviceIds }, { hospitalId: branch.hospitalId, branchId: origin.branchId, payerId: payer?.payerId });
  return new Map([...prices].map(([id, amount]) => [id, rupees(amount)]));
}

/** Withdraws a whole request before any department has started on it. */
export async function cancelRequest(actor: Actor, requestId: string, reason: string) {
  const access = await authorize(actor, "work-item", "read");
  const request = uuid(requestId) ? await getDb().serviceRequest.findFirst({
    where: { id: requestId, OR: [{ workItems: { some: workItemWhere(access) } }, { requestedById: actor.userId }, { orderedById: actor.userId }] },
  }) : null;
  if (!request) {
    await auditDenied(actor, "work-item", "update");
    throw new Invalid("No such request.");
  }
  await requirePermission(actor, "work-item", "update", {
    branchId: request.branchId, departmentId: request.sourceDepartmentId, patientId: request.patientId, requestedById: request.requestedById,
  });
  const mine = [request.requestedById, request.orderedById].includes(actor.userId) || departmentsFor(actor, "update").includes(request.sourceDepartmentId);
  if (!mine) throw new Invalid("Only the department that asked for this can cancel it.");
  const why = text(reason, "A reason", 300);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "sr:" + requestId);
    const now = await tx.serviceRequest.findUniqueOrThrow({ where: { id: requestId }, select: { status: true, workItems: { select: { id: true, status: true } } } });
    if (now.status === "CANCELLED") throw new Invalid("This request is already cancelled.");
    const open = now.workItems.filter((t) => t.status !== "CANCELLED" && t.status !== "REJECTED");
    if (now.status === "COMPLETED" || open.some((t) => !BEFORE_WORK.includes(t.status))) {
      throw new Invalid("The department has started this. Ask them to stop it.");
    }
    for (const task of open) {
      await tx.workItem.update({ where: { id: task.id }, data: { status: "CANCELLED", cancelReason: why, pendingOn: "NONE", version: { increment: 1 } } });
      await tx.workItemEvent.create({ data: { workItemId: task.id, actorId: actor.userId, type: "status", fromStatus: task.status, toStatus: "CANCELLED" } });
    }
    if (now.workItems.length) await settle(tx, actor, requestId);
    else await tx.serviceRequest.update({ where: { id: requestId }, data: { status: "CANCELLED", version: { increment: 1 } } });
    await recordAudit({
      ...by(actor), action: "service_request.cancelled", outcome: "SUCCESS", entityType: "service_request", entityId: requestId,
      patientId: request.patientId, branchId: request.branchId,
    }, tx);
  });
}

/** What was asked for in a visit, briefly: for the consultation screen. */
export async function visitOrders(actor: Actor, visitId: string) {
  const access = await authorize(actor, "work-item", "read");
  const visible = workItemWhere(access);
  const departments = departmentsFor(actor, "update");
  const rows = await getDb().serviceRequest.findMany({
    where: { AND: [{ visitId }, { OR: [{ workItems: { some: visible } }, { requestedById: actor.userId }, { orderedById: actor.userId }] }] },
    select: {
      id: true, number: true, status: true, priority: true, createdAt: true, clinicalNote: true, quantity: true, confirmedAt: true,
      orderedById: true, requestedById: true, sourceDepartmentId: true,
      service: { select: { name: true } }, requestedBy: { select: { name: true } }, orderedBy: { select: { name: true } },
      workItems: { select: { id: true, status: true, service: { select: { name: true } }, destinationDepartment: { select: { name: true } }, outcome: true, rejectionReason: true, cancelReason: true }, orderBy: { number: "asc" } },
      clinicalRecords: { where: { type: { in: ["LAB_REPORT", "RADIOLOGY_REPORT"] }, clinicalRecordVersions: { some: { status: "SIGNED" } } }, select: { id: true } },
    },
    orderBy: { createdAt: "desc" }, take: 50,
  });
  const mayUpdate = permits(actor, "work-item", "update");
  return rows.map(({ clinicalRecords, quantity, ...r }) => ({
    ...r, quantity: Number(quantity), reportId: clinicalRecords[0]?.id ?? null,
    mayCancel: mayUpdate && (r.status === "ROUTED" || r.status === "UNROUTED") && r.workItems.every((t) => BEFORE_WORK.includes(t.status) || t.status === "REJECTED" || t.status === "CANCELLED")
      && ([r.requestedById, r.orderedById].includes(actor.userId) || departments.includes(r.sourceDepartmentId)),
  }));
}
export type VisitOrder = Awaited<ReturnType<typeof visitOrders>>[number];

/** Orders others entered in this doctor's name that the doctor has not confirmed yet. */
export async function ordersToConfirm(actor: Actor) {
  await authorize(actor, "order", "update");
  const rows = await getDb().serviceRequest.findMany({
    where: { orderedById: actor.userId, confirmedAt: null, status: { not: "CANCELLED" } },
    select: {
      id: true, number: true, patientId: true, encounterId: true, createdAt: true, priority: true, clinicalNote: true,
      service: { select: { name: true } }, requestedBy: { select: { name: true } }, branch: { select: { timezone: true } },
    },
    orderBy: { createdAt: "asc" }, take: 50,
  });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null }));
}

export async function confirmOrders(actor: Actor, ids: string[]) {
  await authorize(actor, "order", "update");
  const chosen = ids.filter(uuid);
  if (!chosen.length) throw new Invalid("Choose an order to confirm.");
  return getDb().$transaction(async (tx) => {
    const { count } = await tx.serviceRequest.updateMany({
      where: { id: { in: chosen }, orderedById: actor.userId, confirmedAt: null }, data: { confirmedAt: new Date(), version: { increment: 1 } },
    });
    if (!count) throw new Invalid("Nothing here is waiting for you to confirm.");
    await recordAudit({ ...by(actor), action: "service_request.confirmed", outcome: "SUCCESS", entityType: "service_request", entityId: chosen[0], metadata: { ids: chosen, count } }, tx);
    return count;
  });
}

// ───── Tasks ─────

function standing(actor: Actor, task: { destinationDepartmentId: string; sourceDepartmentId: string; requestedById: string }): Standing {
  const updates = departmentsFor(actor, "update");
  const mayUpdate = permits(actor, "work-item", "update");
  return {
    performs: updates.includes(task.destinationDepartmentId),
    manages: departmentsFor(actor, "approve").includes(task.destinationDepartmentId),
    requests: mayUpdate && (task.requestedById === actor.userId || updates.includes(task.sourceDepartmentId)),
  };
}

/** A task the person can see, or a refusal that looks the same as a missing one. */
async function taskInReach(actor: Actor, id: string) {
  const access = await authorize(actor, "work-item", "read");
  const task = uuid(id) ? await getDb().workItem.findFirst({ where: { AND: [{ id }, workItemWhere(access)] } }) : null;
  if (!task) {
    await auditDenied(actor, "work-item", "read");
    throw new Invalid("No such task.");
  }
  return task;
}

async function finishedElsewhere(task: { serviceId: string; visitId: string | null }) {
  const service = await getDb().service.findUniqueOrThrow({ where: { id: task.serviceId }, select: { labTestSetup: { select: { id: true } }, module: { select: { code: true } } } });
  return !!ownScreen({ visitId: task.visitId, service });
}

const guard = (actor: Actor, action: "update" | "approve", task: Awaited<ReturnType<typeof taskInReach>>, departmentId: string) =>
  requirePermission(actor, "work-item", action, {
    branchId: task.branchId, departmentId, patientId: task.patientId, requestedById: task.requestedById,
  });

const taskAudit = (actor: Actor, action: string, task: { id: string; patientId: string; branchId: string }) => ({
  ...by(actor), action, outcome: "SUCCESS" as const, entityType: "work_item", entityId: task.id,
  patientId: task.patientId, branchId: task.branchId,
});

/** Recomputes the request, and releases tasks whose prerequisites are all complete. */
async function settle(tx: Prisma.TransactionClient, actor: Actor, requestId: string) {
  const request = await tx.serviceRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: {
      routingRule: { include: { routingRuleSteps: true } },
      workItems: { include: { workItemDependenciesAsWorkItem: { include: { dependsOn: { select: { status: true } } } } } },
    },
  });
  for (const task of request.workItems) {
    const waits = task.workItemDependenciesAsWorkItem;
    if (task.status !== "BLOCKED" || !waits.every((d) => d.dependsOn.status === "COMPLETED")) continue;
    await tx.workItem.update({ where: { id: task.id }, data: { status: "PENDING", pendingOn: "DEPARTMENT", version: { increment: 1 } } });
    await tx.workItemEvent.create({ data: { workItemId: task.id, actorId: actor.userId, type: "status", fromStatus: "BLOCKED", toStatus: "PENDING" } });
  }
  const optional = new Set(request.routingRule?.routingRuleSteps.filter((s) => !s.isMandatory).map((s) => s.stepKey));
  const status = requestStatus(request.workItems.map((t) => ({ status: t.status, isMandatory: !optional.has(t.stepKey ?? "") })));
  if (status !== request.status) {
    await tx.serviceRequest.update({ where: { id: requestId }, data: { status, version: { increment: 1 } } });
    // Nobody will do it, so nobody pays for it.
    if (status === "CANCELLED") await unchargeRequest(tx, actor.userId, requestId, "The request was cancelled or refused");
  }
  await announce(tx, "order", request.branchId, requestId);
}

/**
 * Moves a department's task along as its own screens do the work, so that nobody ticks it by hand:
 * collecting a sample starts it, signing the report completes it. The caller has checked that the
 * person may do that work in the department, and runs this in the same transaction.
 */
export async function advanceRequest(
  tx: Prisma.TransactionClient, actor: Actor, requestId: string, input: {
    to: "IN_PROGRESS" | "COMPLETED"; departmentIds: string[]; outcome?: string;
    /** False when the person helps from another department, such as a nurse who takes the sample. */
    assign?: boolean;
  },
) {
  await lock(tx, "sr:" + requestId);
  const task = await tx.workItem.findFirst({ where: { requestId, destinationDepartmentId: { in: input.departmentIds }, status: { in: UNFINISHED } }, orderBy: { number: "asc" } });
  if (!task) throw new Invalid("This request is finished, cancelled or for another department.");
  if (task.status === "BLOCKED") throw new Invalid("This request is waiting for another department.");
  const now = new Date();
  const path: WorkItemStatus[] = ["ACCEPTED", "IN_PROGRESS", "COMPLETED"];
  const goal = path.indexOf(input.to);
  let from: WorkItemStatus = task.status;
  for (const [i, to] of path.entries()) {
    if (i > goal || (path.includes(from) && path.indexOf(from) >= i) || (from === "ON_HOLD" && to === "ACCEPTED")) continue;
    await tx.workItemEvent.create({ data: { workItemId: task.id, actorId: actor.userId, type: "status", fromStatus: from, toStatus: to } });
    from = to;
  }
  if (from === task.status) return;
  await tx.workItem.update({ where: { id: task.id }, data: {
    status: from, version: { increment: 1 }, acceptedAt: task.acceptedAt ?? now, assignedUserId: task.assignedUserId ?? (input.assign === false ? null : actor.userId), pendingOn: from === "COMPLETED" ? "NONE" : "USER",
    ...(from === "COMPLETED" ? { completedAt: now, completedById: actor.userId, outcome: input.outcome?.slice(0, 200) ?? "Done" } : {}),
  } });
  await recordAudit(taskAudit(actor, `work_item.${from.toLowerCase()}`, task), tx);
  await settle(tx, actor, requestId);
}

// ───── For billing, when a counter cancels what was ordered. Its approval is the permission. ─────

const BEGUN: WorkItemStatus[] = ["IN_PROGRESS", "ON_HOLD", "COMPLETED"];

/** Keeps departments from starting these until the transaction ends. */
export async function holdRequests(tx: Prisma.TransactionClient, requestIds: string[]) {
  for (const id of [...new Set(requestIds)].sort()) await lock(tx, "sr:" + id);
}

export async function startedRequests(tx: Prisma.TransactionClient, requestIds: string[]): Promise<Set<string>> {
  const rows = await tx.workItem.findMany({ where: { requestId: { in: requestIds }, status: { in: BEGUN } }, select: { requestId: true } });
  return new Set(rows.map((r) => r.requestId!));
}

/** Stops an order nobody has started. One under way stays with its department. */
export async function withdrawRequest(tx: Prisma.TransactionClient, actor: Actor, requestId: string, reason: string) {
  await holdRequests(tx, [requestId]);
  if ((await startedRequests(tx, [requestId])).size) return;
  const tasks = await tx.workItem.findMany({ where: { requestId, status: { in: UNFINISHED } } });
  for (const task of tasks) {
    await tx.workItem.update({ where: { id: task.id }, data: { status: "CANCELLED", pendingOn: "NONE", cancelReason: reason.slice(0, 300), version: { increment: 1 } } });
    await tx.workItemEvent.create({ data: { workItemId: task.id, actorId: actor.userId, type: "status", fromStatus: task.status, toStatus: "CANCELLED" } });
    await recordAudit(taskAudit(actor, "work_item.cancelled", task), tx);
  }
  if (tasks.length) await settle(tx, actor, requestId);
}

/** Part of an order was cancelled before it was started. */
export async function reduceRequest(tx: Prisma.TransactionClient, actor: Actor, requestId: string, quantity: Prisma.Decimal) {
  await holdRequests(tx, [requestId]);
  if ((await startedRequests(tx, [requestId])).size) return;
  const request = await tx.serviceRequest.update({ where: { id: requestId }, data: { quantity, version: { increment: 1 } } });
  await recordAudit({
    ...by(actor), action: "service_request.reduced", outcome: "SUCCESS", entityType: "service_request", entityId: requestId, patientId: request.patientId, branchId: request.branchId,
  }, tx);
  await announce(tx, "order", request.branchId, requestId);
}

export interface TaskChange {
  step: string;
  version: number;
  reason?: string;
  outcome?: string;
  note?: string;
}

export async function changeTask(actor: Actor, id: string, input: TaskChange) {
  const step = input.step as Step;
  if (!Object.hasOwn(STEPS, step)) throw new Invalid("Unknown action.");
  const task = await taskInReach(actor, id);
  const who = standing(actor, task);
  if (!STEPS[step].from.includes(task.status)) throw new Invalid("That step is not possible for this task.");
  if (!mayTake(step, task.status, who)) {
    await auditDenied(actor, "work-item", "update", task.patientId);
    throw new Invalid("That is for another department, or for a Department Manager.");
  }
  if (step === "complete" && await finishedElsewhere(task)) throw new Invalid("Finish this in the laboratory or radiology screen: signing the report completes it.");
  // Cancelling work that has started is the manager's decision.
  const asManager = step === "cancel" && who.manages;
  const forRequester = step === "cancel" && !who.manages && !who.performs;
  await guard(actor, asManager ? "approve" : "update", task, forRequester ? task.sourceDepartmentId : task.destinationDepartmentId);

  const to = STEPS[step].to;
  const reason = step === "reject" || step === "hold" || step === "cancel" ? text(input.reason ?? "", "A reason", 300) : null;
  const outcome = step === "complete" ? text(input.outcome ?? "", "The outcome", 200) : null;
  const note = step === "complete" && input.note?.trim() ? text(input.note, "Note", 1000) : null;
  const now = new Date();

  await getDb().$transaction(async (tx) => {
    // One request at a time, so two tasks finishing together both count.
    if (task.requestId) await lock(tx, "sr:" + task.requestId);
    if (step === "complete" && await tx.workItemDocument.count({ where: { workItemId: id, isMandatory: true, satisfiedAt: null } })) {
      throw new Invalid("Tick every mandatory document first.");
    }
    const { count } = await tx.workItem.updateMany({
      where: { id, version: input.version },
      data: {
        status: to, version: { increment: 1 },
        pendingOn: to === "ACCEPTED" || to === "IN_PROGRESS" || to === "ON_HOLD" ? "USER" : "NONE",
        ...(step === "accept" ? { acceptedAt: now, assignedUserId: task.assignedUserId ?? actor.userId } : {}),
        ...(step === "reject" ? { rejectionReason: reason } : {}),
        ...(step === "cancel" ? { cancelReason: reason } : {}),
        ...(step === "complete" ? { completedAt: now, completedById: actor.userId, outcome, completionNote: note } : {}),
      },
    });
    if (!count) throw new Invalid(STALE);
    await tx.workItemEvent.create({
      data: {
        workItemId: id, actorId: actor.userId, type: "status", fromStatus: task.status, toStatus: to,
        // The task has no field for why it is held, so the history keeps it.
        ...(step === "hold" ? { details: { reason } } : {}),
      },
    });
    await tx.outboxEvent.create({ data: { name: `work_item.${to.toLowerCase()}`, payload: { id } } });
    await recordAudit(taskAudit(actor, `work_item.${to.toLowerCase()}`, task), tx);
    if (task.requestId) await settle(tx, actor, task.requestId);
  });
}

export async function tickDocument(actor: Actor, taskId: string, documentId: string) {
  const task = await taskInReach(actor, taskId);
  if (!UNFINISHED.includes(task.status)) throw new Invalid("This task is finished.");
  if (!standing(actor, task).performs) throw new Invalid("Only the performing department ticks documents.");
  await guard(actor, "update", task, task.destinationDepartmentId);
  if (!uuid(documentId)) throw new Invalid("No such document.");
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.workItemDocument.updateMany({
      where: { id: documentId, workItemId: taskId, satisfiedAt: null },
      data: { satisfiedAt: new Date(), satisfiedById: actor.userId },
    });
    if (!count) throw new Invalid("That document is already ticked or does not belong to this task.");
    await tx.workItemEvent.create({ data: { workItemId: taskId, actorId: actor.userId, type: "document", details: { documentId } } });
    await recordAudit(taskAudit(actor, "work_item.document", task), tx);
  });
}

/** People who can be given tasks of these departments. */
export async function assignable(actor: Actor, departmentIds: string[]) {
  const managed = departmentsFor(actor, "approve").filter((d) => departmentIds.includes(d));
  if (!managed.length) return new Map<string, { id: string; name: string }[]>();
  const now = new Date();
  const roles = await getDb().userRole.findMany({
    where: {
      departmentId: { in: managed }, revokedAt: null, pendingApproval: false, validFrom: { lte: now },
      OR: [{ validTo: null }, { validTo: { gt: now } }], user: { status: "ACTIVE" },
      role: { isActive: true, rolePermissions: { some: { permission: { resource: "work-item", action: "update" } } } },
    },
    select: { departmentId: true, user: { select: { id: true, name: true } } },
  });
  return new Map(managed.map((d) => [d, [...new Map(roles.filter((r) => r.departmentId === d).map((r) => [r.user.id, r.user])).values()]]));
}

export async function assignTask(actor: Actor, id: string, userId: string, version: number) {
  const task = await taskInReach(actor, id);
  if (!UNFINISHED.includes(task.status)) throw new Invalid("This task is finished.");
  if (!standing(actor, task).manages) {
    await auditDenied(actor, "work-item", "approve", task.patientId);
    throw new Invalid("Only the Department Manager assigns tasks.");
  }
  await guard(actor, "approve", task, task.destinationDepartmentId);
  const people = (await assignable(actor, [task.destinationDepartmentId])).get(task.destinationDepartmentId) ?? [];
  if (!people.some((p) => p.id === userId)) throw new Invalid("Choose someone from this department.");
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.workItem.updateMany({ where: { id, version }, data: { assignedUserId: userId, version: { increment: 1 } } });
    if (!count) throw new Invalid(STALE);
    await tx.workItemEvent.create({ data: { workItemId: id, actorId: actor.userId, type: "assigned", details: { userId } } });
    await recordAudit(taskAudit(actor, "work_item.assigned", task), tx);
  });
}

// ───── Lists ─────

/** Names, people and the buttons each task offers this person. */
async function present(actor: Actor, requests: RequestRow[]) {
  const tasks = requests.flatMap((r) => r.workItems);
  const people = await assignable(actor, tasks.map((t) => t.destinationDepartmentId));
  const labels = await patientLabels(actor, requests.map((r) => r.patientId));
  // From every task, not only the visible ones: another department's step is not a missing one.
  const made = await stepsWithTasks(requests.map((r) => r.id));
  const view = (task: TaskRow, request: RequestRow) => {
    const who = standing(actor, task);
    const open = UNFINISHED.includes(task.status);
    return {
      ...task,
      steps: (Object.keys(STEPS) as Step[]).filter((s) => mayTake(s, task.status, who) && !(s === "complete" && ownScreen(task))),
      /** Where the performing department does this work, when it has its own screen. */
      screen: who.performs && ownScreen(task) ? `/${ownScreen(task)}/orders/${request.id}` : null,
      mayTick: open && who.performs,
      people: open && who.manages ? people.get(task.destinationDepartmentId) ?? [] : [],
      /** A prerequisite was refused or cancelled, so this will not start by itself. */
      stuck: task.status === "BLOCKED" && task.workItemDependenciesAsWorkItem.some(
        (d) => d.dependsOn.status === "CANCELLED" || d.dependsOn.status === "REJECTED"),
      overdue: open && !!task.dueAt && task.dueAt < new Date(),
      holdReason: task.status === "ON_HOLD" ? holdReason(task) : null,
      requestNumber: request.number,
    };
  };
  return requests.map((request) => {
    return {
      ...request,
      patient: labels.get(request.patientId) ?? null,
      /** Rule steps with no task: optional ones nobody performs, or conditions that did not apply. */
      leftOut: request.status === "UNROUTED" ? []
        : request.routingRule?.routingRuleSteps.filter((s) => !made.has(`${request.id}:${s.stepKey}`)).map((s) => s.service.name) ?? [],
      tasks: request.workItems.map((t) => view(t, request)),
    };
  });
}

function holdReason(task: TaskRow): string | null {
  const details = task.workItemEvents.find((e) => e.toStatus === "ON_HOLD")?.details;
  return details && typeof details === "object" && "reason" in details ? String(details.reason) : null;
}

export type RequestView = Awaited<ReturnType<typeof present>>[number];
export type TaskView = RequestView["tasks"][number];

async function viewed(actor: Actor, results: number, patientId?: string) {
  await recordAudit({ ...by(actor), action: "work-item.list", outcome: "SUCCESS", entityType: "work_item", patientId, metadata: { results } });
}

/** Requests of which the person can see at least one task, or raised themselves. */
async function requestsFor(actor: Actor, filter: Prisma.ServiceRequestWhereInput) {
  const access = await authorize(actor, "work-item", "read");
  const visible = workItemWhere(access);
  const rows = await getDb().serviceRequest.findMany({
    where: { AND: [filter, { OR: [{ workItems: { some: visible } }, { requestedById: actor.userId }] }] },
    select: requestDetail(visible), orderBy: { createdAt: "desc" }, take: 100,
  });
  return present(actor, rows);
}

export async function listEncounterRequests(actor: Actor, encounterId: string) {
  const rows = await requestsFor(actor, { encounterId });
  await viewed(actor, rows.length, rows[0]?.patientId);
  return rows;
}

/** Everything asked for during a visit, such as an admission, from any department. */
export async function listVisitRequests(actor: Actor, visitId: string) {
  const rows = await requestsFor(actor, { visitId });
  await viewed(actor, rows.length, rows[0]?.patientId);
  return rows;
}

export async function listPatientRequests(actor: Actor, patientId: string) {
  // A merged record's history belongs to the survivor.
  const rows = await requestsFor(actor, { patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } });
  await viewed(actor, rows.length, patientId);
  return rows;
}

/** For My Work: unfinished tasks sent to the person's departments, and what they raised lately. */
export async function myTasks(actor: Actor, branchId: string) {
  const access = await authorize(actor, "work-item", "read");
  const departments = [...new Set(actor.grants
    .filter((g) => g.resource === "work-item" && g.action === "read" && g.departmentId).map((g) => g.departmentId!))];
  const incoming = departments.length ? await getDb().serviceRequest.findMany({
    where: { branchId, workItems: { some: { AND: [
      workItemWhere(access), { destinationDepartmentId: { in: departments }, status: { in: UNFINISHED } },
    ] } } },
    select: requestDetail({ AND: [workItemWhere(access), { destinationDepartmentId: { in: departments }, status: { in: UNFINISHED } }] }),
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }], take: 100,
  }) : [];
  const since = new Date(Date.now() - 30 * 86_400_000);
  const raised = await requestsFor(actor, { branchId, requestedById: actor.userId, createdAt: { gte: since } });
  const rows = await present(actor, incoming);
  await viewed(actor, rows.length);
  return { incoming: rows, raised };
}

/**
 * One department's tasks. The departments offered are the person's own and those holding a task
 * they may see; the rows are filtered by the same rule, so a typed ID opens nothing more.
 */
export async function departmentQueue(actor: Actor, branchId: string, wanted: { departmentId?: string; state?: string }) {
  const access = await authorize(actor, "work-item", "read");
  const visible = workItemWhere(access);
  const own = actor.grants
    .filter((g) => g.resource === "work-item" && g.action === "read" && g.departmentId).map((g) => g.departmentId!);
  const departments = await getDb().department.findMany({
    where: { branchId, OR: [{ id: { in: own } }, { workItemsAsDestinationDepartment: { some: visible } }] },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  const departmentId = (departments.find((d) => d.id === wanted.departmentId)
    ?? departments.find((d) => own.includes(d.id)) ?? departments[0])?.id;
  const state: QueueState = wanted.state && Object.hasOwn(QUEUE_STATES, wanted.state) ? wanted.state as QueueState : "open";
  const shown = departmentId
    ? { AND: [visible, { destinationDepartmentId: departmentId, status: { in: QUEUE_STATES[state].statuses } }] }
    : null;
  const found = shown ? await getDb().serviceRequest.findMany({
    where: { branchId, workItems: { some: shown } },
    select: requestDetail(shown),
    // Waiting work: most urgent, then oldest. Finished work: newest first.
    orderBy: state === "open" ? [{ priority: "desc" }, { createdAt: "asc" }] : [{ createdAt: "desc" }],
    take: 100,
  }) : [];
  const rows = await present(actor, found);
  await viewed(actor, rows.length);
  return { departments, departmentId, state, rows };
}

// ───── Requests nobody can perform yet. For administrators of the routing configuration. ─────

async function unroutedScope(actor: Actor): Promise<Prisma.ServiceRequestWhereInput> {
  const access = await authorize(actor, "catalogue", "update");
  const everywhere = access.grants.some((g) => g.scope === "INSTALLATION");
  return {
    status: "UNROUTED",
    ...(everywhere ? {} : { branch: { hospitalId: { in: access.grants.map((g) => g.hospitalId!).filter(Boolean) } } }),
  };
}

export async function listUnrouted(actor: Actor) {
  const rows = await getDb().serviceRequest.findMany({
    where: await unroutedScope(actor),
    include: {
      service: { select: { name: true } }, branch: { select: { name: true, timezone: true } },
      sourceDepartment: { select: { name: true } }, visit: { select: { type: true } },
    },
    orderBy: { createdAt: "asc" }, take: 100,
  });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  const now = new Date();
  return getDb().$transaction(async (tx) => {
    const list = [];
    for (const r of rows) {
      const plan = await planRoute(tx, {
        serviceId: r.serviceId, branchId: r.branchId, visitType: r.visit?.type ?? null, priority: r.priority,
        insured: await insured(tx, r.patientId, now),
      }, now);
      list.push({ ...r, patient: labels.get(r.patientId) ?? null, missing: plan.missing });
    }
    return list;
  });
}

async function unrouted(actor: Actor, id: string) {
  const scope = await unroutedScope(actor);
  const request = uuid(id)
    ? await getDb().serviceRequest.findFirst({
      where: { AND: [scope, { id }] }, include: { branch: true, visit: { select: { type: true } } },
    })
    : null;
  if (!request) throw new Invalid("No such unrouted request.");
  await requirePermission(actor, "catalogue", "update", { branchId: request.branchId, hospitalId: request.branch.hospitalId });
  return request;
}

export async function routeAgain(actor: Actor, id: string) {
  const request = await unrouted(actor, id);
  await getDb().$transaction(async (tx) => {
    await lock(tx, "sr:" + id);
    const now = new Date();
    if (!(await patientWorkState(request.patientId, now, tx)).open) {
      throw new Invalid("The patient record has been closed or merged. Cancel this request and raise a new one.");
    }
    const plan = await planRoute(tx, {
      serviceId: request.serviceId, branchId: request.branchId, visitType: request.visit?.type ?? null,
      priority: request.priority, insured: await insured(tx, request.patientId, now),
    }, now);
    if (plan.missing.length) throw new Invalid(`Still no department for: ${plan.missing.join(", ")}.`);
    const { count } = await tx.serviceRequest.updateMany({
      where: { id, status: "UNROUTED" }, data: { status: "ROUTED", routingRuleId: plan.ruleId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("Someone else has dealt with this request.");
    await createTasks(tx, actor, {
      id, patientId: request.patientId, branchId: request.branchId, visitId: request.visitId, encounterId: request.encounterId,
      sourceDepartmentId: request.sourceDepartmentId, requestedById: request.requestedById, priority: request.priority,
    }, plan, now);
    await recordAudit({
      ...by(actor), action: "service_request.rerouted", outcome: "SUCCESS", entityType: "service_request", entityId: id,
      patientId: request.patientId, branchId: request.branchId,
    }, tx);
  });
}

export async function cancelUnrouted(actor: Actor, id: string) {
  const request = await unrouted(actor, id);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.serviceRequest.updateMany({
      where: { id, status: "UNROUTED" }, data: { status: "CANCELLED", version: { increment: 1 } },
    });
    if (!count) throw new Invalid("Someone else has dealt with this request.");
    await recordAudit({
      ...by(actor), action: "service_request.cancelled", outcome: "SUCCESS", entityType: "service_request", entityId: id,
      patientId: request.patientId, branchId: request.branchId,
    }, tx);
  });
}

import "server-only";
import { randomUUID } from "node:crypto";

import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { ACTION_LETTERS, type Action, type Resource } from "./catalogue";
import { covers, everywhere, grantsFor, patientWhere, type Access, type Grant, type Target } from "./policy";

export interface Actor {
  userId: string;
  sessionId: string | null;
  /** Ties together the audit entries of one request. */
  requestId: string;
  grants: Grant[];
  /** Patients this user has live emergency access to. */
  emergencyPatientIds: string[];
}

export class AccessDenied extends Error {
  constructor() {
    super("You do not have permission to do that.");
  }
}

/** Reads that an emergency access grant widens. Nothing else, and never a write. */
const EMERGENCY_READS: Resource[] = ["patient", "clinical-history", "visit", "encounter", "order", "result"];

export async function loadActor(userId: string, sessionId: string | null = null): Promise<Actor> {
  const db = getDb();
  const now = new Date();
  const assignments = await db.userRole.findMany({
    where: {
      userId,
      user: { status: "ACTIVE" },
      revokedAt: null,
      pendingApproval: false,
      validFrom: { lte: now },
      OR: [{ validTo: null }, { validTo: { gt: now } }],
      role: { isActive: true },
    },
    include: {
      hospital: { select: { isActive: true } },
      branch: { select: { hospitalId: true, isActive: true, hospital: { select: { isActive: true } } } },
      department: {
        select: { branchId: true, isActive: true, branch: { select: { isActive: true, hospital: { select: { isActive: true } } } } },
      },
      role: { include: { rolePermissions: { include: { permission: true } } } },
    },
  });
  const grants: Grant[] = assignments
    // Nothing is granted at a closed or inconsistent place.
    .filter((a) =>
      a.hospital?.isActive !== false &&
      a.branch?.isActive !== false && a.branch?.hospital.isActive !== false &&
      a.department?.isActive !== false &&
      a.department?.branch.isActive !== false && a.department?.branch.hospital.isActive !== false &&
      !(a.branchId && a.department && a.department.branchId !== a.branchId) &&
      !(a.hospitalId && a.branch && a.branch.hospitalId !== a.hospitalId))
    .flatMap((a) => a.role.rolePermissions.map((rp) => ({
      role: a.role.code,
      resource: rp.permission.resource as Resource,
      action: rp.permission.action as Action,
      scope: rp.scope,
      hospitalId: a.hospitalId,
      branchId: a.branchId ?? a.department?.branchId ?? null,
      departmentId: a.departmentId,
    })));

  if (grants.some((g) => g.role === "SUPER_ADMIN" && g.scope === "INSTALLATION")) grants.push(...await everyDepartment());

  // A grant dies with the right to invoke it, for example when the role is revoked.
  const branches = grantsFor(grants, "emergency-access", "create").flatMap((g) => g.branchId ?? []);
  const emergency = branches.length
    ? await db.emergencyAccess.findMany({
        where: { userId, branchId: { in: branches }, endedAt: null, expiresAt: { gt: now } },
        select: { patientId: true },
      })
    : [];

  return { userId, sessionId, requestId: randomUUID(), grants, emergencyPatientIds: emergency.map((e) => e.patientId) };
}

/**
 * A Super Admin reaches every record already. Work that happens in a department (a queue, a ward, a
 * laboratory) also asks which one the person belongs to: a Super Admin belongs to all that are open.
 * These come after the installation-wide grants, which filters look at first.
 */
async function everyDepartment(): Promise<Grant[]> {
  const departments = await getDb().department.findMany({
    where: { isActive: true, branch: { isActive: true, hospital: { isActive: true } } }, select: { id: true, branchId: true }, orderBy: [{ branch: { hospital: { name: "asc" } } }, { branch: { code: "asc" } }, { code: "asc" }],
  });
  return departments.flatMap((d) => [...PATIENT_BOUND, "patient-merge" as const, "stock" as const].flatMap((resource) => Object.values(ACTION_LETTERS).map((action): Grant => (
    { role: "SUPER_ADMIN", resource, action, scope: "ASSIGNED", hospitalId: null, branchId: d.branchId, departmentId: d.id }))));
}

/** A yes/no answer for showing or hiding things. It records nothing and protects nothing. */
export function permits(actor: Actor, resource: Resource, action: Action, target?: Target): boolean {
  const grants = grantsFor(actor.grants, resource, action);
  return target ? grants.some((g) => covers(g, target)) : grants.length > 0;
}

export function auditDenied(actor: Actor, resource: Resource, action: Action, patientId?: string) {
  return recordAudit({
    action: "access.denied", outcome: "DENIED", entityType: resource, patientId,
    actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId,
    metadata: { permission: `${resource}:${action}` },
  });
}

/**
 * The guard. Every service function calls it (or `requirePermission`) before touching data, then
 * filters its query with the returned access. Refusals are audited.
 */
export async function authorize(actor: Actor, resource: Resource, action: Action): Promise<Access> {
  const grants = grantsFor(actor.grants, resource, action);
  if (!grants.length) {
    await auditDenied(actor, resource, action);
    throw new AccessDenied();
  }
  const emergency = action === "read" && EMERGENCY_READS.includes(resource) ? actor.emergencyPatientIds : [];
  return { userId: actor.userId, grants, emergencyPatientIds: emergency };
}

/** Records that belong to a patient. Changing one needs a relationship with that patient. */
const PATIENT_BOUND: Resource[] = [
  "patient", "clinical-history", "coverage", "appointment", "visit", "queue", "encounter", "order", "result",
  "dispensing", "work-item", "admission",
];

/**
 * For writes aimed at a place: the branch or department a record belongs to. Clinical and
 * department roles must also name a patient already under their care, so nobody can create a
 * record in order to gain access. Emergency access never counts.
 */
export async function requirePermission(
  actor: Actor, resource: Resource, action: Action, target: Target & { patientId?: string },
) {
  for (const grant of grantsFor(actor.grants, resource, action).filter((g) => covers(g, target))) {
    // A desk role may change only a task it raised, or one of its department's.
    if (resource === "work-item" && grant.scope === "BRANCH" && (action === "update" || action === "approve")) {
      const own = target.requestedById === actor.userId
        || (!!grant.departmentId && target.departmentId === grant.departmentId);
      if (!own) continue;
    }
    const needsCare = action !== "read" && PATIENT_BOUND.includes(resource)
      && (grant.scope === "ASSIGNED" || grant.scope === "DEPARTMENT");
    if (!needsCare) return;
    if (!target.patientId) continue;
    const access = { userId: actor.userId, grants: [grant], emergencyPatientIds: [] };
    const found = await getDb().patient.findFirst({
      where: { AND: [{ id: target.patientId }, patientWhere(access)] }, select: { id: true },
    });
    if (found) return;
  }
  await auditDenied(actor, resource, action, target.patientId);
  throw new AccessDenied();
}

/**
 * For work done at a branch counter, ward or store, whatever scope the role has there: a pharmacist
 * holds billing in one department, a cashier in the whole branch. Returns the place for later use.
 */
export async function requireAtBranch(actor: Actor, resource: Resource, action: Action, branchId: string, patientId?: string) {
  const branch = await getDb().branch.findUnique({ where: { id: branchId }, select: { id: true, code: true, hospitalId: true, timezone: true } });
  const held = grantsFor(actor.grants, resource, action).find((g) => g.branchId === branchId);
  await requirePermission(actor, resource, action, {
    hospitalId: branch?.hospitalId, branchId: branch?.id, departmentId: held?.departmentId ?? undefined, patientId,
  });
  return branch!;
}

/** Branches in which the person holds a permission, for choosing one and for filtering lists. */
export async function branchesWith(actor: Actor, resource: Resource, action: Action) {
  const grants = grantsFor(actor.grants, resource, action);
  const all = everywhere(grants);
  return getDb().branch.findMany({
    where: { isActive: true, ...(all ? {} : { OR: [
      { hospitalId: { in: grants.filter((g) => g.scope === "HOSPITAL").map((g) => g.hospitalId!) } },
      { id: { in: grants.filter((g) => g.scope !== "HOSPITAL" && g.branchId).map((g) => g.branchId!) } },
    ] }) },
    select: { id: true, code: true, name: true, hospitalId: true, timezone: true }, orderBy: { code: "asc" },
  });
}

/** Hospitals a permission reaches, whatever the scope: a Billing Head's is the hospital of their branch. */
export async function hospitalsWith(actor: Actor, resource: Resource, action: Action) {
  const grants = grantsFor(actor.grants, resource, action);
  const all = everywhere(grants);
  const rows = await getDb().hospital.findMany({
    where: { isActive: true, ...(all ? {} : { OR: [
      { id: { in: grants.filter((g) => g.scope === "HOSPITAL").map((g) => g.hospitalId!) } },
      { branches: { some: { id: { in: grants.filter((g) => g.scope !== "HOSPITAL" && g.branchId).map((g) => g.branchId!) } } } },
    ] }) },
    select: { id: true, code: true, name: true, branches: { where: { isActive: true }, select: { id: true, code: true, name: true, timezone: true }, orderBy: { code: "asc" } } },
    orderBy: { code: "asc" },
  });
  return rows.map((h) => ({ ...h, timezone: h.branches[0]?.timezone ?? "Asia/Kolkata" }));
}

/** The guard for a hospital's own lists: refuses, and records it, unless the permission reaches the hospital. */
export async function requireHospital(actor: Actor, resource: Resource, action: Action, hospitalId: string) {
  const hospital = (await hospitalsWith(actor, resource, action)).find((h) => h.id === hospitalId);
  if (!hospital) {
    await auditDenied(actor, resource, action);
    throw new AccessDenied();
  }
  return hospital;
}

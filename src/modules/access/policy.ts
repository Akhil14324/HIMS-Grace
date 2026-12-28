/**
 * Turns grants into decisions and query filters. Pure. It fails closed: a grant missing the
 * hospital, branch or department its scope needs gives nothing.
 */
import type { Prisma } from "@/generated/prisma/client";

import type { Action, Resource, Scope } from "./catalogue";

// Care limits, all awaiting confirmation by hospital management.
/** How long after an encounter or task closes a patient still counts as "under care". */
export const CARE_WINDOW_DAYS = 30;
/** A planned encounter that never started stops counting after this. Active ones do not expire. */
export const PLANNED_CARE_DAYS = 7;
/** An open task nobody has touched for this long stops counting. */
export const IDLE_TASK_DAYS = 90;
export const EMERGENCY_ACCESS_HOURS = 4; // D17, proposed.

export interface Grant {
  role: string;
  resource: Resource;
  action: Action;
  scope: Scope;
  hospitalId: string | null;
  branchId: string | null;
  departmentId: string | null;
}

export interface Target {
  hospitalId?: string;
  branchId?: string;
  departmentId?: string;
  /** Who raised the record, where that matters (tasks). */
  requestedById?: string;
}

/** What one permission check allows: the grants, plus patients opened by emergency access. */
export interface Access {
  userId: string;
  grants: Grant[];
  emergencyPatientIds: string[];
}

export function isUsable(grant: Grant): boolean {
  switch (grant.scope) {
    case "INSTALLATION": return true;
    case "HOSPITAL": return !!grant.hospitalId;
    case "BRANCH":
    case "ASSIGNED": return !!grant.branchId;
    case "DEPARTMENT": return !!grant.branchId && !!grant.departmentId;
    case "SELF": return false;
  }
}

export const grantsFor = (grants: Grant[], resource: Resource, action: Action) =>
  grants.filter((g) => g.resource === resource && g.action === action && isUsable(g));

/** Whether one of these grants reaches every place. */
export const everywhere = (grants: Grant[]) => grants.some((g) => g.scope === "INSTALLATION");

/** Whether a grant reaches a place. For ASSIGNED, the care relationship is checked by the query. */
export function covers(grant: Grant, target: Target): boolean {
  if (!isUsable(grant)) return false;
  switch (grant.scope) {
    case "INSTALLATION": return true;
    case "HOSPITAL": return target.hospitalId === grant.hospitalId;
    case "BRANCH":
    case "ASSIGNED": return target.branchId === grant.branchId;
    case "DEPARTMENT": return target.departmentId === grant.departmentId;
    case "SELF": return false;
  }
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** A task that is being worked on, or finished recently enough to still matter. */
const liveTask = (now: Date): Prisma.WorkItemWhereInput => ({
  OR: [
    { status: { in: ["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD"] }, updatedAt: { gte: daysBefore(now, IDLE_TASK_DAYS) } },
    { status: "COMPLETED", completedAt: { gte: daysBefore(now, CARE_WINDOW_DAYS) } },
  ],
});

/** Patients with a live or recently closed encounter or task involving this user or department. */
function underCare(grant: Grant, userId: string, now: Date): Prisma.PatientWhereInput {
  // Merged records are one person: care of any of them is care of all.
  const own = ownCare(grant, userId, now);
  const group: Prisma.PatientWhereInput = { OR: [own, { patientsAsMergedInto: { some: own } }] };
  return { OR: [group, { mergedInto: group }] };
}

function ownCare(grant: Grant, userId: string, now: Date): Prisma.PatientWhereInput {
  const branchId = grant.branchId!;
  const department = grant.departmentId;
  return {
    OR: [
      { visits: { some: { encounters: { some: { AND: [
        { branchId },
        { OR: [{ providerId: userId }, ...(department ? [{ departmentId: department }] : [])] },
        { OR: [
          { status: "IN_PROGRESS" },
          { status: "PLANNED", startedAt: { gte: daysBefore(now, PLANNED_CARE_DAYS) } },
          { status: "COMPLETED", endedAt: { gte: daysBefore(now, CARE_WINDOW_DAYS) } },
        ] },
      ] } } } } },
      { workItems: { some: { AND: [
        { branchId },
        { OR: [{ assignedUserId: userId }, ...(department ? [{ destinationDepartmentId: department }] : [])] },
        liveTask(now),
      ] } } },
      // Surgeons, assistants and anaesthetists come from other departments than the patient's.
      { surgeryBookings: { some: { branchId, status: { not: "CANCELLED" }, scheduledEnd: { gte: daysBefore(now, CARE_WINDOW_DAYS) }, surgeryTeamMembers: { some: { userId } } } } },
      // A prescription or a ward's request is what brings a patient to the pharmacy.
      ...(grant.role === "PHARMACIST" ? [
        { prescriptions: { some: { branchId, status: "ISSUED" as const, issuedAt: { gte: daysBefore(now, CARE_WINDOW_DAYS) } } } },
        { medicineRequests: { some: { store: { branchId }, createdAt: { gte: daysBefore(now, CARE_WINDOW_DAYS) } } } },
      ] : []),
    ],
  };
}

/** A confidential visit is seen by its own departments and doctors only; others need emergency access. */
const openVisit = (grant: Grant, userId: string): Prisma.VisitWhereInput => ({
  OR: [
    { isConfidential: false },
    { providerId: userId },
    { encounters: { some: { OR: [{ providerId: userId }, ...(grant.departmentId ? [{ departmentId: grant.departmentId }] : [])] } } },
  ],
});

/** Combines the grants. `null` from `each` means unrestricted. No grants matches no rows. */
function anyOf<T extends object>(access: Access, each: (g: Grant) => T | null, emergency: T): T | object {
  const filters: T[] = [];
  for (const grant of access.grants.filter(isUsable)) {
    const filter = each(grant);
    if (filter === null) return {};
    filters.push(filter);
  }
  if (access.emergencyPatientIds.length) filters.push(emergency);
  // Prisma drops an empty OR inside an AND, which would then match every row.
  return filters.length ? { OR: filters } : { id: { in: [] } };
}

/** Demographics are shared across branches (D1); clinical and department roles see only their own. */
export const patientWhere = (access: Access, now = new Date()): Prisma.PatientWhereInput =>
  anyOf<Prisma.PatientWhereInput>(
    access,
    (g) => (g.scope === "ASSIGNED" || g.scope === "DEPARTMENT" ? underCare(g, access.userId, now) : null),
    { id: { in: access.emergencyPatientIds } },
  );

export const visitWhere = (access: Access, now = new Date()): Prisma.VisitWhereInput =>
  anyOf<Prisma.VisitWhereInput>(access, (g) => {
    switch (g.scope) {
      case "INSTALLATION": return null;
      case "HOSPITAL": return { branch: { hospitalId: g.hospitalId! } };
      case "BRANCH": return { branchId: g.branchId! };
      // D15: history from another branch only for a patient currently under care.
      case "ASSIGNED": return { AND: [{ patient: underCare(g, access.userId, now) }, openVisit(g, access.userId)] };
      default: return { branchId: g.branchId!, patient: underCare(g, access.userId, now) };
    }
  }, { patientId: { in: access.emergencyPatientIds } });

export const encounterWhere = (access: Access, now = new Date()): Prisma.EncounterWhereInput =>
  anyOf<Prisma.EncounterWhereInput>(access, (g) => {
    switch (g.scope) {
      case "INSTALLATION": return null;
      case "HOSPITAL": return { department: { branch: { hospitalId: g.hospitalId! } } };
      case "BRANCH": return { branchId: g.branchId! };
      case "ASSIGNED": return { visit: { AND: [{ patient: underCare(g, access.userId, now) }, openVisit(g, access.userId)] } };
      // A department sees its own encounters, and the one that raised a request sent to it.
      default: return {
        branchId: g.branchId!,
        visit: { patient: underCare(g, access.userId, now) },
        OR: [
          { departmentId: g.departmentId! },
          { workItems: { some: { AND: [{ destinationDepartmentId: g.departmentId! }, liveTask(now)] } } },
        ],
      };
    }
  }, { patientId: { in: access.emergencyPatientIds } });

/** Emergency access never opens work lists. */
export const workItemWhere = (access: Access, now = new Date()): Prisma.WorkItemWhereInput =>
  anyOf<Prisma.WorkItemWhereInput>({ ...access, emergencyPatientIds: [] }, (g) => {
    switch (g.scope) {
      case "INSTALLATION": return null;
      case "HOSPITAL": return { destinationDepartment: { branch: { hospitalId: g.hospitalId! } } };
      // Desk roles (reception, billing, insurance): their own requests and their department's.
      case "BRANCH": return {
        branchId: g.branchId!,
        OR: [
          { requestedById: access.userId },
          ...(g.departmentId ? [{ destinationDepartmentId: g.departmentId }, { sourceDepartmentId: g.departmentId }] : []),
        ],
      };
      case "ASSIGNED": return { branchId: g.branchId!, patient: underCare(g, access.userId, now) };
      default: return { OR: [{ destinationDepartmentId: g.departmentId! }, { sourceDepartmentId: g.departmentId! }] };
    }
  }, {});

/**
 * For records that sit in a department and may name a doctor: appointments, queue places and
 * encounters. Clinical and department roles see their own department's and their own.
 */
export function placeWhere(access: Access) {
  type Place = {
    branchId?: string;
    departmentId?: string;
    providerId?: string;
    department?: { branch: { hospitalId: string } };
    OR?: Place[];
    AND?: Place[];
  };
  return anyOf<Place>({ ...access, emergencyPatientIds: [] }, (g) => {
    switch (g.scope) {
      case "INSTALLATION": return null;
      case "HOSPITAL": return { department: { branch: { hospitalId: g.hospitalId! } } };
      case "BRANCH": return { branchId: g.branchId! };
      default: return {
        branchId: g.branchId!,
        OR: [{ providerId: access.userId }, ...(g.departmentId ? [{ departmentId: g.departmentId }] : [])],
      };
    }
  }, {}) as Place;
}

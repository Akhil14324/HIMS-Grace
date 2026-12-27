/** Hospitals, branches, locations, departments and teams. Rows are switched off, never deleted. */
import "server-only";

import type { LocationType } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { branchesIn, reachOf } from "@/modules/access/reach";
import { authorize, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { hospitalDefaults } from "./defaults";
import { ownBranches } from "./policy";

export const LOCATION_TYPES: LocationType[] = ["BUILDING", "FLOOR", "WARD", "ROOM", "COUNTER", "OTHER"];
export const DEPARTMENT_TYPES = ["CLINICAL", "DIAGNOSTIC", "SUPPORT", "ADMINISTRATIVE"];

/** The hospitals and branches the caller may manage. */
async function managed(actor: Actor) {
  return reachOf((await authorize(actor, "organisation", "create")).grants);
}

/** For the header selector: a signed-in user's own branches. It shows names and grants nothing. */
export async function myBranches(actor: Actor) {
  return getDb().branch.findMany({
    where: ownBranches(actor.grants),
    select: { id: true, name: true, timezone: true, hospital: { select: { id: true, name: true } } },
    orderBy: [{ hospital: { name: "asc" } }, { code: "asc" }],
  });
}

export async function listHospitals(actor: Actor) {
  const reach = await managed(actor);
  return getDb().hospital.findMany({
    where: reach.all ? {} : { id: { in: reach.hospitalIds } },
    include: { branches: { orderBy: { code: "asc" }, include: { locations: { orderBy: { code: "asc" } } } } },
    orderBy: { code: "asc" },
  });
}

export async function listBranches(actor: Actor) {
  return getDb().branch.findMany({
    where: branchesIn(await managed(actor)),
    select: { id: true, name: true, code: true, hospitalId: true, hospital: { select: { name: true } } },
    orderBy: { code: "asc" },
  });
}

/** Loads a branch and checks the caller may write there. */
async function writableBranch(actor: Actor, branchId: string, action: "create" | "update") {
  const branch = await getDb().branch.findUnique({ where: { id: branchId }, select: { id: true, hospitalId: true } });
  if (!branch) throw new Invalid("Choose a branch.");
  await requirePermission(actor, "organisation", action, { hospitalId: branch.hospitalId });
  return branch;
}

export async function createHospital(actor: Actor, input: { code: string; name: string }) {
  await requirePermission(actor, "organisation", "create", {}); // Installation-wide roles only.
  const data = { code: code(input.code), name: text(input.name, "Name"), createdById: actor.userId };
  return auditedChange(actor, { action: "hospital.created", entityType: "hospital" }, async (tx) => {
    const row = await tx.hospital.create({ data });
    await hospitalDefaults(tx, row.id);
    return row;
  });
}

export async function setHospitalActive(actor: Actor, id: string, isActive: boolean) {
  // Closing a hospital removes its administrators' own access, so they cannot do it.
  await requirePermission(actor, "organisation", "update", {});
  return auditedChange(actor, { action: "hospital.updated", entityType: "hospital", fields: ["isActive"] }, (tx) =>
    tx.hospital.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

export async function createBranch(actor: Actor, input: { hospitalId: string; code: string; name: string }) {
  await requirePermission(actor, "organisation", "create", { hospitalId: input.hospitalId });
  const data = { hospitalId: input.hospitalId, code: code(input.code), name: text(input.name, "Name"), createdById: actor.userId };
  return auditedChange(actor, { action: "branch.created", entityType: "branch" }, (tx) => tx.branch.create({ data }));
}

export async function setBranchActive(actor: Actor, id: string, isActive: boolean) {
  await writableBranch(actor, id, "update");
  return auditedChange(actor, { action: "branch.updated", entityType: "branch", branchId: id, fields: ["isActive"] }, (tx) =>
    tx.branch.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

export async function createLocation(actor: Actor, input: { branchId: string; type: string; code: string; name: string }) {
  await writableBranch(actor, input.branchId, "create");
  const type = LOCATION_TYPES.find((t) => t === input.type);
  if (!type) throw new Invalid("Choose a location type.");
  const data = { branchId: input.branchId, type, code: code(input.code), name: text(input.name, "Name"), createdById: actor.userId };
  return auditedChange(actor, { action: "location.created", entityType: "location", branchId: input.branchId }, (tx) => tx.location.create({ data }));
}

export async function setLocationActive(actor: Actor, id: string, isActive: boolean) {
  const row = await getDb().location.findUnique({ where: { id }, select: { branchId: true } });
  if (!row) throw new Invalid("No such location.");
  await writableBranch(actor, row.branchId, "update");
  return auditedChange(actor, { action: "location.updated", entityType: "location", branchId: row.branchId, fields: ["isActive"] }, (tx) =>
    tx.location.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

export async function listDepartments(actor: Actor, branchId: string) {
  return getDb().department.findMany({
    where: { branchId, branch: branchesIn(await managed(actor)) },
    select: { id: true, code: true, name: true, type: true, isActive: true },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
}

export async function getDepartment(actor: Actor, id: string) {
  return getDb().department.findFirst({
    where: { id, branch: branchesIn(await managed(actor)) },
    include: {
      branch: { select: { name: true, hospitalId: true } },
      teams: {
        orderBy: { code: "asc" },
        include: { teamMembers: { where: { validTo: null }, include: { user: { select: { name: true, employeeId: true } } } } },
      },
    },
  });
}

export async function createDepartment(actor: Actor, input: { branchId: string; code: string; name: string; type: string }) {
  await writableBranch(actor, input.branchId, "create");
  if (!DEPARTMENT_TYPES.includes(input.type)) throw new Invalid("Choose a department type.");
  const data = {
    branchId: input.branchId, code: code(input.code), name: text(input.name, "Name"), type: input.type,
    createdById: actor.userId,
  };
  return auditedChange(actor, { action: "department.created", entityType: "department", branchId: input.branchId }, (tx) => tx.department.create({ data }));
}

async function writableDepartment(actor: Actor, id: string, action: "create" | "update") {
  const department = await getDb().department.findUnique({ where: { id }, select: { id: true, branchId: true } });
  if (!department) throw new Invalid("No such department.");
  await writableBranch(actor, department.branchId, action);
  return department;
}

export async function renameDepartment(actor: Actor, id: string, name: string, version: number) {
  const { branchId } = await writableDepartment(actor, id, "update");
  const data = { name: text(name, "Name"), version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "department.updated", entityType: "department", branchId, fields: ["name"] }, async (tx) => {
    // The version stops one person silently overwriting another's change.
    const { count } = await tx.department.updateMany({ where: { id, version }, data });
    if (!count) throw new Invalid("Someone else changed this department. Reload and try again.");
    return { id };
  });
}

export async function setDepartmentActive(actor: Actor, id: string, isActive: boolean) {
  const { branchId } = await writableDepartment(actor, id, "update");
  return auditedChange(actor, { action: "department.updated", entityType: "department", branchId, fields: ["isActive"] }, (tx) =>
    tx.department.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

export async function createTeam(actor: Actor, input: { departmentId: string; code: string; name: string }) {
  const { branchId } = await writableDepartment(actor, input.departmentId, "create");
  const data = { departmentId: input.departmentId, code: code(input.code), name: text(input.name, "Name"), createdById: actor.userId };
  return auditedChange(actor, { action: "team.created", entityType: "team", branchId }, (tx) => tx.team.create({ data }));
}

async function writableTeam(actor: Actor, teamId: string) {
  const team = await getDb().team.findUnique({ where: { id: teamId }, select: { departmentId: true } });
  if (!team) throw new Invalid("No such team.");
  return writableDepartment(actor, team.departmentId, "update");
}

export async function addTeamMember(actor: Actor, teamId: string, employeeId: string) {
  const { branchId } = await writableTeam(actor, teamId);
  const team = await getDb().team.findUniqueOrThrow({
    where: { id: teamId }, select: { isActive: true, department: { select: { branch: { select: { hospitalId: true } } } } },
  });
  if (!team.isActive) throw new Invalid("That team is switched off.");
  const { hospitalId } = team.department.branch;
  // Only someone holding a role in this hospital may join its teams.
  const user = await getDb().user.findFirst({
    where: {
      employeeId: employeeId.trim(), status: "ACTIVE",
      userRoles: { some: { revokedAt: null, OR: [{ hospitalId }, { branch: { hospitalId } }, { department: { branch: { hospitalId } } }] } },
    },
    select: { id: true },
  });
  if (!user) throw new Invalid("No active user with a role in this hospital has that employee ID.");
  if (await getDb().teamMember.findFirst({ where: { teamId, userId: user.id, validTo: null } })) {
    throw new Invalid("That person is already in the team.");
  }
  return auditedChange(actor, { action: "team.member_added", entityType: "team_member", branchId }, (tx) =>
    tx.teamMember.create({ data: { teamId, userId: user.id, createdById: actor.userId } }));
}

export async function endTeamMember(actor: Actor, id: string) {
  const row = await getDb().teamMember.findUnique({ where: { id }, select: { teamId: true } });
  if (!row) throw new Invalid("No such member.");
  const { branchId } = await writableTeam(actor, row.teamId);
  return auditedChange(actor, { action: "team.member_removed", entityType: "team_member", branchId }, (tx) =>
    tx.teamMember.update({ where: { id }, data: { validTo: new Date(), updatedById: actor.userId } }));
}

/* Renaming. Codes are stable keys and are never changed. */

export async function renameHospital(actor: Actor, id: string, name: string) {
  await requirePermission(actor, "organisation", "update", { hospitalId: id });
  return auditedChange(actor, { action: "hospital.updated", entityType: "hospital", fields: ["name"] }, (tx) =>
    tx.hospital.update({ where: { id }, data: { name: text(name, "Name"), updatedById: actor.userId } }));
}

export async function renameBranch(actor: Actor, id: string, name: string) {
  await writableBranch(actor, id, "update");
  return auditedChange(actor, { action: "branch.updated", entityType: "branch", branchId: id, fields: ["name"] }, (tx) =>
    tx.branch.update({ where: { id }, data: { name: text(name, "Name"), updatedById: actor.userId } }));
}

/** Printed at the top of every paper of the branch. */
export async function updateBranchDetails(actor: Actor, id: string, input: { address: string; phone: string; gstin: string }) {
  await writableBranch(actor, id, "update");
  const gstin = input.gstin.trim().toUpperCase();
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new Invalid("A GST number has 15 letters and digits.");
  const data = { address: input.address.trim().slice(0, 300) || null, phone: input.phone.trim().slice(0, 40) || null, gstin: gstin || null, updatedById: actor.userId };
  return auditedChange(actor, { action: "branch.updated", entityType: "branch", branchId: id, fields: ["address", "phone", "gstin"] }, (tx) => tx.branch.update({ where: { id }, data }));
}

export async function renameLocation(actor: Actor, id: string, name: string) {
  const row = await getDb().location.findUnique({ where: { id }, select: { branchId: true } });
  if (!row) throw new Invalid("No such location.");
  await writableBranch(actor, row.branchId, "update");
  return auditedChange(actor, { action: "location.updated", entityType: "location", branchId: row.branchId, fields: ["name"] }, (tx) =>
    tx.location.update({ where: { id }, data: { name: text(name, "Name"), updatedById: actor.userId } }));
}

export async function renameTeam(actor: Actor, id: string, name: string) {
  const { branchId } = await writableTeam(actor, id);
  return auditedChange(actor, { action: "team.updated", entityType: "team", branchId, fields: ["name"] }, (tx) =>
    tx.team.update({ where: { id }, data: { name: text(name, "Name"), updatedById: actor.userId } }));
}

export async function setTeamActive(actor: Actor, id: string, isActive: boolean) {
  const { branchId } = await writableTeam(actor, id);
  return auditedChange(actor, { action: "team.updated", entityType: "team", branchId, fields: ["isActive"] }, (tx) =>
    tx.team.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

/** One branch with its locations, departments and their teams, if the caller may manage it. */
export async function getBranch(actor: Actor, id: string) {
  return getDb().branch.findFirst({
    where: { AND: [{ id }, branchesIn(await managed(actor))] },
    include: {
      hospital: { select: { name: true } },
      locations: { orderBy: { code: "asc" } },
      departments: {
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
        include: { teams: { orderBy: { code: "asc" }, include: { _count: { select: { teamMembers: { where: { validTo: null } } } } } } },
      },
    },
  });
}

/** For booking and queues: the department and its branch, or null when it is closed. Grants nothing. */
export function openDepartment(id: string) {
  return getDb().department.findFirst({
    where: { id, isActive: true, branch: { isActive: true, hospital: { isActive: true } } },
    select: { id: true, name: true, code: true, branchId: true, branch: { select: { name: true, timezone: true, hospitalId: true } } },
  });
}

export function openDepartments(branchIds: string[]) {
  return getDb().department.findMany({
    where: { branchId: { in: branchIds }, isActive: true },
    select: { id: true, name: true, branchId: true },
    orderBy: { name: "asc" },
  });
}

/** The time zone in which a hospital's or branch's days begin. Grants nothing. */
export async function getHospitalTimezone(place: { hospitalId?: string | null; branchId?: string | null }): Promise<string> {
  const where = place.branchId ? { id: place.branchId } : place.hospitalId ? { hospitalId: place.hospitalId, isActive: true } : null;
  const branch = where && await getDb().branch.findFirst({ where, orderBy: { code: "asc" }, select: { timezone: true } });
  return branch?.timezone ?? "Asia/Kolkata";
}

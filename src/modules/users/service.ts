/** Accounts and role assignments. Every change is audited; nobody changes their own. */
import "server-only";
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";

import type { Prisma } from "@/generated/prisma/client";
import { APPROVAL_ROLES, ROLES } from "@/modules/access/catalogue";
import { Invalid, text } from "@/modules/access/errors";
import { reachOf, type Reach } from "@/modules/access/reach";
import { AccessDenied, auditDenied, authorize, type Actor } from "@/modules/access/service";
import { auditActor, auditedChange } from "@/modules/audit/service";
import { newPasswordProblem } from "@/modules/identity/policy";
import { keepImage, readImage } from "@/modules/images/service";
import { getDb } from "@/server/db/client";

import { canGrant, canManage, type HeldRole } from "./policy";

const assignment = {
  role: { select: { code: true, name: true } },
  hospital: { select: { id: true, name: true } },
  branch: { select: { name: true, hospitalId: true, hospital: { select: { name: true } } } },
  department: { select: { name: true, branch: { select: { hospitalId: true, name: true } } } },
} satisfies Prisma.UserRoleInclude;
type Assignment = Prisma.UserRoleGetPayload<{ include: typeof assignment }>;

const current = () => ({ revokedAt: null, OR: [{ validTo: null }, { validTo: { gt: new Date() } }] });

const held = (a: Assignment): HeldRole => ({
  roleCode: a.role.code,
  hospitalId: a.hospital?.id ?? a.branch?.hospitalId ?? a.department?.branch.hospitalId ?? null,
});

const atHospitals = (ids: string[]): Prisma.UserRoleWhereInput => ({
  OR: [{ hospitalId: { in: ids } }, { branch: { hospitalId: { in: ids } } }, { department: { branch: { hospitalId: { in: ids } } } }],
});

/** Where an account belongs, for deciding who may change it. See `canManage`. */
async function belongsTo(userId: string, currentRoles: Assignment[]): Promise<HeldRole[]> {
  if (currentRoles.length) return currentRoles.map(held);
  const past = await getDb().userRole.findMany({ where: { userId }, include: assignment });
  if (past.length) return past.map(held);
  const creator = await auditActor("user.created", "user", userId);
  if (!creator) return [];
  const administers = await getDb().userRole.findMany({
    where: { AND: [current(), { userId: creator, pendingApproval: false, role: { code: "HOSPITAL_ADMIN" } }] }, include: assignment,
  });
  // Only the place matters: the new account does not hold the creator's role.
  return administers.map((a) => ({ roleCode: "", hospitalId: held(a).hospitalId }));
}

/** Which accounts the caller may see. */
async function visible(actor: Actor): Promise<{ where: Prisma.UserWhereInput; reach: Reach }> {
  const { grants } = await authorize(actor, "user", "read");
  const reach = reachOf(grants);
  if (reach.all) return { where: {}, reach };
  const departments = grants.filter((g) => g.scope === "DEPARTMENT").map((g) => g.departmentId!);
  const where: Prisma.UserWhereInput[] = departments.length
    ? [{ userRoles: { some: { ...current(), departmentId: { in: departments } } } }]
    : [];
  if (reach.hospitalIds.length) {
    where.push(
      { userRoles: { some: { AND: [current(), atHospitals(reach.hospitalIds)] } } },
      { userRoles: { none: current() } }, // New accounts, not yet given a role.
    );
  }
  // Prisma drops an empty OR inside an AND, which would then match everyone.
  return { where: where.length ? { OR: where } : { id: { in: [] } }, reach };
}

const summary = {
  id: true, employeeId: true, name: true, status: true, twoFactorEnabled: true, mustChangePassword: true, lastLoginAt: true,
  _count: { select: { passkeys: true } },
} satisfies Prisma.UserSelect;

/** What only the page of one person shows. */
const contact = {
  email: true, emailIsPlaceholder: true, phone: true,
  doctorProfile: { select: { registrationNumber: true, qualification: true, speciality: true, version: true } },
} satisfies Prisma.UserSelect;

export async function listUsers(actor: Actor, query = "", status = "") {
  const { where } = await visible(actor);
  const q = query.trim();
  return getDb().user.findMany({
    where: { AND: [where, status === "active" ? { status: "ACTIVE" } : status === "off" ? { status: { not: "ACTIVE" } } : {}, q ? { OR: [{ employeeId: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }] } : {}] },
    select: summary,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function getUser(actor: Actor, id: string) {
  const { where } = await visible(actor);
  const user = await getDb().user.findFirst({
    where: { AND: [{ id }, where] },
    select: { ...summary, ...contact, userRoles: { where: current(), include: assignment, orderBy: { createdAt: "asc" } } },
  });
  if (!user) return null;
  const manage = actor.grants.some((g) => g.resource === "user" && g.action === "update");
  const reach = reachOf(actor.grants.filter((g) => g.resource === "user" && g.action === "update"));
  return { ...user, manageable: manage && canManage(actor.userId, reach, { id, roles: await belongsTo(id, user.userRoles) }) };
}

/** Accounts holding a role at this branch or one of its departments, among those the caller may see. */
export async function listBranchUsers(actor: Actor, branchId: string) {
  const { where } = await visible(actor);
  const here: Prisma.UserRoleWhereInput = { AND: [current(), { OR: [{ branchId }, { department: { branchId } }] }] };
  const rows = await getDb().user.findMany({
    where: { AND: [where, { userRoles: { some: here } }] },
    select: { ...summary, userRoles: { where: here, include: assignment } },
    orderBy: { name: "asc" },
    take: 200,
  });
  return rows.map(({ userRoles, ...user }) => ({
    ...user,
    roles: userRoles.map((r) => [r.role.name, r.department?.name].filter(Boolean).join(", ") + (r.pendingApproval ? " (waiting for approval)" : "")),
  }));
}

/** A one-time password: shown to the administrator once, and replaced at first sign-in. */
const oneTimePassword = () => randomBytes(12).toString("base64url");

/** The employee ID a person signs in with, and their email, checked to be nobody else's. */
async function login(input: { employeeId: string; email: string }, userId?: string) {
  const employeeId = input.employeeId.trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(employeeId)) throw new Invalid("Employee ID: 3 to 40 letters, digits, . _ or -.");
  const email = input.email.trim().toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new Invalid("That email address does not look right.");
  const username = employeeId.toLowerCase();
  if (await getDb().user.findFirst({ where: { OR: [{ username }, ...(email ? [{ email }] : [])], ...(userId ? { id: { not: userId } } : {}) } })) {
    throw new Invalid("That employee ID or email is already in use.");
  }
  return { employeeId, username, email };
}

export async function createUser(actor: Actor, input: { employeeId: string; name: string; email: string }) {
  await authorize(actor, "user", "create");
  const { employeeId, username, email } = await login(input);
  const name = text(input.name, "Name");
  const password = oneTimePassword();
  const hash = await hashPassword(password);
  const user = await auditedChange(actor, { action: "user.created", entityType: "user" }, async (tx) => {
    const row = await tx.user.create({
      data: {
        employeeId, username, displayUsername: employeeId, name,
        email: email || `${username}@staff.invalid`, emailIsPlaceholder: !email, mustChangePassword: true,
      },
    });
    await tx.account.create({ data: { userId: row.id, accountId: row.id, providerId: "credential", password: hash } });
    return row;
  });
  return { id: user.id, password };
}

/** Loads an account the caller is allowed to change, or refuses and records it. */
async function manageable(actor: Actor, userId: string) {
  const { grants } = await authorize(actor, "user", "update");
  const user = await getDb().user.findUnique({
    where: { id: userId }, select: { id: true, userRoles: { where: current(), include: assignment } },
  });
  if (!user) throw new Invalid("No such user.");
  const reach = reachOf(grants);
  if (!canManage(actor.userId, reach, { id: user.id, roles: await belongsTo(user.id, user.userRoles) })) {
    await auditDenied(actor, "user", "update");
    throw new AccessDenied();
  }
  return { user, reach };
}

export async function updateUser(actor: Actor, userId: string, input: { name: string }) {
  await manageable(actor, userId);
  const name = text(input.name, "Name");
  await auditedChange(actor, { action: "user.updated", entityType: "user", fields: ["name"] }, (tx) =>
    tx.user.update({ where: { id: userId }, data: { name } }));
}

/** Employee ID, email and phone. The person signs in with the new employee ID from then on. */
export async function updateContact(actor: Actor, userId: string, input: { employeeId: string; email: string; phone: string }) {
  await manageable(actor, userId);
  const { employeeId, username, email } = await login(input, userId);
  const phone = input.phone.trim();
  if (phone && !/^\+?[\d\s()-]{6,20}$/.test(phone)) throw new Invalid("That phone number does not look right.");
  await auditedChange(actor, { action: "user.updated", entityType: "user", fields: ["employeeId", "email", "phone"] }, (tx) => tx.user.update({ where: { id: userId }, data: {
    employeeId, username, displayUsername: employeeId, phone: phone || null,
    email: email || `${username}@staff.invalid`, emailIsPlaceholder: !email,
  } }));
}

/** Printed on prescriptions and reports. */
export async function updateDoctorProfile(actor: Actor, userId: string, input: { registrationNumber: string; qualification: string; speciality: string; version: number }) {
  await manageable(actor, userId);
  const short = (value: string) => value.trim().slice(0, 120) || null;
  const data = { registrationNumber: short(input.registrationNumber), qualification: short(input.qualification), speciality: short(input.speciality), updatedById: actor.userId };
  await auditedChange(actor, { action: "doctor_profile.updated", entityType: "user", fields: ["registrationNumber", "qualification", "speciality"] }, async (tx) => {
    // Version 0 is a doctor with no profile yet; two people making one meet the unique user.
    if (!input.version) await tx.doctorProfile.create({ data: { ...data, userId, createdById: actor.userId } });
    else if (!(await tx.doctorProfile.updateMany({ where: { userId, version: input.version }, data: { ...data, version: { increment: 1 } } })).count) {
      throw new Invalid("Someone else changed this. Reload and try again.");
    }
    return { id: userId };
  });
}

export async function setSignature(actor: Actor, userId: string, file: unknown) {
  await manageable(actor, userId);
  const image = await readImage(file, "SIGNATURE");
  await getDb().$transaction((tx) => keepImage(tx, actor, "SIGNATURE", { userId }, image));
}

/** A random one-time password, or the temporary one the administrator typed. Either is changed at the next sign-in. */
export async function resetPassword(actor: Actor, userId: string, typed?: string) {
  await manageable(actor, userId);
  const problem = typed === undefined ? null : newPasswordProblem("", typed, typed);
  if (problem) throw new Invalid(problem);
  const password = typed ?? oneTimePassword();
  const hash = await hashPassword(password);
  await auditedChange(actor, { action: "user.password_reset", entityType: "user" }, async (tx) => {
    await tx.account.updateMany({ where: { userId, providerId: "credential" }, data: { password: hash } });
    await tx.session.deleteMany({ where: { userId } });
    return tx.user.update({ where: { id: userId }, data: { mustChangePassword: true } });
  });
  return password;
}

/** For a lost device. Removes passkeys and authenticator; the account sets one up again at its next sign-in. */
export async function resetSecondStep(actor: Actor, userId: string) {
  await manageable(actor, userId);
  await auditedChange(actor, { action: "user.second_step_reset", entityType: "user" }, async (tx) => {
    await tx.passkey.deleteMany({ where: { userId } });
    await tx.twoFactor.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    return tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: false } });
  });
}

export async function setUserActive(actor: Actor, userId: string, active: boolean) {
  await manageable(actor, userId);
  await auditedChange(actor, { action: active ? "user.reactivated" : "user.deactivated", entityType: "user" }, async (tx) => {
    if (!active) await tx.session.deleteMany({ where: { userId } });
    return tx.user.update({ where: { id: userId }, data: { status: active ? "ACTIVE" : "DEACTIVATED" } });
  });
}

/** Where the role applies, from the branch or department chosen, according to its scope. */
async function placeFor(roleCode: string, input: { hospitalId: string; branchId: string; departmentId: string }) {
  const role = ROLES.find((r) => r.code === roleCode && r.isActive !== false);
  if (!role) throw new Invalid("Choose a role.");
  const db = getDb();
  const none = { hospitalId: null, branchId: null, departmentId: null };
  if (role.scope === "INSTALLATION") return { place: none, hospitalId: null };
  if (role.scope === "HOSPITAL") {
    const hospital = await (input.hospitalId ? db.hospital.findUnique({ where: { id: input.hospitalId } }) : null);
    if (!hospital) throw new Invalid("Choose a hospital for this role.");
    return { place: { ...none, hospitalId: hospital.id }, hospitalId: hospital.id };
  }
  const department = input.departmentId
    ? await db.department.findUnique({ where: { id: input.departmentId }, include: { branch: true } })
    : null;
  if (role.scope === "DEPARTMENT" && !department) throw new Invalid("Choose a department for this role.");
  const branchId = department?.branchId ?? input.branchId;
  const branch = branchId ? await db.branch.findUnique({ where: { id: branchId } }) : null;
  if (!branch) throw new Invalid("Choose a branch for this role.");
  if (input.branchId && department && input.branchId !== department.branchId) {
    throw new Invalid("That department is not in the chosen branch.");
  }
  return { place: { hospitalId: null, branchId: branch.id, departmentId: department?.id ?? null }, hospitalId: branch.hospitalId };
}

export async function assignRole(actor: Actor, userId: string, input: { roleCode: string; hospitalId: string; branchId: string; departmentId: string }) {
  const { reach } = await manageable(actor, userId);
  const { place, hospitalId } = await placeFor(input.roleCode, input);
  if (!canGrant(reach, input.roleCode, hospitalId)) {
    await auditDenied(actor, "user", "update");
    throw new AccessDenied();
  }
  const role = await getDb().role.findUniqueOrThrow({ where: { code: input.roleCode }, select: { id: true } });
  if (await getDb().userRole.findFirst({ where: { AND: [current(), { userId, roleId: role.id, ...place }] } })) {
    throw new Invalid("They already have that role there, or it is waiting for approval.");
  }
  const pendingApproval = APPROVAL_ROLES.includes(input.roleCode);
  await auditedChange(actor, { action: pendingApproval ? "role.requested" : "role.assigned", entityType: "user_role", branchId: place.branchId ?? undefined }, (tx) =>
    tx.userRole.create({ data: { userId, roleId: role.id, ...place, pendingApproval, createdById: actor.userId } }));
  return { pendingApproval };
}

export async function revokeRole(actor: Actor, userRoleId: string) {
  const row = await getDb().userRole.findFirst({ where: { id: userRoleId, revokedAt: null }, select: { userId: true } });
  if (!row) throw new Invalid("That role is no longer assigned.");
  await manageable(actor, row.userId);
  await auditedChange(actor, { action: "role.revoked", entityType: "user_role" }, (tx) =>
    tx.userRole.update({ where: { id: userRoleId }, data: { revokedAt: new Date(), updatedById: actor.userId } }));
}

/** Requests the caller could approve: in their reach, not raised by them, not for themselves. */
export async function listPendingRoles(actor: Actor) {
  const reach = reachOf((await authorize(actor, "user", "update")).grants);
  return getDb().userRole.findMany({
    where: {
      AND: [
        current(),
        reach.all ? {} : atHospitals(reach.hospitalIds),
        { pendingApproval: true, userId: { not: actor.userId }, createdById: { not: actor.userId } },
      ],
    },
    include: { ...assignment, user: { select: { id: true, name: true, employeeId: true } } },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
}

export async function approveRole(actor: Actor, userRoleId: string) {
  const request = (await listPendingRoles(actor)).find((r) => r.id === userRoleId);
  if (!request) {
    await auditDenied(actor, "user", "update");
    throw new Invalid("A different administrator has to approve this request.");
  }
  await auditedChange(actor, { action: "role.approved", entityType: "user_role", branchId: request.branchId ?? undefined }, async (tx) => {
    const { count } = await tx.userRole.updateMany({
      where: { id: userRoleId, pendingApproval: true, revokedAt: null },
      data: { pendingApproval: false, approvedById: actor.userId, approvedAt: new Date() },
    });
    if (!count) throw new Invalid("That request has already been dealt with.");
    return { id: userRoleId };
  });
}

/** An account that may be booked: active, with an approved Doctor role in the department. */
const practising = (departmentIds: string[]): Prisma.UserRoleWhereInput => ({
  departmentId: { in: departmentIds }, pendingApproval: false, role: { code: "DOCTOR", isActive: true },
  validFrom: { lte: new Date() }, ...current(),
});

/** Doctors by department, for booking and queues. Names only; it grants nothing. */
export async function doctorsIn(departmentIds: string[]) {
  const rows = await getDb().userRole.findMany({
    where: { ...practising(departmentIds), user: { status: "ACTIVE" } },
    select: { departmentId: true, user: { select: { id: true, name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((r) => ({ id: r.user.id, name: r.user.name, departmentId: r.departmentId! }));
}

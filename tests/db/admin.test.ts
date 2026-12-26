/**
 * Step 2e against a real database, through the application's own login. Organisation records are
 * made under throwaway "T-" hospitals, because nothing here is ever deleted.
 */
import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { ROLES } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor, permits } from "@/modules/access/service";
import * as catalogue from "@/modules/catalogue/service";
import { invokeEmergencyAccess, listForReview, reviewEmergencyAccess } from "@/modules/emergency-access/service";
import { requiredStep } from "@/modules/identity/policy";
import * as org from "@/modules/organization/service";
import * as users from "@/modules/users/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";
import { resetSecondStep } from "../../scripts/lib/second-step";
import { approveFromServer, waitingAdminRoles } from "../../scripts/lib/approve-admin";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();
const short = () => randomUUID().slice(0, 6).toUpperCase();
const password = randomBytes(18).toString("base64url");

async function user(code?: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}) {
  const role = ROLES.find((r) => r.code === code);
  return createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: "Test Person", password,
    role: role && { code: role.code, name: role.name, ...place },
  });
}
const actor = async (...args: Parameters<typeof user>) => loadActor(await user(...args));

/** A hospital of its own, with one branch and one department. */
async function hospital(superAdmin: Awaited<ReturnType<typeof actor>>) {
  const h = await org.createHospital(superAdmin, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const b = await org.createBranch(superAdmin, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" });
  const d = await org.createDepartment(superAdmin, { branchId: b.id, code: "GEN", name: "General", type: "CLINICAL" });
  return { hospitalId: h.id, branchId: b.id, departmentId: d.id };
}

type Actor = Awaited<ReturnType<typeof actor>>;
let root: Actor, admin: Actor, second: Actor;
let mine: Awaited<ReturnType<typeof hospital>>, theirs: typeof mine;
const none = { hospitalId: "", branchId: "", departmentId: "" };
const newAccount = () => users.createUser(admin, { employeeId: `T-${short()}-${short()}`, name: "New Starter", email: "" });
const doctorRole = () => ({ ...none, roleCode: "DOCTOR", branchId: mine.branchId, departmentId: mine.departmentId });
const roleOf = (userId: string) => db().userRole.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });

beforeAll(async () => {
  root = await actor("SUPER_ADMIN");
  mine = await hospital(root);
  theirs = await hospital(root);
  admin = await actor("HOSPITAL_ADMIN", { hospitalId: mine.hospitalId });
  second = await actor("HOSPITAL_ADMIN", { hospitalId: mine.hospitalId });
}, 60_000);

describe("onboarding", () => {
  it("creates an account with a one-time password that is stored hashed and never audited", async () => {
    const employeeId = `T-${short()}-${short()}`;
    const { id, password: once } = await users.createUser(admin, { employeeId, name: "New Starter", email: "" });
    const row = await db().user.findUniqueOrThrow({ where: { id }, include: { accounts: true } });
    expect(row.mustChangePassword).toBe(true);
    expect(row.accounts[0].password).not.toContain(once);
    const entries = await db().auditLog.findMany({ where: { entityId: id } });
    expect(entries.map((e) => e.action)).toContain("user.created");
    expect(JSON.stringify(entries.map((e) => e.metadata))).not.toContain(once);
    await expect(users.createUser(admin, { employeeId, name: "Again", email: "" })).rejects.toThrow(Invalid);
  });

  it("gives a clinical role nothing until a second administrator approves it", async () => {
    const { id } = await newAccount();
    expect(await users.assignRole(admin, id, doctorRole())).toEqual({ pendingApproval: true });
    await expect(users.assignRole(admin, id, doctorRole())).rejects.toThrow(Invalid);
    expect(permits(await loadActor(id), "encounter", "read")).toBe(false);

    const { id: requestId } = await roleOf(id);
    await expect(users.approveRole(admin, requestId)).rejects.toThrow(Invalid);
    await users.approveRole(second, requestId);
    expect(permits(await loadActor(id), "encounter", "read")).toBe(true);
    expect((await roleOf(id)).approvedById).toBe(second.userId);
    await expect(users.approveRole(second, requestId)).rejects.toThrow(Invalid);
  });

  it("has the database itself refuse self-approval", async () => {
    const { id } = await newAccount();
    await users.assignRole(admin, id, doctorRole());
    const { id: requestId } = await roleOf(id);
    await expect(db().userRole.update({
      where: { id: requestId }, data: { pendingApproval: false, approvedById: admin.userId, approvedAt: new Date() },
    })).rejects.toThrow(/user_role_second_person/);
  });

  it("makes an administrator role wait for a second administrator too", async () => {
    const asked = { ...none, roleCode: "HOSPITAL_ADMIN", hospitalId: mine.hospitalId };
    const { id } = await newAccount();
    expect(await users.assignRole(root, id, asked)).toEqual({ pendingApproval: true });
    expect(permits(await loadActor(id), "user", "create")).toBe(false);
    const { id: requestId } = await roleOf(id);

    const outside = await actor("HOSPITAL_ADMIN", { hospitalId: theirs.hospitalId });
    for (const who of [root, outside, await loadActor(id)]) {
      await expect(users.approveRole(who, requestId)).rejects.toThrow();
    }
    await users.approveRole(second, requestId);
    expect(permits(await loadActor(id), "user", "create")).toBe(true);
  }, 20_000);

  it("lets only another Super Admin, or the server, approve a Super Admin", async () => {
    const { id } = await newAccount();
    expect(await users.assignRole(root, id, { ...none, roleCode: "SUPER_ADMIN" })).toEqual({ pendingApproval: true });
    const { id: requestId } = await roleOf(id);
    await expect(users.approveRole(root, requestId)).rejects.toThrow(Invalid);
    await expect(users.approveRole(admin, requestId)).rejects.toThrow(Invalid);

    expect((await waitingAdminRoles(db())).map((r) => r.id)).toContain(requestId);
    await approveFromServer(db(), requestId);
    expect(permits(await loadActor(id), "organisation", "create")).toBe(true);
    expect(await db().auditLog.count({ where: { action: "role.approved", entityId: requestId, requestId: "script" } })).toBe(1);
    await expect(approveFromServer(db(), requestId)).rejects.toThrow(/not waiting/);
  });

  it("does not let the server command approve a clinical role", async () => {
    const { id } = await newAccount();
    await users.assignRole(admin, id, doctorRole());
    await expect(approveFromServer(db(), (await roleOf(id)).id)).rejects.toThrow(/not waiting/);
  });

  it("assigns other roles at once", async () => {
    const { id } = await newAccount();
    await users.assignRole(admin, id, { ...none, roleCode: "RECEPTIONIST", branchId: mine.branchId });
    expect(permits(await loadActor(id), "patient", "create")).toBe(true);
  });

  it("requires two-step verification of clinicians and administrators only", () => {
    const step = (code: string) => requiredStep({ mustChangePassword: false, twoFactorEnabled: false, roleCodes: [code] } as never);
    for (const code of ["DOCTOR", "NURSE", "PHARMACIST", "HOSPITAL_ADMIN"]) expect(step(code)).toBe("/set-up-mfa");
    expect(step("RECEPTIONIST")).toBeNull();
  });
});

describe("limits on administrators", () => {
  it("refuses user management to people without it", async () => {
    const reception = await actor("RECEPTIONIST", { branchId: mine.branchId });
    await expect(users.listUsers(reception)).rejects.toThrow(AccessDenied);
    await expect(users.createUser(reception, { employeeId: "T-NOPE", name: "No", email: "" })).rejects.toThrow(AccessDenied);
    await expect(org.listHospitals(reception)).rejects.toThrow(AccessDenied);
  });

  it("stops anyone changing their own roles or account", async () => {
    for (const who of [admin, root]) {
      await expect(users.assignRole(who, who.userId, doctorRole())).rejects.toThrow(AccessDenied);
      await expect(users.setUserActive(who, who.userId, false)).rejects.toThrow(AccessDenied);
    }
  });

  it("stops a hospital administrator giving or touching administrator roles", async () => {
    const { id } = await newAccount();
    for (const roleCode of ["SUPER_ADMIN", "HOSPITAL_ADMIN"]) {
      await expect(users.assignRole(admin, id, { ...none, roleCode, hospitalId: mine.hospitalId })).rejects.toThrow(AccessDenied);
    }
    for (const target of [root.userId, second.userId]) {
      await expect(users.resetPassword(admin, target)).rejects.toThrow(AccessDenied);
    }
  });

  it("leaves an account with no role to the hospital that created it", async () => {
    const outside = await actor("HOSPITAL_ADMIN", { hospitalId: theirs.hospitalId });
    const { id } = await newAccount();
    await expect(users.resetPassword(outside, id)).rejects.toThrow(AccessDenied);
    await expect(users.assignRole(outside, id, { ...none, roleCode: "RECEPTIONIST", branchId: theirs.branchId })).rejects.toThrow(AccessDenied);
    await expect(users.resetPassword(second, id)).resolves.toBeTruthy(); // Same hospital as the creator.

    const fromRoot = await users.createUser(root, { employeeId: `T-${short()}-${short()}`, name: "New Starter", email: "" });
    await expect(users.resetPassword(admin, fromRoot.id)).rejects.toThrow(AccessDenied);

    // Once it has held a role somewhere, that hospital decides, even after the role is removed.
    await users.assignRole(root, fromRoot.id, { ...none, roleCode: "RECEPTIONIST", branchId: mine.branchId });
    await users.revokeRole(admin, (await roleOf(fromRoot.id)).id);
    await expect(users.resetPassword(admin, fromRoot.id)).resolves.toBeTruthy();
    await expect(users.resetPassword(outside, fromRoot.id)).rejects.toThrow(AccessDenied);
  });

  it("keeps a hospital administrator inside their own hospital", async () => {
    const outsider = await user("RECEPTIONIST", { branchId: theirs.branchId });
    expect(await users.getUser(admin, outsider)).toBeNull();
    await expect(users.resetPassword(admin, outsider)).rejects.toThrow(AccessDenied);
    const { id } = await newAccount();
    await expect(users.assignRole(admin, id, { ...none, roleCode: "RECEPTIONIST", branchId: theirs.branchId })).rejects.toThrow(AccessDenied);
    await expect(org.createDepartment(admin, { branchId: theirs.branchId, code: "X", name: "X", type: "CLINICAL" })).rejects.toThrow(AccessDenied);
    await expect(org.createHospital(admin, { code: `T-${short()}`, name: "No" })).rejects.toThrow(AccessDenied);
    await expect(org.setHospitalActive(admin, mine.hospitalId, false)).rejects.toThrow(AccessDenied);
    await expect(catalogue.createService(admin, { code: "X", name: "X", moduleId: randomUUID(), category: "X" })).rejects.toThrow(AccessDenied);
    expect((await org.listHospitals(admin)).map((h) => h.id)).toEqual([mine.hospitalId]);
    expect(await org.getDepartment(admin, theirs.departmentId)).toBeNull();
  });

  it("ends sessions on password reset and deactivation, and removes access", async () => {
    const id = await user("RECEPTIONIST", { branchId: mine.branchId });
    const session = () => db().session.create({ data: { userId: id, token: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    await session();
    await users.resetPassword(admin, id);
    expect(await db().session.count({ where: { userId: id } })).toBe(0);
    expect((await db().user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(true);
    await session();
    await users.setUserActive(admin, id, false);
    expect(await db().session.count({ where: { userId: id } })).toBe(0);
    expect((await loadActor(id)).grants).toHaveLength(0);
  });

  it("resets a lost second step, by an administrator or the recovery script, leaving the password alone", async () => {
    const id = await user("RECEPTIONIST", { branchId: mine.branchId });
    const enrol = async () => {
      await db().twoFactor.create({ data: { userId: id, secret: randomUUID(), backupCodes: randomUUID() } });
      await db().user.update({ where: { id }, data: { twoFactorEnabled: true } });
      await db().passkey.create({ data: { userId: id, credentialId: randomUUID(), publicKey: new Uint8Array([1]) } });
      await db().session.create({ data: { userId: id, token: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    };
    const state = async () => ({
      enabled: (await db().user.findUniqueOrThrow({ where: { id } })).twoFactorEnabled,
      secrets: await db().twoFactor.count({ where: { userId: id } }),
      passkeys: await db().passkey.count({ where: { userId: id } }),
      sessions: await db().session.count({ where: { userId: id } }),
      hash: (await db().account.findFirstOrThrow({ where: { userId: id } })).password,
    });
    const gone = { enabled: false, secrets: 0, passkeys: 0, sessions: 0, hash: (await state()).hash };

    await enrol();
    await users.resetSecondStep(admin, id);
    expect(await state()).toEqual(gone);
    await enrol();
    await resetSecondStep(db(), (await db().user.findUniqueOrThrow({ where: { id } })).employeeId);
    expect(await state()).toEqual(gone);
    expect(await db().auditLog.count({ where: { entityId: id, action: "user.second_step_reset" } })).toBe(2);
    await expect(resetSecondStep(db(), "T-NOBODY")).rejects.toThrow("No such account");
    await expect(users.resetSecondStep(admin, root.userId)).rejects.toThrow(AccessDenied);
  });
});

describe("clinical reviewer", () => {
  it("is approved like a clinical role, reviews emergency access and reads no records", async () => {
    const { id } = await newAccount();
    const role = { ...none, roleCode: "CLINICAL_REVIEWER", hospitalId: mine.hospitalId };
    expect(await users.assignRole(admin, id, role)).toEqual({ pendingApproval: true });
    await users.approveRole(second, (await roleOf(id)).id);
    const reviewer = await loadActor(id);
    for (const resource of ["patient", "clinical-history", "encounter", "result"] as const) {
      expect(permits(reviewer, resource, "read")).toBe(false);
    }
    expect(permits(reviewer, "emergency-access", "create")).toBe(false);

    const clinician = await actor("DOCTOR", { branchId: mine.branchId, departmentId: mine.departmentId });
    expect(await invokeEmergencyAccess(clinician, "HSP-000108", "Unconscious on arrival, need history")).toEqual({ ok: true });
    const [entry] = await listForReview(reviewer);
    expect(entry.patient.uhid).toBe("HSP-000108");
    await reviewEmergencyAccess(reviewer, entry.id, "JUSTIFIED", "");
    expect(await listForReview(reviewer)).toHaveLength(0);
  });
});

describe("editing, switching off and mappings", () => {
  it("renames records within the administrator's own hospital only", async () => {
    await org.renameHospital(admin, mine.hospitalId, "Renamed hospital (fictional)");
    await org.renameBranch(admin, mine.branchId, "Renamed branch");
    const location = await org.createLocation(admin, { branchId: mine.branchId, type: "ROOM", code: `R-${short()}`, name: "Room" });
    await org.renameLocation(admin, location.id, "Renamed room");
    const team = await org.createTeam(admin, { departmentId: mine.departmentId, code: `T${short()}`, name: "Team" });
    await org.renameTeam(admin, team.id, "Renamed team");
    await org.setTeamActive(admin, team.id, false);
    await expect(org.addTeamMember(admin, team.id, "anyone")).rejects.toThrow(Invalid);
    expect((await db().hospital.findUniqueOrThrow({ where: { id: mine.hospitalId } })).name).toContain("Renamed");

    await expect(org.renameHospital(admin, theirs.hospitalId, "No")).rejects.toThrow(AccessDenied);
    await expect(org.renameBranch(admin, theirs.branchId, "No")).rejects.toThrow(AccessDenied);
  });

  it("keeps outsiders out of a team", async () => {
    const team = await org.createTeam(admin, { departmentId: mine.departmentId, code: `T${short()}`, name: "Team" });
    const outsider = await db().user.findUniqueOrThrow({ where: { id: await user("RECEPTIONIST", { branchId: theirs.branchId }) } });
    await expect(org.addTeamMember(admin, team.id, outsider.employeeId)).rejects.toThrow(Invalid);
  });

  it("leaves the shared catalogue to the Super Admin and shows only the administrator's mappings", async () => {
    const service = await db().service.findUniqueOrThrow({ where: { code: "LAB-CBC" } });
    await expect(catalogue.renameService(admin, service.id, "No")).rejects.toThrow(AccessDenied);
    await expect(catalogue.setModuleActive(admin, service.moduleId, false)).rejects.toThrow(AccessDenied);
    const seen = await catalogue.listMappings(admin);
    expect(seen.modules.filter((m) => !m.isCore)).toHaveLength(45);
    expect(seen.services.flatMap((s) => s.serviceDepartments).every((d) => d.department.branch.name !== "Main Campus")).toBe(true);
  });

  it("edits a user's name, filters by status and refuses self-edits", async () => {
    const { id } = await newAccount();
    await users.updateUser(admin, id, { name: "Edited Fictional Person" });
    await users.setUserActive(admin, id, false);
    const off = await users.listUsers(admin, "Edited Fictional", "off");
    expect(off.map((u) => u.id)).toContain(id);
    expect((await users.listUsers(admin, "Edited Fictional", "active")).map((u) => u.id)).not.toContain(id);
    await expect(users.updateUser(admin, admin.userId, { name: "Me" })).rejects.toThrow(AccessDenied);
  });
});

describe("departments", () => {
  it("manages a department, its team, modules and services", async () => {
    const d = await org.createDepartment(admin, { branchId: mine.branchId, code: `D-${short()}`, name: "Physiotherapy", type: "SUPPORT" });
    await expect(org.createDepartment(admin, { branchId: mine.branchId, code: "bad code!", name: "X", type: "SUPPORT" })).rejects.toThrow(Invalid);
    await org.renameDepartment(admin, d.id, "Rehabilitation", 1);
    await expect(org.renameDepartment(admin, d.id, "Stale edit", 1)).rejects.toThrow(Invalid);

    const team = await org.createTeam(admin, { departmentId: d.id, code: "A", name: "Team A" });
    const member = await db().user.findUniqueOrThrow({ where: { id: await user("RECEPTIONIST", { branchId: mine.branchId }) } });
    const added = await org.addTeamMember(admin, team.id, member.employeeId);
    await expect(org.addTeamMember(admin, team.id, member.employeeId)).rejects.toThrow(Invalid);
    await org.endTeamMember(admin, added.id);

    const lab = await db().service.findUniqueOrThrow({ where: { code: "LAB-CBC" } });
    await catalogue.setDepartmentModule(admin, d.id, lab.moduleId, true);
    await catalogue.addDepartmentService(admin, d.id, lab.id);
    const setup = await catalogue.departmentSetup(admin, d.id);
    expect([setup.modules.length, setup.services.length]).toEqual([1, 1]);
    await catalogue.removeDepartmentService(admin, setup.services[0].id);
    await org.setDepartmentActive(admin, d.id, false);
    expect((await org.getDepartment(admin, d.id))!.isActive).toBe(false);
  });
});

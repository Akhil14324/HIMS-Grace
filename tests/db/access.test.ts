/**
 * Step 2d against a real database, through the application's own login. Records stay in
 * hims_test, so care relationships are only ever created for the same patient and department.
 */
import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import { ACTION_LETTERS, RESOURCES, ROLES, type Action, type Resource } from "@/modules/access/catalogue";
import { AccessDenied, loadActor, permits, requirePermission } from "@/modules/access/service";
import { patientWhere } from "@/modules/access/policy";
import { listAudit } from "@/modules/audit/review";
import { listEncounters, listVisits } from "@/modules/care/service";
import {
  endEmergencyAccess, invokeEmergencyAccess, listForReview, reviewEmergencyAccess,
} from "@/modules/emergency-access/service";
import { getPatient, searchPatients } from "@/modules/patients/service";
import { listWorkItems } from "@/modules/work/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();

type Place = { hospitalId: string; branchId: string };
let A: Place, B: Place, other: Place;
const departments: Record<string, string> = {};
const patients: Record<string, string> = {};
const password = randomBytes(18).toString("base64url");

/** A new user holding one role, scoped the way that role needs. */
async function user(code: string, place: Partial<Place & { departmentId: string }> = {}) {
  const role = ROLES.find((r) => r.code === code)!;
  return createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: `Test ${role.name}`, password,
    role: { code, name: role.name, ...place },
  });
}
const actor = async (code: string, place: Parameters<typeof user>[1] = {}) => loadActor(await user(code, place));

const doctor = (dept = "GENMED", place = A) =>
  actor("DOCTOR", { branchId: place.branchId, departmentId: departments[`${place.branchId}:${dept}`] });

beforeAll(async () => {
  const branches = await db().branch.findMany({
    where: { hospital: { code: { not: { startsWith: "T-" } } } }, // Left behind by admin.test.ts.
    orderBy: { code: "asc" }, select: { id: true, hospitalId: true },
  });
  const byHospital = Object.values(Object.groupBy(branches, (b) => b.hospitalId)).sort((x, y) => y!.length - x!.length);
  [A, B] = byHospital[0]!.map((b) => ({ branchId: b.id, hospitalId: b.hospitalId }));
  other = { branchId: byHospital[1]![0].id, hospitalId: byHospital[1]![0].hospitalId };
  for (const d of await db().department.findMany({ where: { code: { in: ["GENMED", "LAB", "PAED", "PHARM", "FIN", "EMERG", "RAD", "GENSURG", "ANAES"] } } })) {
    departments[`${d.branchId}:${d.code}`] = d.id;
  }
  for (const p of await db().patient.findMany()) patients[p.uhid] = p.id;

  // HSP-000101: seen in branch A general medicine, with a lab task, and once in branch B paediatrics.
  const patientId = patients["HSP-000101"];
  for (const [place, dept] of [[A, "GENMED"], [B, "PAED"]] as const) {
    const visit = await db().visit.create({ data: { visitNumber: randomUUID(), patientId, branchId: place.branchId, type: "OUTPATIENT" } });
    await db().encounter.create({ data: {
      encounterNumber: randomUUID(), visitId: visit.id, patientId, branchId: place.branchId,
      departmentId: departments[`${place.branchId}:${dept}`], status: "IN_PROGRESS",
    } });
  }
  const service = await db().service.findUniqueOrThrow({ where: { code: "LAB-CBC" } });
  await db().workItem.create({ data: {
    number: randomUUID(), patientId, branchId: A.branchId, serviceId: service.id,
    sourceDepartmentId: departments[`${A.branchId}:GENMED`], destinationDepartmentId: departments[`${A.branchId}:LAB`],
    requestedById: await user("DOCTOR", { branchId: A.branchId }),
  } });
}, 60_000);

/** The tables in the plan, so the code is checked against the document and not against itself. */
function documentedMatrix() {
  const columns: Record<string, Resource> = {
    "Users and roles": "user", "Organisation and departments": "organisation", "Modules, services, routing": "catalogue",
    "Patient demographics": "patient", "Patient merge": "patient-merge", "Audit log": "audit-log",
    "Allergies and history": "clinical-history", "Insurance details": "coverage", "Emergency access": "emergency-access",
    Appointments: "appointment", Visits: "visit", Queue: "queue", "Encounters and notes": "encounter", Orders: "order",
    "Results and reports": "result", Dispensing: "dispensing", Billing: "billing", Insurance: "insurance", "Work items": "work-item",
    Prices: "price", Payments: "payment", Approvals: "approval", Stock: "stock", Admissions: "admission", Settings: "setting",
    Blood: "blood", Staff: "staff", Quality: "quality", Finance: "finance", Feedback: "feedback",
  };
  const names: Record<string, string> = { "Lab Technician": "LAB_TECHNICIAN" };
  const expected: Record<string, Set<string>> = {};
  let header: string[] = [];
  for (const line of readFileSync("docs/PHASE_2_PLAN.md", "utf8").split(/\r?\n/)) {
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells[0] === "Role" && columns[cells[1]]) header = cells;
    else if (!cells.length) header = [];
    else if (header.length) {
      const code = names[cells[0]] ?? ROLES.find((r) => r.name === cells[0])?.code;
      if (!code || code === "PATIENT") continue; // The portal role is disabled.
      expected[code] ??= new Set();
      cells.slice(1).forEach((cell, i) => {
        const letters = cell === "invoke" ? "C" : cell
          .replace("and verify", "A").replace("and review", "A").replace(/\(.*\)|[–\s]/g, "");
        for (const letter of letters) expected[code].add(`${columns[header[i + 1]]}:${ACTION_LETTERS[letter]}`);
      });
    }
  }
  return expected;
}

describe("every role, against the matrix in the plan", () => {
  const expected = documentedMatrix();
  const actions = Object.values(ACTION_LETTERS) as Action[];

  it("reads all twenty working roles from the document", () => {
    expect(Object.keys(expected)).toHaveLength(20);
    expect(ROLES.filter((r) => r.isActive !== false)).toHaveLength(20);
  });

  it.each(ROLES.filter((r) => r.isActive !== false).map((r) => r.code))("%s: allows exactly its cells", async (code) => {
    const departmentId = departments[`${A.branchId}:LAB`];
    const who = await actor(code, { ...A, departmentId });
    const allowed = RESOURCES.flatMap((resource) =>
      actions.filter((action) => permits(who, resource, action)).map((action) => `${resource}:${action}`));
    expect(allowed.sort()).toEqual([...expected[code]].sort());

    // And nowhere else: another hospital's branch is out of reach, except installation-wide roles.
    const elsewhere = { ...other, departmentId: departments[`${other.branchId}:LAB`] };
    const leaked = RESOURCES.filter((resource) => actions.some((a) => permits(who, resource, a, elsewhere)));
    if (code === "SUPER_ADMIN") expect(leaked.length).toBeGreaterThan(0);
    else expect(leaked).toEqual([]);
  });

  it("gives the disabled patient role nothing", async () => {
    expect((await actor("PATIENT", A)).grants).toEqual([]);
  });

  it("gives nothing when an assignment lacks its place, is revoked or has ended", async () => {
    expect(permits(await actor("RECEPTIONIST"), "patient", "read")).toBe(false);
    expect(permits(await actor("LAB_TECHNICIAN", { branchId: A.branchId }), "patient", "read")).toBe(false);
    for (const data of [{ revokedAt: new Date() }, { validTo: new Date(Date.now() - 1000) }]) {
      const userId = await user("RECEPTIONIST", A);
      await db().userRole.updateMany({ where: { userId }, data });
      expect((await loadActor(userId)).grants).toEqual([]);
    }
  });

  it("refuses and records a write outside the caller's branch", async () => {
    const who = await actor("RECEPTIONIST", A);
    await expect(requirePermission(who, "visit", "create", A)).resolves.toBeUndefined();
    await expect(requirePermission(who, "visit", "create", B)).rejects.toThrow(AccessDenied);
    const denial = await db().auditLog.findFirst({ where: { requestId: who.requestId, outcome: "DENIED" } });
    expect(denial).toMatchObject({ action: "access.denied", actorId: who.userId, metadata: { permission: "visit:create" } });
  });

  it("a filter with no grants matches nothing, also beside other conditions", async () => {
    const nobody = { userId: randomUUID(), grants: [], emergencyPatientIds: [] };
    expect(await db().patient.count()).toBeGreaterThan(0);
    expect(await db().patient.count({ where: { AND: [patientWhere(nobody), {}] } })).toBe(0);
    expect(await db().patient.count({ where: { AND: [patientWhere(nobody), { sex: { not: "OTHER" } }] } })).toBe(0);
  });

  it("refuses a user with no role before any query runs", async () => {
    const who = { ...(await actor("RECEPTIONIST", A)), grants: [] };
    const id = patients["HSP-000101"];
    for (const call of [() => searchPatients(who, "Asha"), () => getPatient(who, id), () => listVisits(who, id), () => listWorkItems(who)]) {
      await expect(call()).rejects.toThrow(AccessDenied);
    }
  });
});

describe("branch isolation and care relationships", () => {
  const branchesOf = (rows: { branchId: string }[]) => [...new Set(rows.map((r) => r.branchId))].sort();

  it("shows a receptionist only their branch's visits and tasks", async () => {
    for (const [place, excluded] of [[A, B], [B, A]]) {
      const who = await actor("RECEPTIONIST", place);
      expect(branchesOf(await listVisits(who, patients["HSP-000101"]))).toEqual([place.branchId]);
      expect(branchesOf(await listWorkItems(who))).not.toContain(excluded.branchId);
    }
    const outsider = await actor("RECEPTIONIST", other);
    expect(await listVisits(outsider, patients["HSP-000101"])).toEqual([]);
    expect(await listWorkItems(outsider)).toEqual([]);
  });

  it("shares demographics across branches (D1)", async () => {
    expect(await getPatient(await actor("RECEPTIONIST", B), patients["HSP-000102"])).toMatchObject({ uhid: "HSP-000102" });
  });

  it("shows billing no allergies or history", async () => {
    expect((await getPatient(await actor("BILLING_EXECUTIVE", A), patients["HSP-000102"]))!.history).toBeNull();
  });

  it.each(["DOCTOR", "NURSE"])("limits a %s to patients under their department's care", async (code) => {
    const who = await actor(code, { branchId: A.branchId, departmentId: departments[`${A.branchId}:GENMED`] });
    expect(await getPatient(who, patients["HSP-000101"])).toMatchObject({ uhid: "HSP-000101", emergency: false });
    expect(await getPatient(who, patients["HSP-000102"])).toBeNull();
    expect((await searchPatients(who, "HSP-000102"))).toEqual([]);
    expect(await searchPatients(who, "HSP-000101")).toHaveLength(1);
    const denial = await db().auditLog.findFirst({ where: { requestId: who.requestId, outcome: "DENIED" } });
    expect(denial?.patientId).toBe(patients["HSP-000102"]);
  });

  it("shows another branch's history only to a clinician currently caring (D15)", async () => {
    expect(branchesOf(await listEncounters(await doctor(), patients["HSP-000101"]))).toEqual([A.branchId, B.branchId].sort());
    expect(await listEncounters(await doctor("GENMED", B), patients["HSP-000101"])).toEqual([]);
    expect(await listEncounters(await doctor("GENMED", other), patients["HSP-000101"])).toEqual([]);
  });

  it("limits the laboratory to patients with a task for it", async () => {
    const who = await actor("LAB_TECHNICIAN", { branchId: A.branchId, departmentId: departments[`${A.branchId}:LAB`] });
    expect(await getPatient(who, patients["HSP-000101"])).not.toBeNull();
    expect(await getPatient(who, patients["HSP-000102"])).toBeNull();
    const items = await listWorkItems(who);
    expect(items.every((i) => i.destinationDepartmentId === departments[`${A.branchId}:LAB`])).toBe(true);
  });

  it("gives the Super Admin every patient, in every hospital, and a change to one", async () => {
    const who = await actor("SUPER_ADMIN");
    expect(await getPatient(who, patients["HSP-000101"])).not.toBeNull();
    expect((await searchPatients(who, "HSP-000101")).length).toBeGreaterThan(0);
    await expect(requirePermission(who, "clinical-history", "create", { branchId: other.branchId, patientId: patients["HSP-000101"] })).resolves.toBeUndefined();
    expect(permits(who, "audit-log", "update")).toBe(false);
  });
  it("puts a Super Admin in every open department, and nobody else", async () => {
    const mine = async (code: string) => new Set((await actor(code, { hospitalId: A.hospitalId })).grants.flatMap((g) => g.departmentId ?? [])).size;
    expect(await mine("SUPER_ADMIN")).toBeGreaterThan(1);
    expect(await mine("HOSPITAL_ADMIN")).toBe(0);
  });
});

describe("emergency access", () => {
  const reason = "Unconscious in the corridor, history needed";

  async function invoked() {
    const userId = await user("DOCTOR", { branchId: A.branchId });
    expect(await invokeEmergencyAccess(await loadActor(userId), "hsp-000102", reason)).toEqual({ ok: true });
    const row = await db().emergencyAccess.findFirstOrThrow({ where: { userId } });
    return { userId, row, actor: () => loadActor(userId) };
  }

  it("needs a permitted role, a reason and a real patient", async () => {
    await expect(invokeEmergencyAccess(await actor("RECEPTIONIST", A), "HSP-000102", reason)).rejects.toThrow(AccessDenied);
    expect(await invokeEmergencyAccess(await doctor(), "HSP-000102", "  short  ")).toMatchObject({ ok: false });
    expect(await invokeEmergencyAccess(await doctor(), "HSP-999999", reason)).toMatchObject({ ok: false });
  });

  it("opens one patient for reading, not writing, and audits it", async () => {
    const access = await invoked();
    const who = await access.actor();
    expect(await getPatient(who, patients["HSP-000102"])).toMatchObject({ emergency: true, history: {} });
    expect(await getPatient(who, patients["HSP-000103"])).toBeNull();
    expect((await searchPatients(who, "HSP-000102"))).toHaveLength(1);
    expect(permits(who, "patient", "update")).toBe(false);
    expect(access.row.expiresAt.getTime() - access.row.startedAt.getTime()).toBe(4 * 3_600_000);

    const actions = (await db().auditLog.findMany({ where: { actorId: access.userId } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["emergency_access.invoked", "patient.view"]));
    // The reason is free text about a patient, so it is not copied into the audit log.
    expect(JSON.stringify(await db().auditLog.findMany({ where: { actorId: access.userId } }))).not.toContain("corridor");
  });

  it("does not stack a second grant", async () => {
    const access = await invoked();
    await invokeEmergencyAccess(await access.actor(), "HSP-000102", reason);
    expect(await db().emergencyAccess.count({ where: { userId: access.userId } })).toBe(1);
  });

  it("stops when it expires, is ended, or the role is revoked", async () => {
    for (const stop of ["expire", "end", "revoke"]) {
      const access = await invoked();
      if (stop === "expire") {
        // A live entry cannot be back-dated, so add an already expired one and end the live one.
        await endEmergencyAccess(await access.actor(), access.row.id);
        const { userId, patientId, branchId, reason: why } = access.row;
        await db().emergencyAccess.create({ data: { userId, patientId, branchId, reason: why, startedAt: new Date(Date.now() - 5 * 3_600_000), expiresAt: new Date(Date.now() - 1000) } });
      } else if (stop === "end") {
        expect(await endEmergencyAccess(await access.actor(), access.row.id)).toEqual({ ok: true });
      } else {
        await db().userRole.updateMany({ where: { userId: access.userId }, data: { revokedAt: new Date() } });
      }
      expect((await access.actor()).emergencyPatientIds, stop).toEqual([]);
    }
  });

  it("cannot be ended by someone else", async () => {
    const access = await invoked();
    expect(await endEmergencyAccess(await doctor(), access.row.id)).toMatchObject({ ok: false });
  });

  it("is reviewed once, by an administrator of that hospital and never by the user", async () => {
    const access = await invoked();
    const outsider = await actor("HOSPITAL_ADMIN", { hospitalId: other.hospitalId });
    expect((await listForReview(outsider)).map((e) => e.id)).not.toContain(access.row.id);
    expect(await reviewEmergencyAccess(outsider, access.row.id, "JUSTIFIED", "")).toMatchObject({ ok: false });

    // The same person later made administrator still cannot review their own use.
    const role = await db().role.findUniqueOrThrow({ where: { code: "HOSPITAL_ADMIN" } });
    await db().userRole.create({ data: { userId: access.userId, roleId: role.id, hospitalId: A.hospitalId } });
    expect(await reviewEmergencyAccess(await access.actor(), access.row.id, "JUSTIFIED", "")).toMatchObject({ ok: false });

    const reviewer = await actor("HOSPITAL_ADMIN", { hospitalId: A.hospitalId });
    // The queue shows the oldest 200, and the test database keeps every earlier run's entries.
    await db().emergencyAccess.updateMany({
      where: { reviewedAt: null, id: { not: access.row.id }, startedAt: { lt: access.row.startedAt } },
      data: { reviewedById: reviewer.userId, reviewedAt: new Date(), reviewOutcome: "JUSTIFIED" },
    });
    expect((await listForReview(reviewer)).map((e) => e.id)).toContain(access.row.id);
    expect(await reviewEmergencyAccess(reviewer, access.row.id, "NOT_JUSTIFIED", "")).toMatchObject({ ok: false });
    expect(await reviewEmergencyAccess(reviewer, access.row.id, "NOT_JUSTIFIED", "No emergency recorded")).toEqual({ ok: true });
    expect(await reviewEmergencyAccess(reviewer, access.row.id, "JUSTIFIED", "")).toMatchObject({ ok: false });
    expect((await access.actor()).emergencyPatientIds).toEqual([]);
  });
});

describe("defects found in verification", () => {
  it("lets a doctor or nurse write only to patients already under their care", async () => {
    for (const code of ["DOCTOR", "NURSE"]) {
      const who = await actor(code, { branchId: A.branchId, departmentId: departments[`${A.branchId}:GENMED`] });
      const at = { branchId: A.branchId };
      await expect(requirePermission(who, "patient", code === "NURSE" ? "update" : "read", { ...at, patientId: patients["HSP-000101"] })).resolves.toBeUndefined();
      await expect(requirePermission(who, "clinical-history", "create", { ...at, patientId: patients["HSP-000101"] })).resolves.toBeUndefined();
      await expect(requirePermission(who, "clinical-history", "create", { ...at, patientId: patients["HSP-000102"] })).rejects.toThrow(AccessDenied);
      await expect(requirePermission(who, "work-item", "create", at)).rejects.toThrow(AccessDenied);
    }
  });

  it("does not let emergency access be used for writing", async () => {
    const userId = await user("DOCTOR", { branchId: A.branchId });
    await invokeEmergencyAccess(await loadActor(userId), "HSP-000102", "Verification of write refusal");
    await expect(requirePermission(await loadActor(userId), "clinical-history", "create", { branchId: A.branchId, patientId: patients["HSP-000102"] }))
      .rejects.toThrow(AccessDenied);
  });

  it("grants nothing at a closed branch or a mismatched department", async () => {
    const mismatched = await actor("LAB_TECHNICIAN", { branchId: B.branchId, departmentId: departments[`${A.branchId}:LAB`] });
    expect(mismatched.grants).toEqual([]);
    const userId = await user("RECEPTIONIST", other);
    await db().branch.update({ where: { id: other.branchId }, data: { isActive: false } });
    try {
      expect((await loadActor(userId)).grants).toEqual([]);
    } finally {
      await db().branch.update({ where: { id: other.branchId }, data: { isActive: true } });
    }
  });

  it("drops a deactivated user's permissions", async () => {
    const userId = await user("RECEPTIONIST", A);
    await db().user.update({ where: { id: userId }, data: { status: "DEACTIVATED" } });
    expect((await loadActor(userId)).grants).toEqual([]);
  });

  it("keeps an emergency access entry from being rewritten or removed", async () => {
    const userId = await user("DOCTOR", { branchId: A.branchId });
    await invokeEmergencyAccess(await loadActor(userId), "HSP-000102", "Original reason for access");
    const { id } = await db().emergencyAccess.findFirstOrThrow({ where: { userId } });
    const change = (data: object) => db().emergencyAccess.update({ where: { id }, data });

    await expect(change({ reason: "Rewritten afterwards" })).rejects.toThrow(/cannot be changed/);
    await expect(change({ expiresAt: new Date(Date.now() + 9e8) })).rejects.toThrow(/cannot be changed/);
    await endEmergencyAccess(await loadActor(userId), id);
    await expect(change({ endedAt: null })).rejects.toThrow(/cannot be reopened/);
    const reviewer = await actor("HOSPITAL_ADMIN", { hospitalId: A.hospitalId });
    await reviewEmergencyAccess(reviewer, id, "JUSTIFIED", "");
    await expect(change({ reviewOutcome: "NOT_JUSTIFIED" })).rejects.toThrow(/review cannot be changed/);
    await expect(db().emergencyAccess.delete({ where: { id } })).rejects.toThrow();
  });
});

describe("approved least-privilege defaults", () => {
  const dept = (code: string) => departments[`${A.branchId}:${code}`];
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const task = async (patient: string, to: string, extra: object = {}) => db().workItem.create({ data: {
    number: randomUUID(), patientId: patients[patient], branchId: A.branchId,
    serviceId: (await db().service.findUniqueOrThrow({ where: { code: "LAB-CBC" } })).id,
    sourceDepartmentId: dept("GENMED"), destinationDepartmentId: dept(to),
    requestedById: await user("DOCTOR", { branchId: A.branchId }), ...extra,
  } });
  async function encounter(patient: string, code: string, extra: object = {}) {
    const patientId = patients[patient];
    const visit = await db().visit.create({ data: { visitNumber: randomUUID(), patientId, branchId: A.branchId, type: "OUTPATIENT" } });
    return db().encounter.create({ data: {
      encounterNumber: randomUUID(), visitId: visit.id, patientId, branchId: A.branchId,
      departmentId: dept(code), status: "IN_PROGRESS", ...extra,
    } });
  }

  it("lets reception record history but not read it", async () => {
    const who = await actor("RECEPTIONIST", A);
    await expect(requirePermission(who, "clinical-history", "create", A)).resolves.toBeUndefined();
    const found = await getPatient(who, patients["HSP-000101"]);
    expect(found!.history).toBeNull();
    expect(found!.allergyStatus).toBeDefined();
  });

  it("keeps pharmacists' access to allergies and conditions", async () => {
    await task("HSP-000101", "PHARM");
    const who = await actor("PHARMACIST", { ...A, departmentId: dept("PHARM") });
    expect((await getPatient(who, patients["HSP-000101"]))!.history).toHaveProperty("conditions");
  });

  it("gives insurance no orders or results", async () => {
    const who = await actor("INSURANCE_EXECUTIVE", A);
    expect(permits(who, "order", "read") || permits(who, "result", "read")).toBe(false);
  });

  it.each(["RECEPTIONIST", "BILLING_EXECUTIVE", "INSURANCE_EXECUTIVE"])("shows a %s only its own and its department's tasks", async (code) => {
    const userId = await user(code, { ...A, departmentId: dept("FIN") });
    const mine = await task("HSP-000101", "LAB", { requestedById: userId });
    const toDepartment = await task("HSP-000101", "FIN");
    const unrelated = await task("HSP-000101", "LAB");
    const who = await loadActor(userId);
    const seen = (await listWorkItems(who)).map((i) => i.id);
    expect(seen).toEqual(expect.arrayContaining([mine.id, toDepartment.id]));
    expect(seen).not.toContain(unrelated.id);

    const change = code === "RECEPTIONIST" ? null : (departmentId: string) =>
      requirePermission(who, "work-item", "update", { branchId: A.branchId, departmentId });
    if (change) {
      await expect(change(dept("FIN"))).resolves.toBeUndefined();
      await expect(change(dept("LAB"))).rejects.toThrow(AccessDenied);
    }
  });

  it("shows radiology its own encounters and the referring one, not the rest", async () => {
    const referring = await encounter("HSP-000107", "EMERG");
    const own = await encounter("HSP-000107", "RAD");
    const unrelated = await encounter("HSP-000107", "GENSURG");
    await task("HSP-000107", "RAD", { visitId: referring.visitId, encounterId: referring.id });
    const who = await actor("RADIOLOGIST", { ...A, departmentId: dept("RAD") });
    const seen = (await listEncounters(who, patients["HSP-000107"])).map((e) => e.id);
    expect(seen).toEqual(expect.arrayContaining([referring.id, own.id]));
    expect(seen).not.toContain(unrelated.id);
  });

  // HSP-000105 only ever has stale records here; HSP-000106 has current ones.
  it("ends care from forgotten planned encounters and untouched tasks", async () => {
    await encounter("HSP-000105", "ANAES", { status: "PLANNED", startedAt: ago(8) });
    await task("HSP-000105", "ANAES", { updatedAt: ago(91) });
    await encounter("HSP-000106", "ANAES", { status: "PLANNED", startedAt: ago(6) });
    const who = await doctor("ANAES");
    expect(await getPatient(who, patients["HSP-000105"])).toBeNull();
    expect(await getPatient(who, patients["HSP-000106"])).not.toBeNull();
  });
});

describe("audit log reading", () => {
  it("is limited to the reader's hospital, and refused to others", async () => {
    const who = await actor("RECEPTIONIST", other);
    await getPatient(who, patients["HSP-000101"]);
    await expect(requirePermission(who, "visit", "create", A)).rejects.toThrow(AccessDenied);
    const mine = await listAudit(await actor("HOSPITAL_ADMIN", { hospitalId: other.hospitalId }), 500);
    expect(mine.map((e) => e.requestId)).toContain(who.requestId);
    const theirs = await listAudit(await actor("HOSPITAL_ADMIN", { hospitalId: A.hospitalId }), 500);
    expect(theirs.map((e) => e.requestId)).not.toContain(who.requestId);
    expect((await listAudit(await actor("SUPER_ADMIN"), 500)).map((e) => e.requestId)).toContain(who.requestId);
    await expect(listAudit(await doctor())).rejects.toThrow(AccessDenied);
  });
});

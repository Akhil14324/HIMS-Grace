/** Step 2h against a real database. Every patient is fictional and kept under a throwaway hospital. */
import "dotenv/config";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { ROLES } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor, type Actor } from "@/modules/access/service";
import * as org from "@/modules/organization/service";
import * as patients from "@/modules/patients/service";
import * as queue from "@/modules/queue/service";
import * as work from "@/modules/work/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();
const short = () => randomUUID().slice(0, 6).toUpperCase();
const letters = () => Array.from({ length: 9 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");
const password = randomBytes(18).toString("base64url");

async function actor(code: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}) {
  const role = ROLES.find((r) => r.code === code)!;
  const id = await createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: `Test ${role.name}`, password, role: { code, name: role.name, ...place },
  });
  return loadActor(id);
}

let moduleId: string;
let root: Actor;

async function hospital() {
  const h = await org.createHospital(root, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const b = await org.createBranch(root, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" });
  const department = async (code: string, name: string) => {
    const d = await org.createDepartment(root, { branchId: b.id, code, name, type: "CLINICAL" });
    await db().departmentModule.create({ data: { departmentId: d.id, moduleId } });
    return d.id;
  };
  const gen = await department("GEN", "General");
  const lab = await department("LAB", "Laboratory");
  const anaes = await department("ANAES", "Anaesthesia");
  const theatre = await department("THEATRE", "Theatre");
  const fin = await department("FIN", "Finance");
  const rad = await department("RAD", "Radiology");
  const pharm = await department("PHARM", "Pharmacy");
  const at = (departmentId: string) => ({ branchId: b.id, departmentId });
  return {
    hospitalId: h.id, branchId: b.id, gen, lab, anaes, theatre, fin, rad, pharm,
    radiologist: await actor("RADIOLOGIST", at(rad)),
    pharmacist: await actor("PHARMACIST", at(pharm)),
    desk: await actor("RECEPTIONIST", { branchId: b.id }),
    admin: await actor("HOSPITAL_ADMIN", { hospitalId: h.id }),
    doctor: await actor("DOCTOR", at(gen)),
    tech: await actor("LAB_TECHNICIAN", at(lab)),
    tech2: await actor("LAB_TECHNICIAN", at(lab)),
    manager: await actor("DEPARTMENT_MANAGER", at(lab)),
    anaesthetist: await actor("DOCTOR", at(anaes)),
    surgeon: await actor("DOCTOR", at(theatre)),
    insurer: await actor("INSURANCE_EXECUTIVE", at(fin)),
  };
}

let mine: Awaited<ReturnType<typeof hospital>>, theirs: typeof mine;

async function service(name: string, departmentId?: string, documents: string[] = []) {
  const row = await db().service.create({ data: {
    code: `T-${short()}`, name, moduleId, category: "TEST", defaultTurnaroundMinutes: 60,
    serviceDocumentRequirements: { create: documents.map((documentType) => ({ documentType })) },
  } });
  if (departmentId) await db().serviceDepartment.create({ data: { serviceId: row.id, branchId: mine.branchId, departmentId } });
  return row.id;
}

beforeAll(async () => {
  root = await actor("SUPER_ADMIN");
  moduleId = (await db().module.findFirstOrThrow({ where: { isActive: true }, orderBy: { code: "asc" } })).id;
  mine = await hospital();
  theirs = await hospital();
}, 90_000);

/** A fictional patient who has arrived in General, so its doctor has an encounter to work from. */
async function arrival() {
  const result = await patients.registerPatient(mine.desk, {
    temporary: false, givenName: letters(), familyName: letters(), sex: "FEMALE", dateOfBirth: "", age: "34",
    mobile: `9${randomInt(100_000_000, 999_999_999)}`, noMobileReason: "", email: "", addressLine: "", city: "", state: "",
    postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "", identifierType: "", identifierValue: "",
    duplicateReason: "",
  });
  if (!("patient" in result)) throw new Error("Unexpected duplicate warning");
  const patientId = result.patient.id;
  await queue.walkIn(mine.desk, { patientId, departmentId: mine.gen, providerId: "", type: "OUTPATIENT" });
  const encounter = await db().encounter.findFirstOrThrow({ where: { patientId } });
  return { patientId, encounterId: encounter.id };
}

const ask = (encounterId: string, serviceId: string, over: Partial<work.NewRequest> = {}) =>
  work.raiseRequest(mine.doctor, { encounterId, serviceId, priority: "ROUTINE", key: randomUUID(), ...over });
const tasks = (requestId: string) => db().workItem.findMany({ where: { requestId }, orderBy: { number: "asc" } });
const task = (id: string) => db().workItem.findUniqueOrThrow({ where: { id } });
const request = (id: string) => db().serviceRequest.findUniqueOrThrow({ where: { id } });
const move = async (who: Actor, id: string, step: string, extra: Partial<work.TaskChange> = {}) =>
  work.changeTask(who, id, { step, version: (await task(id)).version, reason: "Test reason", outcome: "Done", ...extra });
const finish = async (who: Actor, id: string) => {
  for (const step of ["accept", "start", "complete"]) await move(who, id, step);
};

describe("raising a request", () => {
  it("makes one task in the configured department, once, and opens the patient to it", async () => {
    const { patientId, encounterId } = await arrival();
    const blood = await service("Test blood count", mine.lab);
    await expect(patients.getPatient(mine.tech, patientId)).resolves.toBeNull();

    const key = randomUUID();
    const first = await ask(encounterId, blood, { key });
    const again = await ask(encounterId, blood, { key });
    expect(first.status).toBe("ROUTED");
    expect(first.number).toMatch(/^SR\d\d-\d{7}$/);
    expect(again).toMatchObject({ id: first.id, repeated: true });

    const [one, ...rest] = await tasks(first.id);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ destinationDepartmentId: mine.lab, sourceDepartmentId: mine.gen, status: "PENDING" });
    expect(one.number).toMatch(/^T\d\d-\d{7}$/);
    expect(one.dueAt!.getTime() - one.createdAt.getTime()).toBeGreaterThan(55 * 60_000);
    await expect(patients.getPatient(mine.tech, patientId)).resolves.not.toBeNull();
    expect(await db().workItemEvent.count({ where: { workItemId: one.id } })).toBe(1);
  });

  it("can be raised without an encounter only when the service allows it, from the person's own department", async () => {
    const { patientId } = await arrival();
    const blood = await service("Test blood count", mine.lab);
    const from = { patientId, branchId: mine.branchId, departmentId: mine.gen, serviceId: blood, priority: "ROUTINE" };
    await expect(work.raiseRequest(mine.doctor, { ...from, key: randomUUID() })).rejects.toThrow(/from an encounter/);
    await db().service.update({ where: { id: blood }, data: { requiresEncounter: false } });
    await expect(work.raiseRequest(mine.doctor, { ...from, departmentId: mine.lab, key: randomUUID() })).rejects.toThrow(Invalid);
    expect((await work.raiseRequest(mine.doctor, { ...from, key: randomUUID() })).status).toBe("ROUTED");
  });

  it("is refused without the role, the department or a care relationship", async () => {
    const { encounterId } = await arrival();
    const blood = await service("Test blood count", mine.lab);
    const input = { encounterId, serviceId: blood, priority: "ROUTINE" };
    for (const who of [mine.tech, mine.admin, await actor("STORE_KEEPER", { branchId: mine.branchId })]) {
      await expect(work.raiseRequest(who, { ...input, key: randomUUID() })).rejects.toThrow(AccessDenied);
    }
    // Another department's doctor, and another hospital's, cannot use this encounter.
    await expect(work.raiseRequest(mine.surgeon, { ...input, key: randomUUID() })).rejects.toThrow(Invalid);
    await expect(work.raiseRequest(theirs.doctor, { ...input, key: randomUUID() })).rejects.toThrow(Invalid);
    await expect(ask(encounterId, blood, { priority: "SOON" })).rejects.toThrow(Invalid);
  });
});

describe("a rule with several steps", () => {
  let booking: string;
  beforeAll(async () => {
    const assessment = await service("Test assessment", mine.anaes);
    const preauth = await service("Test preauthorisation", mine.fin);
    booking = await service("Test theatre booking", mine.theatre);
    const extra = await service("Test optional extra");
    await db().routingRule.create({ data: { code: `T-${short()}`, serviceId: booking, branchId: mine.branchId, routingRuleSteps: { create: [
      { stepKey: "assessment", serviceId: assessment },
      { stepKey: "preauth", serviceId: preauth, condition: "IF_INSURED" },
      { stepKey: "theatre", serviceId: booking, dependsOnStepKeys: ["assessment"] },
      { stepKey: "extra", serviceId: extra, isMandatory: false },
    ] } } });
  });

  const of = async (requestId: string) => {
    const rows = await tasks(requestId);
    return (departmentId: string) => rows.find((t) => t.destinationDepartmentId === departmentId);
  };

  it("leaves out what does not apply, holds back what waits, and completes when the needed work is done", async () => {
    const { encounterId } = await arrival();
    const made = await ask(encounterId, booking);
    const at = await of(made.id);
    expect((await tasks(made.id)).length).toBe(2);
    expect(at(mine.fin)).toBeUndefined();
    expect(at(mine.theatre)!.status).toBe("BLOCKED");
    await expect(move(mine.surgeon, at(mine.theatre)!.id, "accept")).rejects.toThrow(Invalid);

    await finish(mine.anaesthetist, at(mine.anaes)!.id);
    expect((await task(at(mine.theatre)!.id)).status).toBe("PENDING");
    expect((await request(made.id)).status).toBe("ROUTED");
    await finish(mine.surgeon, at(mine.theatre)!.id);
    expect((await request(made.id)).status).toBe("COMPLETED");

    const [seen] = await work.listEncounterRequests(mine.doctor, encounterId);
    expect(seen.leftOut.sort()).toEqual(["Test optional extra", "Test preauthorisation"]);
    // A department that sees only its own task is not told the others were left out.
    const [theatreView] = await work.listEncounterRequests(mine.doctor, encounterId);
    expect(theatreView.tasks).toHaveLength(2);
    const another = await ask(encounterId, booking);
    const forAnaesthesia = (await work.myTasks(mine.anaesthetist, mine.branchId)).incoming.find((r) => r.id === another.id)!;
    expect(forAnaesthesia.tasks).toHaveLength(1);
    expect(forAnaesthesia.leftOut).not.toContain("Test theatre booking");
  });

  it("adds the insurance step for an insured patient, and flags work whose prerequisite was refused", async () => {
    const { patientId, encounterId } = await arrival();
    await db().patientCoverage.create({ data: {
      patientId, payerName: "Demo Insurance", policyNumber: "DEMO-001", relationshipToHolder: "Self", createdById: mine.desk.userId,
    } });
    const made = await ask(encounterId, booking);
    const at = await of(made.id);
    expect(at(mine.fin)).toBeDefined();
    await move(mine.anaesthetist, at(mine.anaes)!.id, "reject");
    expect((await request(made.id)).status).toBe("ROUTED");
    const [seen] = await work.listEncounterRequests(mine.doctor, encounterId);
    expect(seen.tasks.find((t) => t.id === at(mine.theatre)!.id)!.stuck).toBe(true);
    await finish(mine.insurer, at(mine.fin)!.id);
  });
});

describe("when nobody can perform it", () => {
  it("saves the request without tasks, and only the hospital's administrator can route it later", async () => {
    const { encounterId } = await arrival();
    const scan = await service("Test scan");
    const made = await ask(encounterId, scan);
    expect(made.status).toBe("UNROUTED");
    expect(await tasks(made.id)).toEqual([]);

    const listed = (await work.listUnrouted(mine.admin)).find((r) => r.id === made.id)!;
    expect(listed.missing).toEqual(["Test scan"]);
    expect((await work.listUnrouted(theirs.admin)).map((r) => r.id)).not.toContain(made.id);
    await expect(work.listUnrouted(mine.doctor)).rejects.toThrow(AccessDenied);
    expect((await work.listUnrouted(root)).find((r) => r.id === made.id)!.patient).not.toBeNull();
    await expect(work.routeAgain(theirs.admin, made.id)).rejects.toThrow(Invalid);
    await expect(work.routeAgain(mine.admin, made.id)).rejects.toThrow(/Still no department/);

    await db().serviceDepartment.create({ data: { serviceId: scan, branchId: mine.branchId, departmentId: mine.lab } });
    await work.routeAgain(mine.admin, made.id);
    expect((await request(made.id)).status).toBe("ROUTED");
    expect((await tasks(made.id))[0].requestedById).toBe(mine.doctor.userId);
    await expect(work.routeAgain(mine.admin, made.id)).rejects.toThrow(Invalid);
  });

  it("does not send work to a department whose module is switched off", async () => {
    const { encounterId } = await arrival();
    const blood = await service("Test blood count", mine.lab);
    const where = { departmentId_moduleId: { departmentId: mine.lab, moduleId } };
    await db().departmentModule.update({ where, data: { isEnabled: false } });
    try {
      expect((await ask(encounterId, blood)).status).toBe("UNROUTED");
    } finally {
      await db().departmentModule.update({ where, data: { isEnabled: true } });
    }
  });

  it("prefers the department configured for that priority", async () => {
    const { encounterId } = await arrival();
    const blood = await service("Test blood count", mine.lab);
    await db().serviceDepartment.create({ data: { serviceId: blood, branchId: mine.branchId, departmentId: mine.anaes, priority: "URGENT" } });
    expect((await tasks((await ask(encounterId, blood, { priority: "URGENT" })).id))[0].destinationDepartmentId).toBe(mine.anaes);
    expect((await tasks((await ask(encounterId, blood)).id))[0].destinationDepartmentId).toBe(mine.lab);
  });
});

describe("working on a task", () => {
  async function fresh(documents: string[] = []) {
    const { patientId, encounterId } = await arrival();
    const made = await ask(encounterId, await service("Test blood count", mine.lab, documents));
    return { patientId, encounterId, requestId: made.id, id: (await tasks(made.id))[0].id };
  }

  it("belongs to the performing department, with a reason where one is due", async () => {
    const { id } = await fresh();
    for (const who of [mine.doctor, mine.surgeon, theirs.tech]) await expect(move(who, id, "accept")).rejects.toThrow(Invalid);
    for (const who of [mine.admin, mine.desk]) await expect(work.changeTask(who, id, { step: "accept", version: 1 })).rejects.toThrow(Invalid);
    await expect(move(mine.tech, id, "complete")).rejects.toThrow(/not possible/);
    await expect(move(mine.tech, id, "reject", { reason: " " })).rejects.toThrow(/reason/i);

    await move(mine.tech, id, "accept");
    expect(await task(id)).toMatchObject({ status: "ACCEPTED", assignedUserId: mine.tech.userId, pendingOn: "USER" });
    await move(mine.tech2, id, "start");
    await expect(work.changeTask(mine.tech, id, { step: "complete", version: 1, outcome: "Done" })).rejects.toThrow(/Someone else/);
    await move(mine.tech, id, "hold", { reason: "Sample missing" });
    await move(mine.tech, id, "resume");
    await expect(move(mine.tech, id, "complete", { outcome: "" })).rejects.toThrow(/outcome/i);
    await move(mine.tech, id, "complete", { note: "A fictional note" });
    expect(await task(id)).toMatchObject({ status: "COMPLETED", completedById: mine.tech.userId, pendingOn: "NONE" });

    const audit = await db().auditLog.findMany({ where: { entityId: id } });
    expect(audit.length).toBeGreaterThan(4);
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain("fictional note");
    const event = await db().workItemEvent.findFirstOrThrow({ where: { workItemId: id } });
    await expect(db().workItemEvent.update({ where: { id: event.id }, data: { type: "changed" } })).rejects.toThrow();
  });

  it("can be cancelled by the requester only until work starts, then only by the manager", async () => {
    const before = await fresh();
    await move(mine.doctor, before.id, "cancel");
    expect((await request(before.requestId)).status).toBe("CANCELLED");

    const started = await fresh();
    await move(mine.tech, started.id, "accept");
    await move(mine.tech, started.id, "start");
    await expect(move(mine.doctor, started.id, "cancel")).rejects.toThrow(Invalid);
    await expect(move(mine.tech, started.id, "cancel")).rejects.toThrow(Invalid);
    await move(mine.manager, started.id, "cancel");
    expect((await task(started.id)).status).toBe("CANCELLED");
  });

  it("is assigned by the Department Manager, to someone in the department", async () => {
    const { id } = await fresh();
    await expect(work.assignTask(mine.tech, id, mine.tech2.userId, 1)).rejects.toThrow(Invalid);
    await expect(work.assignTask(mine.manager, id, mine.doctor.userId, 1)).rejects.toThrow(/from this department/);
    await work.assignTask(mine.manager, id, mine.tech2.userId, 1);
    await move(mine.tech, id, "accept");
    expect((await task(id)).assignedUserId).toBe(mine.tech2.userId);
  });

  it("cannot be completed until mandatory documents are seen", async () => {
    const { id, patientId } = await fresh(["Signed request form"]);
    await move(mine.tech, id, "accept");
    await move(mine.tech, id, "start");
    await expect(move(mine.tech, id, "complete")).rejects.toThrow(/document/);
    const document = await db().workItemDocument.findFirstOrThrow({ where: { workItemId: id } });
    await expect(work.tickDocument(mine.doctor, id, document.id)).rejects.toThrow(Invalid);
    await work.tickDocument(mine.tech, id, document.id);
    await move(mine.tech, id, "complete");

    // The record's tab and My Work show what each person may see.
    expect((await work.listPatientRequests(mine.doctor, patientId))[0].tasks).toHaveLength(1);
    expect(await work.listPatientRequests(theirs.doctor, patientId)).toEqual([]);
    const lab = await work.myTasks(mine.tech, mine.branchId);
    expect(lab.incoming.flatMap((r) => r.tasks.map((t) => t.id))).not.toContain(id);
    await expect(work.myTasks(await actor("STORE_KEEPER", { branchId: mine.branchId }), mine.branchId)).rejects.toThrow(AccessDenied);
  });
});

describe("department queues", () => {
  it.each([["laboratory", "lab", "tech"], ["radiology", "rad", "radiologist"], ["pharmacy", "pharm", "pharmacist"]] as const)(
    "%s works its own queue from arrival to completion", async (_, department, role) => {
      const who = mine[role];
      const { encounterId } = await arrival();
      const made = await ask(encounterId, await service("Test service", mine[department]), { priority: "URGENT" });
      const id = (await tasks(made.id))[0].id;
      const inQueue = async (state: string, departmentId?: string, as: Actor = who) =>
        (await work.departmentQueue(as, mine.branchId, { state, departmentId })).rows.flatMap((r) => r.tasks).find((t) => t.id === id);

      expect((await inQueue("open"))?.steps).toContain("accept");
      // Another department does not see it, even by naming the department.
      expect(await inQueue("open", mine[department], mine.surgeon)).toBeUndefined();
      expect(await inQueue("open", mine[department], theirs[role])).toBeUndefined();
      await finish(who, id);
      expect(await inQueue("open")).toBeUndefined();
      const done = await inQueue("completed");
      expect(done?.completedBy).not.toBeNull();
      expect(done?.acceptedAt).not.toBeNull();
      expect(done?.workItemEvents).toHaveLength(4);
    });
});

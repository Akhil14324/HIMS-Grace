/** The routing screen's service against a real database. Everything is fictional and under a throwaway hospital. */
import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { ROLES } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor, type Actor } from "@/modules/access/service";
import * as routes from "@/modules/catalogue/routes";
import * as org from "@/modules/organization/service";
import { planRoute } from "@/modules/work/routing";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();
const short = () => randomUUID().slice(0, 6).toUpperCase();
const password = randomBytes(18).toString("base64url");

async function actor(code: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}) {
  const role = ROLES.find((r) => r.code === code)!;
  return loadActor(await createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: `Test ${role.name}`, password, role: { code, name: role.name, ...place },
  }));
}

let root: Actor, admin: Actor, otherAdmin: Actor, doctor: Actor;
let branchId: string, lab: string, moduleId: string;

const service = async (name: string) =>
  (await db().service.create({ data: { code: `T-${short()}`, name, moduleId, category: "TEST" } })).id;
const step = (serviceId: string, over: Partial<routes.StepInput> = {}): routes.StepInput =>
  ({ serviceId, after: "", optional: false, insuredOnly: false, dueWithinMinutes: "", ...over });
const route = (serviceId: string, steps: routes.StepInput[], over: Partial<routes.RouteInput> = {}): routes.RouteInput =>
  ({ branchId, serviceId, visitType: "", priority: "", steps, ...over });
const plan = (serviceId: string, insured = false) =>
  db().$transaction((tx) => planRoute(tx, { serviceId, branchId, visitType: "OUTPATIENT", priority: "ROUTINE", insured }));

beforeAll(async () => {
  root = await actor("SUPER_ADMIN");
  moduleId = (await db().module.findFirstOrThrow({ where: { isActive: true }, orderBy: { code: "asc" } })).id;
  const h = await org.createHospital(root, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const other = await org.createHospital(root, { code: `T-${short()}`, name: "Other test hospital (fictional)" });
  branchId = (await org.createBranch(root, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" })).id;
  lab = (await org.createDepartment(root, { branchId, code: "LAB", name: "Laboratory", type: "CLINICAL" })).id;
  await db().departmentModule.create({ data: { departmentId: lab, moduleId } });
  admin = await actor("HOSPITAL_ADMIN", { hospitalId: h.id });
  otherAdmin = await actor("HOSPITAL_ADMIN", { hospitalId: other.id });
  doctor = await actor("DOCTOR", { branchId, departmentId: lab });
}, 60_000);

describe("department routes", () => {
  it("are what the router follows, and show steps nobody performs", async () => {
    const [scan, prepare, approval] = [await service("Test scan"), await service("Test preparation"), await service("Test approval")];
    for (const serviceId of [scan, prepare]) await db().serviceDepartment.create({ data: { serviceId, branchId, departmentId: lab } });
    const made = await routes.addRoute(admin, route(scan, [
      step(prepare, { dueWithinMinutes: "30" }), step(approval, { insuredOnly: true }), step(scan, { after: "all" }),
    ]));

    const planned = await plan(scan);
    expect(planned.steps.map((s) => [s.serviceName, s.dependsOnStepKeys, s.dueWithinMinutes])).toEqual([
      ["Test preparation", [], 30], ["Test scan", ["step-1"], null],
    ]);
    expect((await plan(scan, true)).missing).toEqual(["Test approval"]);

    const shown = (await routes.listRoutes(admin, branchId)).find((r) => r.id === made.id)!;
    expect(shown.steps.map((s) => s.departments)).toEqual([["Laboratory"], [], ["Laboratory"]]);
    await db().departmentModule.update({ where: { departmentId_moduleId: { departmentId: lab, moduleId } }, data: { isEnabled: false } });
    try {
      const off = (await routes.listRoutes(admin, branchId)).find((r) => r.id === made.id)!;
      expect(off.steps.flatMap((s) => s.departments)).toEqual([]);
    } finally {
      await db().departmentModule.update({ where: { departmentId_moduleId: { departmentId: lab, moduleId } }, data: { isEnabled: true } });
    }
    expect(await db().auditLog.count({ where: { entityId: made.id, action: "routing.rule_added" } })).toBe(1);
  });

  it("allow one route for the same conditions, even when two people add it at once", async () => {
    const scan = await service("Test scan");
    const results = await Promise.allSettled([1, 2].map(() => routes.addRoute(admin, route(scan, [step(scan)]))));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await routes.addRoute(admin, route(scan, [step(scan)], { priority: "URGENT" }));

    const first = (results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string }>).value;
    await routes.switchOffRoute(admin, first.id);
    await expect(routes.switchOffRoute(admin, first.id)).rejects.toThrow(/already switched off/);
    await routes.addRoute(admin, route(scan, [step(scan)]));
  });

  it("refuse steps that cannot work", async () => {
    const scan = await service("Test scan");
    const off = await service("Test retired service");
    await db().service.update({ where: { id: off }, data: { isActive: false } });
    const wrong: [routes.StepInput[], RegExp][] = [
      [[], /from 1 to/],
      [[step(""), step(scan)], /Step 1: choose a service/],
      [[step(scan, { after: "1" })], /only for an earlier step/],
      [[step(scan), step(scan, { after: "3" })], /only for an earlier step/],
      [[step(scan, { dueWithinMinutes: "0" })], /minutes/],
      [[step(scan, { dueWithinMinutes: "soon" })], /minutes/],
      [[step(scan, { optional: true })], /must always be done/],
      [[step(scan), step(off)], /switched off/],
    ];
    for (const [steps, message] of wrong) await expect(routes.addRoute(admin, route(scan, steps))).rejects.toThrow(message);
    await expect(routes.addRoute(admin, route(scan, [step(scan)], { priority: "SOON" }))).rejects.toThrow(Invalid);
    expect(await db().routingRule.count({ where: { serviceId: scan } })).toBe(0);
  });

  it("belong to the hospital's own administrators", async () => {
    const scan = await service("Test scan");
    const made = await routes.addRoute(root, route(scan, [step(scan)]));
    for (const who of [otherAdmin, doctor]) {
      await expect(routes.addRoute(who, route(scan, [step(scan)], { priority: "URGENT" }))).rejects.toThrow(AccessDenied);
      await expect(routes.switchOffRoute(who, made.id)).rejects.toThrow(AccessDenied);
    }
    expect(await routes.listRoutes(otherAdmin, branchId)).toEqual([]);
    expect((await routes.routableBranches(otherAdmin)).map((b) => b.id)).not.toContain(branchId);
    await expect(routes.listRoutes(doctor, branchId)).rejects.toThrow(AccessDenied);
  });
});

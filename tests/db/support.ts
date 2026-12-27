/** Shared by the module tests. Every person is fictional and kept under a throwaway hospital. */
import "dotenv/config";
import { randomBytes, randomInt, randomUUID } from "node:crypto";

import { ROLES } from "@/modules/access/catalogue";
import { loadActor, type Actor } from "@/modules/access/service";
import * as org from "@/modules/organization/service";
import * as patients from "@/modules/patients/service";
import * as queue from "@/modules/queue/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
export const db = () => getDb();
export const short = () => randomUUID().slice(0, 6).toUpperCase();
export const letters = () => Array.from({ length: 9 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");
const password = randomBytes(18).toString("base64url");

export async function actor(code: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}): Promise<Actor> {
  const role = ROLES.find((r) => r.code === code)!;
  return loadActor(await createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: `Test ${role.name} ${short()}`, password, role: { code, name: role.name, ...place },
  }));
}

/** Grants depend on who is under care, which is read live; call this only after roles change. */
export const reload = (who: Actor) => loadActor(who.userId);

let root: Actor | undefined;
export const superAdmin = async () => (root ??= await actor("SUPER_ADMIN"));

/** A hospital with one branch, its departments, one person in each role, a ward with beds, a theatre and stores. */
export async function makeHospital() {
  const setup = await superAdmin();
  const h = await org.createHospital(setup, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const b = await org.createBranch(setup, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" });
  const modules = await db().module.findMany({ select: { id: true } });
  const department = async (code: string, name: string, type = "CLINICAL") => {
    const d = await org.createDepartment(setup, { branchId: b.id, code, name, type });
    await db().departmentModule.createMany({ data: modules.map((m) => ({ departmentId: d.id, moduleId: m.id })) });
    return d.id;
  };
  const gen = await department("GEN", "General Medicine"), surg = await department("SURG", "Surgery"), anaes = await department("ANAES", "Anaesthesia");
  const lab = await department("LAB", "Laboratory", "DIAGNOSTIC"), rad = await department("RAD", "Radiology", "DIAGNOSTIC"), pharm = await department("PHARM", "Pharmacy", "SUPPORT");
  const at = (departmentId: string) => ({ branchId: b.id, departmentId });
  const location = (code: string, name: string, type: "WARD" | "ROOM", departmentId: string) => db().location.create({ data: { branchId: b.id, code, name, type, departmentId } });
  const ward = await location("WARD", "Test ward", "WARD", gen), theatre = await location("OT", "Test theatre", "ROOM", surg), room = await location("XR", "Test X-ray room", "ROOM", rad);
  const bedType = await db().bedType.create({ data: { hospitalId: h.id, code: "GEN", name: "General" } });
  const beds = await Promise.all(["B1", "B2", "B3"].map((code) => db().bed.create({ data: { branchId: b.id, locationId: ward.id, bedTypeId: bedType.id, code } })));
  const store = (code: string, kind: "CENTRAL" | "PHARMACY" | "DEPARTMENT" | "QUARANTINE", departmentId?: string) => db().store.create({ data: { branchId: b.id, code, name: `Test ${code}`, kind, departmentId } });
  const priceList = await db().priceList.findFirstOrThrow({ where: { hospitalId: h.id, isStandard: true } });
  return {
    hospitalId: h.id, branchId: b.id, gen, surg, anaes, lab, rad, pharm, ward, theatre, room, bedType, beds, priceListId: priceList.id,
    stores: { central: await store("MAIN", "CENTRAL"), pharmacy: await store("PH", "PHARMACY", pharm), ward: await store("WD", "DEPARTMENT", gen), theatre: await store("OT", "DEPARTMENT", surg), hold: await store("HOLD", "QUARANTINE") },
    admin: await actor("HOSPITAL_ADMIN", { hospitalId: h.id }), admin2: await actor("HOSPITAL_ADMIN", { hospitalId: h.id }),
    desk: await actor("RECEPTIONIST", { branchId: b.id }), cashier: await actor("CASHIER", { branchId: b.id }), billing: await actor("BILLING_EXECUTIVE", { branchId: b.id }),
    billingHead: await actor("BILLING_HEAD", { branchId: b.id }), storeKeeper: await actor("STORE_KEEPER", { branchId: b.id }),
    doctor: await actor("DOCTOR", at(gen)), doctor2: await actor("DOCTOR", at(gen)), surgeon: await actor("DOCTOR", at(surg)), anaesthetist: await actor("DOCTOR", at(anaes)),
    nurse: await actor("NURSE", at(gen)), nurse2: await actor("NURSE", at(gen)), theatreNurse: await actor("NURSE", at(surg)),
    tech: await actor("LAB_TECHNICIAN", at(lab)), pathologist: await actor("PATHOLOGIST", at(lab)), radTech: await actor("RADIOLOGY_TECHNICIAN", at(rad)), radiologist: await actor("RADIOLOGIST", at(rad)),
    pharmacist: await actor("PHARMACIST", at(pharm)), pharmacist2: await actor("PHARMACIST", at(pharm)),
  };
}
export type TestHospital = Awaited<ReturnType<typeof makeHospital>>;

export async function makePatient(h: TestHospital, over: Partial<patients.NewPatient> = {}) {
  const result = await patients.registerPatient(h.desk, {
    temporary: false, givenName: letters(), familyName: letters(), sex: "FEMALE", dateOfBirth: "", age: "34",
    mobile: `9${randomInt(100_000_000, 999_999_999)}`, noMobileReason: "", email: "", addressLine: "", city: "", state: "",
    postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "", identifierType: "", identifierValue: "", duplicateReason: "", ...over,
  });
  if (!("patient" in result)) throw new Error("Unexpected duplicate warning");
  return result.patient.id;
}

/** A patient who has walked in to a department, so that its clinicians may open them. */
export async function makeVisit(h: TestHospital, input: { patientId?: string; departmentId?: string; doctor?: Actor; type?: "OUTPATIENT" | "EMERGENCY" } = {}) {
  const patientId = input.patientId ?? await makePatient(h);
  await queue.walkIn(h.desk, { patientId, departmentId: input.departmentId ?? h.gen, providerId: input.doctor?.userId ?? "", type: input.type ?? "OUTPATIENT" });
  const encounter = await db().encounter.findFirstOrThrow({ where: { patientId }, orderBy: { createdAt: "desc" } });
  return { patientId, visitId: encounter.visitId, encounterId: encounter.id };
}

/** A service with a standard price, performed by a department when one is named. */
export async function makeService(h: TestHospital, input: { name?: string; price?: number; category?: string; departmentId?: string; module?: string } = {}) {
  const service = await db().service.create({ data: {
    code: `T-${short()}`, name: input.name ?? "Test service", category: input.category ?? "TEST", billHeading: "INVESTIGATION",
    moduleId: (await db().module.findUniqueOrThrow({ where: { code: input.module ?? "opd" } })).id,
  } });
  if (input.price !== undefined) await db().price.create({ data: { priceListId: h.priceListId, serviceId: service.id, amount: input.price, effectiveFrom: new Date(Date.now() - 86_400_000) } });
  if (input.departmentId) await db().serviceDepartment.create({ data: { serviceId: service.id, branchId: h.branchId, departmentId: input.departmentId } });
  return service.id;
}

/** An item with one batch in a store. */
export async function makeStock(h: TestHospital, input: { quantity?: number; mrp?: number; expiry?: Date | null; storeId?: string; item?: Record<string, unknown> } = {}) {
  const item = await db().item.create({ data: { code: `T-${short()}`, name: "Test medicine", genericName: `generic-${letters()}`, unit: "tablet", form: "Tablet", strength: "10 mg", ...input.item } });
  const batch = await db().itemBatch.create({ data: { itemId: item.id, batchNumber: short(), expiry: input.expiry === undefined ? new Date("2030-01-01") : input.expiry, mrp: input.mrp ?? 10, unitCost: 5 } });
  if (input.quantity !== 0) await db().stockMovement.create({ data: { storeId: input.storeId ?? h.stores.pharmacy.id, batchId: batch.id, kind: "OPENING", quantity: input.quantity ?? 10, sourceType: "test", sourceId: randomUUID() } });
  return { itemId: item.id, batchId: batch.id };
}

export const stockOf = async (storeId: string, batchId: string) =>
  Number((await db().stockBalance.findUnique({ where: { storeId_batchId: { storeId, batchId } } }))?.quantity ?? 0);

/** Messages of the rejected promises, for races where one must win. */
export async function race<T>(...work: Promise<T>[]) {
  const results = await Promise.allSettled(work);
  return { won: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])), lost: results.flatMap((r) => (r.status === "rejected" ? [String(r.reason?.message ?? r.reason)] : [])) };
}

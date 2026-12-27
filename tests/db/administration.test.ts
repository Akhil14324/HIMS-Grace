/** What administrators change: rules, prices, fees, people, lists, roles, and loading files. */
import { beforeAll, describe, expect, it } from "vitest";

import { parseCsv } from "@/lib/csv";
import { resetRolePermissions, roleMatrix, setRolePermissions } from "@/modules/access/roles";
import { hospitalsWith, loadActor } from "@/modules/access/service";
import { browseAudit, exportAudit, firstIdAt, listAudit } from "@/modules/audit/review";
import * as medicines from "@/modules/catalogue/medicines";
import { browseServices, updateServiceBilling } from "@/modules/catalogue/service";
import * as tests from "@/modules/catalogue/tests";
import * as beds from "@/modules/organization/beds";
import * as admin from "@/modules/pricing/admin";
import { runImport } from "@/modules/pricing/import";
import * as payers from "@/modules/pricing/payers";
import { feeOf, pricesOf } from "@/modules/pricing/service";
import { letterheadOf } from "@/modules/printing/service";
import { resetSetting, saveSetting, settingHistory, settingsAt } from "@/modules/settings/service";
import * as templates from "@/modules/settings/templates";
import * as users from "@/modules/users/service";

import { syncRoles } from "../../scripts/lib/sync-roles";
import { PrismaClient } from "../../src/generated/prisma/client";
import { createAdapter } from "../../src/server/db/adapter";
import { db, letters, makeHospital, makeService, makeStock, race, short, superAdmin, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
beforeAll(async () => { h = await makeHospital(); other = await makeHospital(); }, 180_000);

const DENIED = /permission/;
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const now = async (serviceId: string, at?: Date) => {
  const price = (await pricesOf({ serviceIds: [serviceId] }, { hospitalId: h.hospitalId, branchId: h.branchId, at })).get(serviceId);
  return price ? Number(price) : null;
};
const set = (thingId: string, amount: string, over: Partial<Parameters<typeof admin.setPrice>[1]> = {}, who = h.billingHead) =>
  admin.setPrice(who, { listId: h.priceListId, branchId: "", thingId, amount, from: "", ...over });

describe("settings screen", () => {
  it("shows the value in force, where it comes from, who set it and what is planned", async () => {
    const place = { hospitalId: h.hospitalId };
    const view = async (at: { hospitalId?: string; branchId?: string }) => (await settingsAt(h.admin, at)).find((s) => s.key === "billing.followUpVisits")!;
    expect(await view(place)).toMatchObject({ value: 1, origin: "default", changedBy: null });
    await saveSetting(h.admin, "billing.followUpVisits", place, "3");
    await saveSetting(h.admin, "billing.followUpVisits", place, "5", new Date(Date.now() + 86_400_000));
    expect(await view({ branchId: h.branchId })).toMatchObject({ value: 3, origin: "hospital", next: null });
    expect((await view(place)).next?.value).toBe(5);
    expect((await view(place)).changedBy).toBeTruthy();
    expect(await settingHistory(h.admin, "billing.followUpVisits", place)).toHaveLength(2);
    await resetSetting(h.admin, "billing.followUpVisits", place);
    expect((await view(place)).value).toBe(1);
  });

  it("refuses values that mean nothing, other hospitals, and installation rules", async () => {
    await expect(saveSetting(h.admin, "registration.required", { hospitalId: h.hospitalId }, "shoeSize")).rejects.toThrow(/not one of/);
    await expect(saveSetting(h.admin, "beds.dayStartsAt", { hospitalId: h.hospitalId }, "25:00")).rejects.toThrow(/11:00/);
    await expect(settingsAt(h.admin, { hospitalId: other.hospitalId })).rejects.toThrow(DENIED);
    await expect(settingsAt(h.admin, {})).rejects.toThrow(DENIED);
    await expect(saveSetting(h.admin, "security.idleMinutes", {}, "5")).rejects.toThrow(DENIED);
    await expect(settingsAt(h.billingHead, { hospitalId: h.hospitalId })).rejects.toThrow(DENIED);
  });
});

describe("prices", () => {
  it("ends the old price, plans a later one, and takes it back", async () => {
    const id = await makeService(h, { price: 100 });
    await set(id, "120");
    expect(await now(id)).toBe(120);
    await set(id, "150", { from: day(10) });
    await set(id, "130"); // Lasts until the planned one.
    const rows = await db().price.findMany({ where: { serviceId: id } });
    expect(await now(id)).toBe(130);
    expect(await now(id, new Date(Date.now() + 11 * 86_400_000))).toBe(150);
    await set(id, "160", { from: day(10) }); // Same day: replaces the plan.
    expect(await now(id, new Date(Date.now() + 11 * 86_400_000))).toBe(160);
    const planned = await db().price.findFirstOrThrow({ where: { serviceId: id, amount: 160 } });
    await admin.endPrice(h.billingHead, planned.id);
    expect(await now(id, new Date(Date.now() + 11 * 86_400_000))).toBe(130);
    expect(rows.length).toBe(4);
    await expect(set(id, "130")).rejects.toThrow(/already the price/);
    await expect(set(id, "1", { from: "2020-01-01" })).rejects.toThrow(/later date/);
    const history = await admin.priceHistory(h.billingHead, h.priceListId, id);
    expect(history.filter((r) => r.withdrawn)).toHaveLength(2);
    await admin.endPrice(h.billingHead, (await db().price.findFirstOrThrow({ where: { serviceId: id, amount: 130 } })).id);
    expect(await now(id)).toBeNull();
  });

  it("lets a Billing Head price their own hospital only, and cashiers nothing", async () => {
    const id = await makeService(h, { price: 100 });
    expect((await hospitalsWith(h.billingHead, "price", "update")).map((x) => x.id)).toEqual([h.hospitalId]);
    await expect(set(id, "1", { listId: other.priceListId })).rejects.toThrow(DENIED);
    await expect(set(id, "1", { branchId: other.branchId })).rejects.toThrow(/not in this hospital/);
    await expect(set(id, "1", {}, h.cashier)).rejects.toThrow(DENIED);
    await expect(admin.browsePrices(h.desk, { listId: h.priceListId })).rejects.toThrow(DENIED);
    expect(await now(id)).toBe(100);
  });

  it("two people at once leave one price in force", async () => {
    const id = await makeService(h, { price: 100 });
    const { lost } = await race(set(id, "110"), set(id, "120", {}, h.admin), set(id, "120"));
    expect(lost.every((m) => /already the price/.test(m))).toBe(true);
    expect(await db().price.count({ where: { serviceId: id, effectiveTo: null } })).toBe(1);
  });

  it("copies a list with a percentage, finds services without a price, and protects the standard list", async () => {
    const priced = await makeService(h, { name: `Copy ${letters()}`, price: 101 });
    const list = await admin.createPriceList(h.billingHead, { hospitalId: h.hospitalId, code: `L${short()}`, name: "Copied" });
    const copy = (percent: string, over = {}) => admin.copyPrices(h.billingHead, { sourceId: h.priceListId, targetId: list.id, percent, from: "", rounded: true, ...over });
    expect(await copy("10")).toBeGreaterThan(0);
    expect(Number((await db().price.findFirstOrThrow({ where: { priceListId: list.id, serviceId: priced } })).amount)).toBe(111);
    expect(await copy("10")).toBe(0);
    await expect(copy("0", { targetId: h.priceListId })).rejects.toThrow(/different list/);
    await expect(copy("5", { targetId: other.priceListId })).rejects.toThrow(DENIED);
    const name = `Unpriced ${letters()}`;
    await makeService(h, { name });
    expect(await admin.browsePrices(h.billingHead, { listId: h.priceListId, q: name, missing: true })).toMatchObject({ total: 1 });
    await expect(admin.updatePriceList(h.admin, h.priceListId, { name: "Standard", isActive: false })).rejects.toThrow(/stays on/);
  });
});

describe("doctors' fees", () => {
  it("changes fee and share together and keeps the history", async () => {
    const fee = (amount: string, share: string, over = {}) => admin.setFees(h.billingHead, { listId: h.priceListId, branchId: h.branchId, doctorId: h.doctor.userId, from: "", fees: [{ kind: "FIRST", amount, share }, { kind: "CROSS", amount: "", share: "" }], ...over });
    await fee("500", "40");
    await fee("500", "50");
    expect(await feeOf(h.doctor.userId, "FIRST", { hospitalId: h.hospitalId, branchId: h.branchId })).toMatchObject({ amount: expect.objectContaining({}), sharePercent: expect.objectContaining({}) });
    expect((await admin.feeHistory(h.billingHead, { listId: h.priceListId, branchId: h.branchId, doctorId: h.doctor.userId })).map((r) => Number(r.sharePercent))).toEqual([50, 40]);
    await expect(fee("500", "50")).rejects.toThrow(/Nothing was changed/);
    await expect(fee("500", "120")).rejects.toThrow(/0 to 100/);
    await expect(fee("1", "1", { doctorId: h.nurse.userId })).rejects.toThrow(/does not work/);
    const { rows } = await admin.browseFees(h.billingHead, { listId: h.priceListId, branchId: h.branchId });
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([h.doctor.userId, h.surgeon.userId]));
  });
});

describe("payers, packages and limits", () => {
  const input = { name: "Test payer", type: "INSURANCE", priceListId: "", bedTypeId: "", discount: "5", share: "80", allowsOp: true, allowsIp: true, allowsPharmacy: true, letterRequired: false };
  it("saves a payer once per version, inside the hospital", async () => {
    const p = await payers.createPayer(h.billingHead, h.hospitalId, { ...input, code: `P${short()}` });
    await payers.updatePayer(h.billingHead, p.id, { ...input, share: "90", isActive: true, version: 1 });
    await expect(payers.updatePayer(h.admin, p.id, { ...input, isActive: true, version: 1 })).rejects.toThrow(/Someone else/);
    await expect(payers.updatePayer(h.admin, p.id, { ...input, priceListId: other.priceListId, isActive: true, version: 2 })).rejects.toThrow(/of this hospital/);
    await expect(payers.createPayer(other.billingHead, h.hospitalId, { ...input, code: "X" })).rejects.toThrow(DENIED);
  });

  it("says what a package covers", async () => {
    const p = await payers.createPackage(h.billingHead, h.hospitalId, { code: `K${short()}`, name: "Test package", kind: "TESTS", days: "", countFrom: "ADMISSION" });
    const service = await db().service.findUniqueOrThrow({ where: { id: await makeService(h) } });
    const add = (over = {}) => payers.addPackageItem(h.billingHead, p.id, { code: service.code, heading: "", maxQuantity: "1", maxAmount: "", ...over });
    await add();
    await expect(add()).rejects.toThrow(/already covers/);
    await expect(add({ heading: "BED" })).rejects.toThrow(/Not both/);
    await expect(payers.removePackageItem(other.admin, (await db().packageItem.findFirstOrThrow({ where: { packageId: p.id } })).id)).rejects.toThrow(DENIED);
  });

  it("changes who may approve how much", async () => {
    const save = (mode: string, maxAmount = "") => payers.saveLimit(h.admin, { hospitalId: h.hospitalId, roleCode: "BILLING_HEAD", kind: "REFUND", mode, maxAmount, maxPercent: "" });
    const mode = async () => (await payers.listLimits(h.admin, h.hospitalId)).find((r) => r.code === "BILLING_HEAD")!.limits.find((l) => l.kind === "REFUND")!.mode;
    await save("none");
    expect(await mode()).toBe("none");
    await expect(save("limit")).rejects.toThrow(/highest amount/);
    await save("limit", "500");
    expect(await mode()).toBe("limit");
    await expect(payers.saveLimit(h.billingHead, { hospitalId: h.hospitalId, roleCode: "BILLING_HEAD", kind: "REFUND", mode: "any", maxAmount: "", maxPercent: "" })).rejects.toThrow(DENIED);
  });
});

describe("beds", () => {
  it("adds, moves and switches off a bed, but never one with a patient", async () => {
    const make = (code: string) => beds.createBed(h.admin, { branchId: h.branchId, code, locationId: h.ward.id, bedTypeId: h.bedType.id });
    const bed = await make(`N${short()}`);
    await expect(make(bed.code)).rejects.toMatchObject({ code: "P2002" });
    await beds.updateBed(h.admin, bed.id, { locationId: h.room.id, bedTypeId: h.bedType.id, isActive: false, version: 1 });
    await expect(beds.updateBed(h.admin, bed.id, { locationId: h.ward.id, bedTypeId: h.bedType.id, isActive: true, version: 1 })).rejects.toThrow(/Someone else/);
    await expect(beds.createBed(h.admin, { branchId: h.branchId, code: "Z", locationId: other.ward.id, bedTypeId: h.bedType.id })).rejects.toThrow(/of this branch/);
    await expect(beds.listBeds(other.admin, h.branchId)).rejects.toThrow(DENIED);
    const service = await db().service.findUniqueOrThrow({ where: { id: await makeService(h) } });
    await beds.setBedCharge(h.admin, h.bedType.id, service.code, true);
    expect((await beds.listBedTypes(h.admin, h.hospitalId))[0].bedTypeCharges).toHaveLength(1);
    await expect(beds.updateBedType(h.admin, h.bedType.id, { name: "General", isCritical: false, isActive: false, version: 1 })).rejects.toThrow(/still in use/);
  });
});

describe("laboratory tests and clinical lists", () => {
  it("sets up lines and ranges that do not overlap; shared lists belong to the Super Admin", async () => {
    const root = await superAdmin();
    const id = await makeService(h, { module: "laboratory", name: `Test ${letters()}` });
    const setup = { sampleType: "Blood", container: "", volume: "", instructions: "", outsideLab: "" };
    await expect(tests.saveTestSetup(h.admin, id, setup)).rejects.toThrow(DENIED);
    await tests.saveTestSetup(root, id, setup);
    const line = await tests.addTestLine(root, id, { name: "Sodium", unit: "mmol/L", kind: "NUMBER", choices: "", secondUnit: "", secondFactor: "", rank: "1" });
    const range = (over = {}) => tests.addRange(root, line.id, { sex: "", from: "", fromUnit: "years", to: "18", toUnit: "years", low: "130", high: "145", criticalLow: "120", criticalHigh: "160", textValue: "", ...over });
    const child = await range();
    await range({ from: "18", to: "" }); // Starts where the other ends.
    await expect(range({ from: "10", to: "12" })).rejects.toThrow(/already covers/);
    await expect(range({ sex: "MALE", low: "150" })).rejects.toThrow(/must go up/);
    await tests.endRange(root, child.id);
    expect((await tests.getTest(h.admin, id))!.testParameters[0].referenceRanges).toHaveLength(1);
    await expect(updateServiceBilling(h.admin, id, { billHeading: "SERVICE", taxPercent: "5", minutes: "", priceEditable: false, quantityEditable: true })).rejects.toThrow(DENIED);
    await updateServiceBilling(root, id, { billHeading: "INVESTIGATION", taxPercent: "5", minutes: "60", priceEditable: true, quantityEditable: false });
    expect(await db().service.findUniqueOrThrow({ where: { id } })).toMatchObject({ billHeading: "INVESTIGATION", defaultTurnaroundMinutes: 60, priceEditable: true });
    expect((await browseServices(h.admin, {})).rows.length).toBeLessThanOrEqual(50);
  });

  it("keeps one entry for a pair of medicines, whichever way it is typed", async () => {
    const root = await superAdmin();
    const [a, b] = [letters(), letters()];
    await medicines.addInteraction(root, { a: a.toUpperCase(), b, level: "MAJOR", note: "Test" });
    await expect(medicines.addInteraction(root, { a: b, b: a, level: "MINOR", note: "Test" })).rejects.toThrow(/already on the list/);
    expect((await medicines.browseInteractions(h.admin, a)).total).toBe(1);
    await expect(medicines.addCode(h.admin, { code: "T00", description: "x" })).rejects.toThrow(DENIED);
  });

  it("names a hospital's own doctors for a restricted medicine", async () => {
    const { itemId } = await makeStock(h, { quantity: 0, item: { isRestricted: true } });
    await medicines.setPrescriber(h.admin, { itemId, userId: h.doctor.userId, allowed: true });
    await expect(medicines.setPrescriber(h.admin, { itemId, userId: other.doctor.userId, allowed: true })).rejects.toThrow(DENIED);
    expect((await medicines.restrictedMedicines(h.admin)).items.find((i) => i.id === itemId)!.restrictedPrescribers).toHaveLength(1);
    expect((await medicines.restrictedMedicines(other.admin)).items.find((i) => i.id === itemId)!.restrictedPrescribers).toHaveLength(0);
  });
});

describe("templates", () => {
  it("numbers each version of a printed paper and prints the newest", async () => {
    const save = (footer: string, who = h.admin) => templates.savePrintTemplate(who, h.hospitalId, "receipt", { header: "", footer });
    await race(save("One"), save("Two"));
    await save("Three");
    expect((await letterheadOf(h.branchId, "receipt")).footer).toBe("Three");
    expect((await templates.listPrintTemplates(h.admin, h.hospitalId)).find((k) => k.kind === "receipt")!.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    await expect(save("Four", other.admin)).rejects.toThrow(DENIED);
  });

  it("keeps report templates", async () => {
    const input = { name: `Chest ${short()}`, serviceCode: "", content: { findings: "Clear.", other: "dropped" } };
    const t = await templates.createReportTemplate(h.admin, h.hospitalId, "RADIOLOGY_REPORT", input);
    expect(t.content).toEqual({ history: "", technique: "", findings: "Clear.", impression: "" });
    await expect(templates.createReportTemplate(h.admin, h.hospitalId, "RADIOLOGY_REPORT", { ...input, name: "Empty", content: {} })).rejects.toThrow(/at least one part/);
  });
});

describe("people", () => {
  it("changes how someone signs in, their password and a doctor's details", async () => {
    const id = h.doctor2.userId;
    const employeeId = `T-NEW-${short()}`;
    await users.updateContact(h.admin, id, { employeeId, email: "", phone: "90000 00001" });
    expect(await db().user.findUniqueOrThrow({ where: { id } })).toMatchObject({ employeeId, username: employeeId.toLowerCase(), phone: "90000 00001", emailIsPlaceholder: true });
    await expect(users.updateContact(h.admin, h.nurse.userId, { employeeId, email: "", phone: "" })).rejects.toThrow(/already in use/);
    await expect(users.updateContact(other.admin, id, { employeeId, email: "", phone: "" })).rejects.toThrow(DENIED);
    await expect(users.resetPassword(h.admin, id, "short")).rejects.toThrow(/at least 12/);
    const before = await db().account.findFirstOrThrow({ where: { userId: id } });
    await users.resetPassword(h.admin, id, "made-up-temporary-one");
    const after = await db().account.findFirstOrThrow({ where: { userId: id } });
    expect(after.password).not.toBe(before.password);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect((await db().user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(true);
    const profile = { registrationNumber: "TEST-1", qualification: "MBBS", speciality: "" };
    await users.updateDoctorProfile(h.admin, id, { ...profile, version: 0 });
    await users.updateDoctorProfile(h.admin, id, { ...profile, speciality: "Test", version: 1 });
    await expect(users.updateDoctorProfile(h.admin, id, { ...profile, version: 1 })).rejects.toThrow(/Someone else/);
  });
});

describe("role permissions", () => {
  it("changes a role at once, survives the seed, and can be put back", async () => {
    const root = await superAdmin();
    const owner = new PrismaClient({ adapter: createAdapter(process.env.TEST_DATABASE_URL!) });
    const cells = async () => (await roleMatrix(root)).find((r) => r.code === "STORE_KEEPER")!;
    try {
      const start = await cells();
      const list = Object.entries(start.cells).flatMap(([r, l]) => [...l].map((x) => `${r}:${x}`));
      await setRolePermissions(root, "STORE_KEEPER", [...list, "price:R"], start.version);
      await expect(setRolePermissions(root, "STORE_KEEPER", list, start.version)).rejects.toThrow(/Someone else/);
      expect((await loadActor(h.storeKeeper.userId)).grants.some((g) => g.resource === "price" && g.scope === "BRANCH")).toBe(true);
      await syncRoles(owner);
      expect(await cells()).toMatchObject({ changed: true, cells: { price: "R" } });
      await resetRolePermissions(root, "STORE_KEEPER", (await cells()).version);
      expect(await cells()).toMatchObject({ changed: false, cells: start.cells });
      await expect(setRolePermissions(root, "SUPER_ADMIN", ["patient:R"], 1)).rejects.toThrow(/cannot be changed/);
      await expect(roleMatrix(h.admin)).rejects.toThrow(DENIED);
    } finally {
      const now = await cells();
      if (now.changed) await resetRolePermissions(root, "STORE_KEEPER", now.version);
      await owner.$disconnect();
    }
  });
});

describe("audit log", () => {
  it("a branch role that is given the log or the staff list sees its own branch only", async () => {
    const wider = (scope: "BRANCH" | "ASSIGNED", resource: "audit-log" | "user") => ({
      ...h.desk, grants: [{ role: "RECEPTIONIST", resource, action: "read", scope, hospitalId: h.hospitalId, branchId: h.branchId, departmentId: null }],
    }) as unknown as typeof h.desk;
    const [branch, none] = [await browseAudit(wider("BRANCH", "audit-log"), {}), await browseAudit(wider("ASSIGNED", "audit-log"), {})];
    expect(branch.rows.length).toBeGreaterThan(0);
    expect(branch.rows.every((r) => r.branchId === h.branchId)).toBe(true);
    expect(none.rows).toEqual([]);
    expect(JSON.stringify(await users.listUsers(wider("BRANCH", "user")))).not.toContain(other.admin.userId);
  });

  it("filters, pages and exports within reach", async () => {
    const person = (await db().user.findUniqueOrThrow({ where: { id: h.admin.userId } })).employeeId;
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const first = await browseAudit(h.admin, { person, action: "bed", from: today, to: today });
    expect(first.rows.length).toBeGreaterThan(0);
    expect(first.rows.every((r) => r.action.startsWith("bed") && r.actor?.employeeId === person)).toBe(true);
    expect((await browseAudit(h.admin, { person, to: "2020-01-01" })).rows).toEqual([]);
    const all = await browseAudit(await superAdmin(), {});
    const older = await browseAudit(await superAdmin(), { after: all.next! });
    expect(all.rows).toHaveLength(50);
    expect(older.rows[0].id < all.rows[49].id).toBe(true);
    expect((await browseAudit(other.admin, { person })).rows).toEqual([]);
    await expect(browseAudit(h.desk, {})).rejects.toThrow(DENIED);
    const csv = parseCsv(await exportAudit(h.admin, { person, action: "bed" }));
    expect(csv[0].cells[0]).toBe("When (UTC)");
    expect((await listAudit(await superAdmin(), 5)).some((e) => e.action === "audit.exported")).toBe(true);
    expect(firstIdAt(new Date(0))).toBe("00000000-0000-7000-8000-000000000000");
  });
});

describe("loading files", () => {
  const load = (kind: string, text: string, save = true, who = h.billingHead) => runImport(who, kind, text, { listId: h.priceListId, from: "", save });
  it("saves every price or none, and says which rows are wrong", async () => {
    const [a, b] = [await makeService(h, { price: 10 }), await makeService(h)];
    const codes = await db().service.findMany({ where: { id: { in: [a, b] } } });
    const code = (id: string) => codes.find((s) => s.id === id)!.code;
    const bad = await load("prices", `code,amount\n${code(a)},20\nNOPE,5\n${code(b)},abc\n${code(a)},21`);
    expect(bad.problems.map((p) => p.line)).toEqual([3, 4, 5]);
    expect(await now(a)).toBe(10);
    const good = `\uFEFFCode,Amount,Branch_code\r\n${code(a)},"1,020.50",\r\n${code(b)},30,\r\n`;
    expect(await load("prices", good, false)).toEqual({ rows: 2, problems: [] });
    expect(await now(a)).toBe(10);
    expect(await load("prices", good)).toMatchObject({ saved: 2 });
    expect(await now(a)).toBe(1020.5);
    expect(await load("prices", good)).toMatchObject({ saved: 0 });
    expect((await load("prices", "code\nX")).problems[0].message).toMatch(/amount is missing/);
    await expect(load("prices", good, true, h.cashier)).rejects.toThrow(DENIED);
    await expect(load("prices", good, true, other.billingHead)).rejects.toThrow(DENIED);
  });

  it("loads fees, services and items", async () => {
    const root = await superAdmin();
    const doctor = await db().user.findUniqueOrThrow({ where: { id: h.surgeon.userId } });
    const branch = await db().branch.findUniqueOrThrow({ where: { id: h.branchId } });
    expect(await load("fees", `employee_id,branch_code,kind,amount,share_percent\n${doctor.employeeId},${branch.code},follow-up,250,30`)).toMatchObject({ saved: 1 });
    expect(Number((await feeOf(h.surgeon.userId, "FOLLOW_UP", { hospitalId: h.hospitalId, branchId: h.branchId }))!.amount)).toBe(250);
    const code = `T-${short()}`;
    const services = `code,name,module,category,tax_percent\n${code},Loaded (fictional),laboratory,LAB_TEST,5`;
    await expect(load("services", services)).rejects.toThrow(DENIED);
    expect(await load("services", services, true, root)).toMatchObject({ saved: 1 });
    expect(await load("services", services, true, root)).toMatchObject({ saved: 0 });
    const items = (name: string) => `code,name,unit,category,has_expiry,pack_size\n${code},${name},tablet,Test kind,yes,10`;
    expect(await load("items", items("Loaded item (fictional)"), true, root)).toMatchObject({ saved: 1 });
    expect(await load("items", items("Renamed item (fictional)"), true, root)).toMatchObject({ saved: 1 });
    expect(await db().item.findUniqueOrThrow({ where: { code }, include: { category: true } })).toMatchObject({ name: "Renamed item (fictional)", packSize: 10, category: { name: "Test kind" } });
    expect((await load("items", `code,name,unit,schedule\n${code},X,tablet,Z`, true, root)).problems[0].message).toMatch(/schedule must be/);
  });
});

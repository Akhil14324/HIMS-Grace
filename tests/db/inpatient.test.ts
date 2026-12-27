/** Admission, beds and in-patient charges against a real database. Every person is fictional. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { AccessDenied } from "@/modules/access/service";
import * as billing from "@/modules/billing/service";
import { balanceOf } from "@/modules/billing/accounts";
import { listEncounters } from "@/modules/care/service";
import * as ipd from "@/modules/inpatient/service";
import { getPatient } from "@/modules/patients/service";
import * as queue from "@/modules/queue/service";
import { saveSetting } from "@/modules/settings/service";

import { actor, db, makeHospital, makePatient, makeService, makeVisit, race, reload, short, type TestHospital } from "./support";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const yesterday = () => new Date(Date.now() - DAY);
const n = (value: { toString(): string } | null | undefined) => Number(value ?? 0);
let h: TestHospital, other: TestHospital, surgicalWard: string, icu: string, bedService: string, nursing: string, icuService: string, registration: string;

const standing = async (bedId: string) => (await ipd.getBed(h.nurse, bedId))!.standing;
async function newBed(input: { ward?: string; type?: string } = {}) {
  return db().bed.create({ data: { branchId: h.branchId, locationId: input.ward ?? h.ward.id, bedTypeId: input.type ?? h.bedType.id, code: `X-${short()}` } });
}
const form = (patientId: string, bedId: string, over: Partial<ipd.NewAdmission> = {}): ipd.NewAdmission => ({
  patientId, bedId, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, diagnosis: "Test fever", attendantName: "Test Attendant", attendantRelation: "Spouse",
  attendantPhone: "9000000000", requestKey: randomUUID(), ...over,
});
async function admitted(over: Partial<ipd.NewAdmission> = {}) {
  const [patientId, bed] = [await makePatient(h), over.bedId ? { id: over.bedId } : await newBed()];
  const made = await ipd.admit(h.desk, form(patientId, bed.id, over));
  return { ...(await db().admission.findUniqueOrThrow({ where: { id: made.id } })), bedId: bed.id };
}
const charge = (id: string, upTo: Date) => db().$transaction((tx) => ipd.chargeBedDays(tx, id, upTo), { timeout: 30_000 });
const daysOf = async (accountId: string) => (await db().charge.findMany({ where: { accountId, kind: "BED" }, orderBy: [{ occurredAt: "asc" }, { description: "asc" }] }));
/** Moves an admission in time, so that days can pass. */
async function admittedOn(at: Date, over: Partial<ipd.NewAdmission> = {}) {
  const a = await admitted(over);
  await db().bedStay.updateMany({ where: { admissionId: a.id }, data: { fromAt: at } });
  await db().accountPayer.updateMany({ where: { accountId: a.accountId }, data: { effectiveFrom: at } });
  return db().admission.update({ where: { id: a.id }, data: { admittedAt: at } });
}

beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  surgicalWard = (await db().location.create({ data: { branchId: h.branchId, code: "SW", name: "Test surgical ward", type: "WARD", departmentId: h.surg } })).id;
  const critical = await db().bedType.create({ data: { hospitalId: h.hospitalId, code: "ICU", name: "Test ICU", isCritical: true } });
  icu = critical.id;
  [bedService, nursing, icuService] = [await makeService(h, { name: "Test bed", price: 1000, category: "BED_DAY" }), await makeService(h, { name: "Test nursing", price: 400, category: "BED_DAY" }), await makeService(h, { name: "Test ICU bed", price: 6000, category: "BED_DAY" })];
  await db().bedTypeCharge.createMany({ data: [{ bedTypeId: h.bedType.id, serviceId: bedService }, { bedTypeId: h.bedType.id, serviceId: nursing }, { bedTypeId: icu, serviceId: icuService }, { bedTypeId: icu, serviceId: nursing }] });
  registration = await makeService(h, { name: "Test admission fee", price: 500, category: "WARD_SERVICE" });
  await db().service.update({ where: { id: registration }, data: { billHeading: "ADMISSION" } });
  // Prices from before the tests, so that admissions may be set in the past.
  await db().$executeRaw`UPDATE price SET "effectiveFrom" = '2020-01-01' WHERE "priceListId" = ${h.priceListId}::uuid`;
}, 120_000);

describe("advice and admission", () => {
  it("a doctor advises, the desk admits, and everything is made together", async () => {
    const v = await makeVisit(h);
    const advice = await ipd.adviseAdmission(h.doctor, { encounterId: v.encounterId, reason: "Test pneumonia", expectedDays: "3", bedTypeId: h.bedType.id, priority: "URGENT" });
    expect((await ipd.adviseAdmission(h.doctor, { encounterId: v.encounterId, reason: "Again" })).id).toBe(advice.id);
    expect((await ipd.listAdvice(h.desk, h.branchId)).find((r) => r.id === advice.id)).toMatchObject({ reason: "Test pneumonia", patient: { id: v.patientId } });
    expect((await ipd.listAdvice(h.surgeon, h.branchId)).some((r) => r.id === advice.id)).toBe(false);
    await expect(ipd.adviseAdmission(h.desk, { encounterId: v.encounterId, reason: "x" })).rejects.toThrow(AccessDenied);
    await expect(ipd.adviseAdmission(h.surgeon, { encounterId: v.encounterId, reason: "x" })).rejects.toThrow("No such encounter");

    const choices = await ipd.admissionChoices(h.desk, h.branchId, v.patientId);
    expect(choices.request?.id).toBe(advice.id);
    await billing.startCounter(h.desk, { branchId: h.branchId, counter: "Desk", openingCash: 0 }).catch(() => {});
    const bed = await newBed();
    const input = form(v.patientId, bed.id, { diagnosis: "", advance: { mode: "CASH", amount: "2000" }, estimate: { amount: "15000", details: "About 3 days" }, expectedDischargeOn: choices.expected });
    const made = await ipd.admit(h.desk, input);
    expect(made.number).toMatch(/^IP-/);
    expect(await ipd.admit(h.desk, input)).toMatchObject({ id: made.id, repeated: true });

    const a = await db().admission.findUniqueOrThrow({ where: { id: made.id }, include: { visit: { include: { encounters: true } }, bedStays: true, request: true } });
    expect(a).toMatchObject({ diagnosis: "Test pneumonia", status: "ADMITTED", mainDoctorId: h.doctor.userId, request: { status: "ADMITTED" }, visit: { type: "INPATIENT", status: "OPEN" } });
    expect(a.visit.encounters).toMatchObject([{ status: "IN_PROGRESS", providerId: h.doctor.userId, departmentId: h.gen }]);
    expect(a.bedStays).toHaveLength(1);
    expect(await standing(bed.id)).toBe("OCCUPIED");
    const balance = await balanceOf(a.accountId);
    expect([n(balance.charged), n(balance.patientPaid), n(balance.patientOwes)]).toEqual([500, 2000, -1500]);
    expect(n((await ipd.latestEstimate(h.desk, made.id))!.amount)).toBe(15000);
    // The out-patient visit is left alone.
    expect((await db().visit.findUniqueOrThrow({ where: { id: v.visitId } })).status).toBe("OPEN");
    expect(await ipd.listAdvice(h.desk, h.branchId)).not.toContainEqual(expect.objectContaining({ id: advice.id }));
    await expect(ipd.adviseAdmission(h.doctor, { encounterId: v.encounterId, reason: "Again" })).rejects.toThrow("already admitted");
  });

  it("refuses other roles, other branches, a second admission, a closed record and wrong choices, leaving nothing behind", async () => {
    const [patientId, bed] = [await makePatient(h), await newBed()];
    const input = form(patientId, bed.id);
    for (const who of [h.nurse, h.cashier, h.pharmacist, other.desk]) await expect(ipd.admit(who, input)).rejects.toThrow(AccessDenied);
    // A doctor may admit a patient in their care, and nobody else.
    await expect(ipd.admit(h.doctor, input)).rejects.toThrow(AccessDenied);
    await expect(ipd.admit(h.desk, { ...input, mainDoctorId: h.surgeon.userId })).rejects.toThrow("doctor of that department");
    await expect(ipd.admit(h.desk, { ...input, diagnosis: " " })).rejects.toThrow("provisional diagnosis");
    await expect(ipd.admit(h.desk, { ...input, attendantPhone: "abc" })).rejects.toThrow("phone");
    // Cash without an open counter undoes the whole admission.
    const desk2 = await actor("RECEPTIONIST", { branchId: h.branchId });
    await expect(ipd.admit(desk2, { ...input, advance: { mode: "CASH", amount: "100" } })).rejects.toThrow("Open your counter");
    expect(await db().visit.count({ where: { patientId } })).toBe(0);
    expect(await standing(bed.id)).toBe("VACANT");

    await ipd.admit(h.desk, input);
    await expect(ipd.admit(h.desk, form(patientId, (await newBed()).id))).rejects.toThrow("already admitted");
    const gone = await makePatient(h);
    await db().patient.update({ where: { id: gone }, data: { status: "DECEASED" } });
    await expect(ipd.admit(h.desk, form(gone, (await newBed()).id))).rejects.toThrow("deceased");
  });

  it("a doctor admits their own patient, who may be an emergency", async () => {
    const v = await makeVisit(h, { type: "EMERGENCY" });
    const made = await ipd.admit(h.doctor, form(v.patientId, (await newBed()).id, { kind: "EMERGENCY" }));
    expect(made.repeated).toBe(false);
  });

  it("two people at once get one bed and one admission", async () => {
    const bed = await newBed();
    const [p1, p2] = [await makePatient(h), await makePatient(h)];
    const forBed = await race(ipd.admit(h.desk, form(p1, bed.id)), ipd.admit(h.desk, form(p2, bed.id)));
    expect([forBed.won.length, forBed.lost]).toEqual([1, [ipd.TAKEN]]);
    const p3 = await makePatient(h);
    const forPatient = await race(ipd.admit(h.desk, form(p3, (await newBed()).id)), ipd.admit(h.desk, form(p3, (await newBed()).id)));
    expect(forPatient.won).toHaveLength(1);
    expect(forPatient.lost[0]).toContain("already admitted");
    const p4 = await makePatient(h), input = form(p4, (await newBed()).id);
    const twice = await race(ipd.admit(h.desk, input), ipd.admit(h.desk, input));
    expect(new Set(twice.won.map((w) => w.id)).size).toBe(1);
    expect(twice.lost).toEqual([]);
  });

  it("the database itself refuses two patients in one bed", async () => {
    const [a, b] = [await admitted(), await admitted()];
    await expect(db().bedStay.create({ data: { admissionId: a.id, bedId: b.bedId, fromAt: new Date() } })).rejects.toThrow(/bed_stay_one/);
  });

  it("an admitted patient's encounter and visit end only with the discharge", async () => {
    const a = await admitted();
    await expect(queue.completeConsultation(h.doctor, a.encounterId!, true)).rejects.toThrow("ends with the discharge");
    await expect(queue.takeOverEncounter(h.doctor2, a.encounterId!, "Test")).rejects.toThrow("on the admission");
    expect((await db().visit.findUniqueOrThrow({ where: { id: a.visitId } })).status).toBe("OPEN");
  });

  it("advice can be cancelled once, by the desk or a doctor who has the patient", async () => {
    const v = await makeVisit(h);
    const advice = await ipd.adviseAdmission(h.doctor, { encounterId: v.encounterId, reason: "Test" });
    await expect(ipd.cancelAdvice(h.surgeon, advice.id, { reason: "Test", version: 1 })).rejects.toThrow("No such advice");
    const { won, lost } = await race(ipd.cancelAdvice(h.desk, advice.id, { reason: "Patient declined", version: 1 }), ipd.cancelAdvice(h.doctor, advice.id, { reason: "Better", version: 1 }));
    expect([won.length, lost.length]).toEqual([1, 1]);
  });
});

describe("the bed board", () => {
  it("shows every bed, and names only patients the role opens", async () => {
    const a = await admitted();
    const find = async (who: typeof h.desk) => (await ipd.bedBoard(who, { branchId: h.branchId })).beds.find((b) => b.id === a.bedId)!;
    expect((await find(h.desk)).stay).toMatchObject({ admissionId: a.id, patient: { id: a.patientId } });
    expect((await find(h.nurse)).stay?.patient.id).toBe(a.patientId);
    expect(await find(h.surgeon)).toMatchObject({ standing: "OCCUPIED", stay: null });
    const board = await ipd.bedBoard(h.desk, { branchId: h.branchId, wardId: h.ward.id });
    expect(Object.values(board.counts).reduce((x, y) => x + y)).toBe(board.beds.length);
    await expect(ipd.bedBoard(other.desk, { branchId: h.branchId })).rejects.toThrow("one of your branches");
    await expect(ipd.bedBoard(h.storeKeeper, { branchId: h.branchId })).rejects.toThrow(AccessDenied);
    expect(await ipd.getAdmission(h.surgeon, a.id)).toBeNull();
    expect(await ipd.getAdmission(other.desk, a.id)).toBeNull();
    expect((await ipd.getAdmission(h.nurse, a.id))?.number).toBe(a.number);
  });

  it("a vacant bed can be reserved, taken out of use and made ready", async () => {
    const bed = await newBed(), patientId = await makePatient(h);
    await expect(ipd.reserveBed(h.cashier, bed.id, { patientId, hours: 4, version: 1 })).rejects.toThrow(AccessDenied);
    await ipd.reserveBed(h.desk, bed.id, { patientId, hours: 4, version: 1 });
    expect(await standing(bed.id)).toBe("RESERVED");
    await expect(ipd.reserveBed(h.desk, bed.id, { patientId: await makePatient(h), hours: 4, version: 2 })).rejects.toThrow("already reserved");
    await expect(ipd.admit(h.desk, form(await makePatient(h), bed.id))).rejects.toThrow("reserved for someone else");
    await ipd.liftReservation(h.desk, bed.id, 2);
    await ipd.reserveBed(h.desk, bed.id, { patientId, hours: 4, version: 3 });
    await ipd.admit(h.desk, form(patientId, bed.id));
    await expect(ipd.setBedState(h.nurse, bed.id, "OUT_OF_USE", 5)).rejects.toThrow("has a patient in it");

    const spare = await newBed();
    await expect(ipd.setBedState(h.desk, spare.id, "OUT_OF_USE", 1)).rejects.toThrow(AccessDenied);
    await expect(ipd.setBedState(h.theatreNurse, spare.id, "OUT_OF_USE", 1)).rejects.toThrow(AccessDenied);
    const { won, lost } = await race(ipd.setBedState(h.nurse, spare.id, "OUT_OF_USE", 1), ipd.setBedState(h.admin, spare.id, "CLEANING", 1));
    expect([won.length, lost.length]).toEqual([1, 1]);
    await ipd.setBedState(h.nurse, spare.id, "READY", 2);
    expect(await standing(spare.id)).toBe("VACANT");
  });
});

describe("changes during a stay", () => {
  it("moving ends one stay as the next begins, and the new ward's nurses join the care", async () => {
    const a = await admitted();
    expect(await getPatient(h.theatreNurse, a.patientId)).toBeNull();
    const to = await newBed({ ward: surgicalWard });
    await expect(ipd.transferBed(h.desk, a.id, { bedId: to.id, reason: "x", version: 1 })).rejects.toThrow(AccessDenied);
    await expect(ipd.transferBed(h.surgeon, a.id, { bedId: to.id, reason: "x", version: 1 })).rejects.toThrow("No such admission");
    await ipd.transferBed(h.nurse, a.id, { bedId: to.id, reason: "Test move", version: 1 });
    const stays = await db().bedStay.findMany({ where: { admissionId: a.id }, orderBy: { fromAt: "asc" } });
    expect(stays).toHaveLength(2);
    expect(stays[0].toAt).toEqual(stays[1].fromAt);
    expect(await standing(a.bedId)).toBe("CLEANING");
    expect((await getPatient(h.theatreNurse, a.patientId))?.id).toBe(a.patientId);
    await expect(ipd.transferBed(h.nurse, a.id, { bedId: a.bedId, reason: "Back", version: 2 })).rejects.toThrow("still being cleaned");
    await ipd.setBedState(h.nurse, a.bedId, "READY", 3);
    await expect(ipd.transferBed(h.nurse, a.id, { bedId: a.bedId, reason: "Back", version: 1 })).rejects.toThrow("Someone else changed");
    expect((await ipd.admissionHistory(h.nurse, a.id)).map((e) => e.text)).toContainEqual(expect.stringContaining("Moved from bed"));
  });

  it("two patients cannot be moved into the same bed at once", async () => {
    const [a, b, to] = [await admitted(), await admitted(), await newBed()];
    const { won, lost } = await race(ipd.transferBed(h.nurse, a.id, { bedId: to.id, reason: "x", version: 1 }), ipd.transferBed(h.nurse2, b.id, { bedId: to.id, reason: "x", version: 1 }));
    expect([won.length, lost]).toEqual([1, [ipd.TAKEN]]);
    // The one who lost is still in the old bed.
    expect(await db().bedStay.count({ where: { admissionId: { in: [a.id, b.id] }, toAt: null } })).toBe(2);
  });

  it("a new doctor gets the patient, and those before keep them", async () => {
    const a = await admitted();
    expect(await getPatient(h.surgeon, a.patientId)).toBeNull();
    await ipd.changeDoctors(h.doctor, a.id, { main: `${h.gen}:${h.doctor.userId}`, second: `${h.surg}:${h.surgeon.userId}`, reason: "Needs surgery", version: 1 });
    expect((await getPatient(await reload(h.surgeon), a.patientId))?.id).toBe(a.patientId);
    await ipd.changeDoctors(h.surgeon, a.id, { main: `${h.surg}:${h.surgeon.userId}`, reason: "Surgical patient", version: 2 });
    const now = await db().admission.findUniqueOrThrow({ where: { id: a.id } });
    expect(now).toMatchObject({ mainDoctorId: h.surgeon.userId, secondDoctorId: null, departmentId: h.surg });
    expect(await db().encounter.findUniqueOrThrow({ where: { id: now.encounterId! } })).toMatchObject({ departmentId: h.surg, providerId: h.surgeon.userId, status: "IN_PROGRESS" });
    expect((await listEncounters(h.doctor, a.patientId)).length).toBe(2);
    await ipd.changeDoctors(h.surgeon, a.id, { main: `${h.gen}:${h.doctor2.userId}`, reason: "Back to medicine", version: 3 });
    const encounters = await db().encounter.findMany({ where: { visitId: a.visitId } });
    expect(encounters).toHaveLength(2);
    expect(encounters.find((e) => e.departmentId === h.gen)?.providerId).toBe(h.doctor2.userId);
    await expect(ipd.changeDoctors(h.doctor2, a.id, { main: `${h.gen}:${h.doctor2.userId}`, reason: "x", version: 4 })).rejects.toThrow("Nothing was changed");
  });

  it("the payer changes from now on, and must pay for in-patients", async () => {
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test payer", type: "COMPANY", payerSharePercent: 100, bedTypeId: h.bedType.id } });
    const opOnly = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "OP payer", type: "COMPANY", allowsIp: false } });
    const a = await admitted();
    await expect(ipd.changeAdmissionPayer(h.nurse, a.id, { payerId: payer.id })).rejects.toThrow(AccessDenied);
    await expect(ipd.changeAdmissionPayer(h.billing, a.id, { payerId: opOnly.id })).rejects.toThrow("in-patients");
    await expect(ipd.admit(h.desk, form(await makePatient(h), (await newBed()).id, { payerId: opOnly.id }))).rejects.toThrow("in-patients");
    await ipd.changeAdmissionPayer(h.billing, a.id, { payerId: payer.id });
    expect((await ipd.getAdmission(h.desk, a.id))?.payer?.id).toBe(payer.id);
    const { above } = await ipd.transferBed(h.nurse, a.id, { bedId: (await newBed({ type: icu })).id, reason: "Worse", version: 1 });
    expect(above).toBe(true);
  });
});

describe("bed days", () => {
  const start = new Date("2026-03-10T04:30:00.000Z"); // 10:00 in India

  it("every 24 hours begun counts in full, once, however often it is asked", async () => {
    const a = await admittedOn(start);
    const count = async (upTo: Date) => { await charge(a.id, upTo); return (await daysOf(a.accountId)).length / 2; };
    expect(await count(new Date(start.getTime() - 1))).toBe(0);
    expect(await count(start)).toBe(1);
    expect(await count(new Date(start.getTime() + 5 * HOUR))).toBe(1);
    expect(await count(new Date(start.getTime() + DAY))).toBe(1);
    expect(await count(new Date(start.getTime() + DAY + 1))).toBe(2);
    expect(await count(new Date(start.getTime() + 3 * DAY - 1))).toBe(3);
    expect(await count(new Date(start.getTime() + DAY))).toBe(3);
    const rows = await daysOf(a.accountId);
    expect(rows[0]).toMatchObject({ kind: "BED", heading: "BED", sourceType: "bed_stay", occurredAt: start });
    expect(n((await balanceOf(a.accountId)).charged)).toBe(500 + 3 * 1400);
  });

  it("a move bills each day to the bed held when it began, and never twice", async () => {
    const a = await admittedOn(start);
    const to = await newBed({ type: icu });
    const moved = new Date(start.getTime() + 30 * HOUR);
    await charge(a.id, new Date(moved.getTime() - 1)); // Days 1 and 2, before the move.
    await db().bedStay.updateMany({ where: { admissionId: a.id }, data: { toAt: moved } });
    await db().bedStay.create({ data: { admissionId: a.id, bedId: to.id, fromAt: moved } });
    await charge(a.id, new Date(start.getTime() + 40 * HOUR));
    expect((await daysOf(a.accountId)).length).toBe(4);
    await charge(a.id, new Date(start.getTime() + 49 * HOUR));
    const rows = await daysOf(a.accountId);
    expect(rows.map((r) => r.description)).toEqual(["Test bed, day 1", "Test nursing, day 1", "Test bed, day 2", "Test nursing, day 2", "Test ICU bed, day 3", "Test nursing, day 3"]);
  });

  it("a day charged to one stay stays there, even if the stay's times are put right afterwards", async () => {
    const a = await admittedOn(start);
    await charge(a.id, start);
    const to = await newBed({ type: icu });
    await db().bedStay.updateMany({ where: { admissionId: a.id }, data: { toAt: start } });
    await db().bedStay.create({ data: { admissionId: a.id, bedId: to.id, fromAt: start } });
    await charge(a.id, new Date(start.getTime() + HOUR));
    expect((await daysOf(a.accountId)).map((r) => r.description)).toEqual(["Test bed, day 1", "Test nursing, day 1"]);
  });

  it("several workers at once, and a move meanwhile, charge each day once", async () => {
    const a = await admittedOn(new Date(Date.now() - 2.5 * DAY));
    const to = await newBed({ type: icu });
    const all = await race<unknown>(charge(a.id, new Date()), charge(a.id, new Date()), ipd.transferBed(h.nurse, a.id, { bedId: to.id, reason: "Test", version: 1 }), charge(a.id, new Date()), ipd.runningBill(h.billing, a.id));
    expect(all.lost).toEqual([]);
    await charge(a.id, new Date());
    const rows = await daysOf(a.accountId);
    expect(rows.map((r) => r.description)).toEqual([1, 2, 3].flatMap((d) => [`Test bed, day ${d}`, `Test nursing, day ${d}`]));
  });

  it("stops at the discharge, and does not charge a reversed day again", async () => {
    const a = await admittedOn(start);
    await charge(a.id, start);
    const [first] = await daysOf(a.accountId);
    const { reverseCharge } = await import("@/modules/billing/accounts");
    await db().$transaction((tx) => reverseCharge(tx, h.billing.userId, first.id, { reason: "Test", source: { type: "test", id: first.id } }));
    const out = new Date(start.getTime() + 26 * HOUR);
    await db().admission.update({ where: { id: a.id }, data: { status: "DISCHARGED", dischargedAt: out, outcome: "IMPROVED" } });
    await charge(a.id, new Date(start.getTime() + 10 * DAY));
    const rows = await daysOf(a.accountId);
    expect(rows.filter((r) => !r.reversesId)).toHaveLength(4);
    expect(rows.filter((r) => r.reversesId)).toHaveLength(1);
  });

  it("each day has the payer and price of the moment it began", async () => {
    const list = await db().priceList.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test company prices" } });
    await db().price.create({ data: { priceListId: list.id, serviceId: bedService, amount: 800, effectiveFrom: new Date("2020-01-01") } });
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test company", type: "COMPANY", payerSharePercent: 50, priceListId: list.id } });
    const a = await admittedOn(start);
    await db().accountPayer.create({ data: { accountId: a.accountId, payerId: payer.id, effectiveFrom: new Date(start.getTime() + 30 * HOUR) } });
    await charge(a.id, new Date(start.getTime() + 50 * HOUR));
    const beds = (await daysOf(a.accountId)).filter((r) => r.serviceId === bedService);
    expect(beds.map((r) => [n(r.total), n(r.payerAmount)])).toEqual([[1000, 0], [1000, 0], [800, 400]]);
  });

  it("a payer named at admission pays from the first day", async () => {
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test insurer", type: "INSURANCE", payerSharePercent: 80 } });
    const a = await admitted({ payerId: payer.id });
    await charge(a.id, new Date());
    expect((await daysOf(a.accountId)).every((r) => r.payerId === payer.id)).toBe(true);
    expect(n((await balanceOf(a.accountId)).payerCharged)).toBe((500 + 1400) * 0.8);
  });

  it("a service without a price is named, and charged once it has one", async () => {
    const free = await makeService(h, { name: "Test unpriced", category: "BED_DAY" });
    const type = await db().bedType.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test unpriced type" } });
    await db().bedTypeCharge.create({ data: { bedTypeId: type.id, serviceId: free } });
    const a = await admitted({ bedId: (await newBed({ type: type.id })).id });
    expect(await charge(a.id, new Date())).toEqual({ posted: 0, unpriced: ["Test unpriced"] });
    await db().price.create({ data: { priceListId: h.priceListId, serviceId: free, amount: 50, effectiveFrom: yesterday() } });
    expect((await charge(a.id, new Date())).posted).toBe(1);
  });

  it("with a fixed time, the first day ends at that time where the hospital is, whatever rule comes later", async () => {
    const f = await makeHospital();
    const service = await makeService(f, { name: "Test fixed bed", price: 100, category: "BED_DAY" });
    await db().bedTypeCharge.create({ data: { bedTypeId: f.bedType.id, serviceId: service } });
    await saveSetting(f.admin, "beds.dayRule", { branchId: f.branchId }, "FIXED_TIME");
    await saveSetting(f.admin, "beds.dayStartsAt", { branchId: f.branchId }, "11:00");
    const made = await ipd.admit(f.desk, { ...form(await makePatient(f), f.beds[0].id), departmentId: f.gen, mainDoctorId: f.doctor.userId });
    const a = await db().admission.findUniqueOrThrow({ where: { id: made.id } });
    // The next 11:00 in India after the admission.
    const boundary = new Date(a.admittedAt); boundary.setUTCHours(5, 30, 0, 0);
    while (boundary <= a.admittedAt) boundary.setUTCDate(boundary.getUTCDate() + 1);
    const days = async (at: number) => { await charge(a.id, new Date(at)); return (await daysOf(a.accountId)).length; };
    expect(await days(boundary.getTime())).toBe(1);
    expect(await days(boundary.getTime() + 1)).toBe(2);
    await saveSetting(f.admin, "beds.dayRule", { branchId: f.branchId }, "24_HOURS");
    expect(await days(boundary.getTime() + DAY)).toBe(2);
    expect(await days(boundary.getTime() + DAY + 1)).toBe(3);
  });

  it("the worker charges every open admission and goes on after a failure", async () => {
    const [a, closed] = [await admitted(), await admitted()];
    await db().patientAccount.update({ where: { id: closed.accountId }, data: { status: "CLOSED" } });
    const result = await ipd.chargeAllBedDays();
    expect(result.failed).toEqual([]);
    expect(await daysOf(a.accountId)).toHaveLength(2);
    expect(await daysOf(closed.accountId)).toHaveLength(0);
  }, 60_000);
});

describe("ward charges and the running bill", () => {
  it("a ward service is charged by quantity, once, and can be taken back before billing", async () => {
    const oxygen = await makeService(h, { name: "Test oxygen", price: 80, category: "WARD_SERVICE" });
    const a = await admitted(), key = randomUUID();
    const input = { serviceId: oxygen, quantity: "2.5", key };
    await expect(ipd.giveWardService(h.desk, a.id, input)).rejects.toThrow(AccessDenied);
    await expect(ipd.giveWardService(h.theatreNurse, a.id, input)).rejects.toThrow("No such admission");
    await expect(ipd.giveWardService(h.nurse, a.id, { ...input, quantity: "0" })).rejects.toThrow("Quantity");
    await expect(ipd.giveWardService(h.nurse, a.id, { ...input, serviceId: registration })).rejects.toThrow("ward service");
    const { won } = await race(ipd.giveWardService(h.nurse, a.id, input), ipd.giveWardService(h.nurse, a.id, input));
    expect(new Set(won.map((c) => c.id)).size).toBe(1);
    expect(n(won[0].total)).toBe(200);
    const b = await admitted();
    await expect(ipd.giveWardService(h.nurse, b.id, input)).rejects.toThrow("Reload");
    const { won: undone, lost } = await race(ipd.cancelWardCharge(h.nurse, a.id, { chargeId: won[0].id, reason: "Wrong patient" }), ipd.cancelWardCharge(h.nurse2, a.id, { chargeId: won[0].id, reason: "Wrong patient" }));
    expect([undone.length, lost]).toEqual([1, ["This was already taken back."]]);
    expect(n((await balanceOf(a.accountId)).charged)).toBe(500);
    await expect(ipd.cancelWardCharge(h.nurse, b.id, { chargeId: won[0].id, reason: "x" })).rejects.toThrow("No such entry");
  });

  it("a doctor's visit is charged at that doctor's fee, with the share", async () => {
    await db().doctorFee.createMany({ data: [
      { doctorId: h.doctor.userId, branchId: h.branchId, priceListId: h.priceListId, kind: "INPATIENT", amount: 400, sharePercent: 60, effectiveFrom: yesterday() },
      { doctorId: h.surgeon.userId, branchId: h.branchId, priceListId: h.priceListId, kind: "CROSS", amount: 900, sharePercent: 50, effectiveFrom: yesterday() },
    ] });
    const a = await admitted(), { today } = await ipd.visitChoices(h.nurse, a.id);
    const mine = { doctor: `${h.gen}:${h.doctor.userId}`, kind: "INPATIENT", date: today, key: randomUUID() };
    const first = await ipd.recordDoctorVisit(h.nurse, a.id, mine);
    expect(first).toMatchObject({ heading: "CONSULTATION", doctorId: h.doctor.userId });
    expect([n(first.total), n(first.doctorShare)]).toEqual([400, 240]);
    expect((await ipd.recordDoctorVisit(h.nurse, a.id, mine)).id).toBe(first.id);
    await expect(ipd.recordDoctorVisit(h.nurse, a.id, { ...mine, key: randomUUID() })).rejects.toThrow("already has a visit");
    await ipd.recordDoctorVisit(h.nurse, a.id, { ...mine, key: randomUUID(), again: true });
    const cross = await ipd.recordDoctorVisit(h.doctor, a.id, { doctor: `${h.surg}:${h.surgeon.userId}`, kind: "CROSS", date: today, key: randomUUID() });
    expect(cross.heading).toBe("CROSS_CONSULTATION");
    await expect(ipd.recordDoctorVisit(h.nurse, a.id, { ...mine, doctor: `${h.gen}:${h.doctor2.userId}`, key: randomUUID() })).rejects.toThrow("no fee");
    await expect(ipd.recordDoctorVisit(h.nurse, a.id, { ...mine, date: "2020-01-01", key: randomUUID() })).rejects.toThrow("day of this stay");
    expect(await ipd.wardEntries(h.nurse, a.id, "doctor_visit")).toHaveLength(3);
  });

  it("tests are ordered from the admission; a nurse names the doctor who asked", async () => {
    const test = await makeService(h, { name: "Test blood count", price: 300, departmentId: h.lab, module: "laboratory" });
    const a = await admitted();
    const order = { serviceId: test, priority: "ROUTINE", note: "", orderedById: "", key: randomUUID() };
    await expect(ipd.orderService(h.nurse, a.id, order)).rejects.toThrow("doctor who asked");
    const made = await ipd.orderService(h.nurse, a.id, { ...order, orderedById: h.doctor.userId });
    expect(await db().serviceRequest.findUniqueOrThrow({ where: { id: made.id } })).toMatchObject({ orderedById: h.doctor.userId, visitId: a.visitId, status: "ROUTED" });
    expect(n((await balanceOf(a.accountId)).charged)).toBe(800);
  });

  it("billing roles see amounts and the balance; nurses see items; opening it adds bed days", async () => {
    const a = await admitted();
    expect((await ipd.runningBill(h.nurse, a.id)).headings.map((x) => x.heading)).toEqual(["ADMISSION"]);
    const bill = await ipd.runningBill(h.cashier, a.id);
    expect(bill.headings.map((x) => [x.heading, n(x.total)])).toEqual([["ADMISSION", 500], ["BED", 1400]]);
    expect(n(bill.balance!.patientOwes)).toBe(1900);
    const nurses = await ipd.runningBill(h.nurse, a.id);
    expect(nurses.balance).toBeNull();
    expect(nurses.payments).toEqual([]);
    expect(nurses.headings.every((x) => x.total === null && x.lines.every((l) => l.amounts === null))).toBe(true);
    expect((await ipd.runningBill(h.doctor, a.id)).showAmounts).toBe(true);
    expect(await ipd.admissionBalance(h.nurse, a.id)).toBeNull();
    await expect(ipd.runningBill(other.billing, a.id)).rejects.toThrow("No such admission");

    await expect(ipd.limitCredit(h.cashier, a.id, { amount: "1000", version: 1 })).rejects.toThrow(AccessDenied);
    await expect(ipd.limitCredit(h.billingHead, a.id, { amount: "60000", version: 1 })).rejects.toThrow("approval limit");
    await ipd.limitCredit(h.billingHead, a.id, { amount: "1000", version: 1 });
    expect((await ipd.runningBill(h.billing, a.id)).overLimit).toBe(true);
    await billing.startCounter(h.cashier, { branchId: h.branchId, counter: "1", openingCash: 0 });
    const pay = { tender: { mode: "CASH", amount: "1500" }, key: randomUUID() };
    await ipd.payAdvance(h.cashier, a.id, pay);
    await ipd.payAdvance(h.cashier, a.id, pay);
    const after = await ipd.runningBill(h.billing, a.id);
    expect([after.payments.length, n(after.balance!.patientOwes), after.overLimit]).toEqual([1, 400, false]);
    await expect(ipd.payAdvance(h.nurse, a.id, { ...pay, key: randomUUID() })).rejects.toThrow(AccessDenied);
    await ipd.addEstimate(h.billing, a.id, { amount: "20000", details: "Longer stay" });
    await expect(ipd.addEstimate(h.nurse, a.id, { amount: "20000", details: "" })).rejects.toThrow(AccessDenied);
  });
});

describe("emergency", () => {
  const input = { injuries: "Test wound", broughtBy: "Test friend", policeStation: "", policeNumber: "", informedDate: "", informedTime: "", version: 0 };

  it("lists today's emergencies, most urgent first, with names only for those in care", async () => {
    const [calm, urgent] = [await makeVisit(h, { type: "EMERGENCY" }), await makeVisit(h, { type: "EMERGENCY" })];
    const entry = await db().queueEntry.findFirstOrThrow({ where: { visitId: urgent.visitId } });
    await queue.setPriority(h.nurse, entry.id, "EMERGENCY", entry.version);
    const rows = await ipd.emergencyList(h.nurse, { id: h.branchId, timezone: "Asia/Kolkata" });
    const at = (id: string) => rows.findIndex((r) => r.id === id);
    expect(at(urgent.visitId)).toBeLessThan(at(calm.visitId));
    expect(rows[at(urgent.visitId)]).toMatchObject({ triaged: true, mayTriage: true, patient: { id: urgent.patientId }, isMedicoLegal: false });
    expect((await ipd.emergencyList(h.surgeon, { id: h.branchId, timezone: "Asia/Kolkata" })).some((r) => r.id === calm.visitId)).toBe(false);
  });

  it("a doctor of the department opens one medico-legal case for a visit and corrects it", async () => {
    const v = await makeVisit(h, { type: "EMERGENCY" });
    await expect(ipd.saveMedicoLegalCase(h.nurse, v.visitId, input)).rejects.toThrow(AccessDenied);
    await expect(ipd.saveMedicoLegalCase(h.desk, v.visitId, input)).rejects.toThrow(AccessDenied);
    await expect(ipd.saveMedicoLegalCase(h.surgeon, v.visitId, input)).rejects.toThrow("No such visit");
    const { won, lost } = await race(ipd.saveMedicoLegalCase(h.doctor, v.visitId, input), ipd.saveMedicoLegalCase(h.doctor2, v.visitId, input));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(won[0].number).toMatch(/^MLC-/);
    expect((await db().visit.findUniqueOrThrow({ where: { id: v.visitId } })).caseType).toBe("MEDICO_LEGAL");
    await expect(ipd.saveMedicoLegalCase(h.doctor, v.visitId, { ...input, version: 1, informedDate: "2099-01-01", informedTime: "10:00" })).rejects.toThrow("later than now");
    await ipd.saveMedicoLegalCase(h.doctor, v.visitId, { ...input, version: 1, policeStation: "Test station" });
    expect((await ipd.getMedicoLegalCase(h.nurse, v.visitId))?.medicoLegalCase).toMatchObject({ version: 2, policeStation: "Test station" });
    expect(await ipd.getMedicoLegalCase(h.surgeon, v.visitId)).toBeNull();
    const audit = await db().auditLog.findFirstOrThrow({ where: { action: "medico_legal.updated", entityId: won[0].id } });
    expect(audit.metadata).toEqual({ fields: ["policeStation"] });
  });
});

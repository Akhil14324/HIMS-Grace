/** The registration form's newer parts: extra details, press-once, payers, contacts, record status and search. */
import { randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { openAccount, postCharge } from "@/modules/billing/accounts";
import { accountsOfPatient } from "@/modules/billing/views";
import { createPayer } from "@/modules/pricing/payers";
import * as patients from "@/modules/patients/service";
import { saveSetting } from "@/modules/settings/service";

import { db, letters, makeHospital, makePatient, makeStock, makeVisit, race, superAdmin, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
beforeAll(async () => { h = await makeHospital(); other = await makeHospital(); }, 180_000);

const phone = () => `9${randomInt(100_000_000, 999_999_999)}`;
const DENIED = /permission/;
const form = (over: Partial<patients.NewPatient> = {}): patients.NewPatient => ({
  temporary: false, givenName: letters(), familyName: letters(), sex: "FEMALE", dateOfBirth: "", age: "34", mobile: phone(), noMobileReason: "", email: "", addressLine: "", city: "", state: "",
  postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "", identifierType: "", identifierValue: "", duplicateReason: "", ...over,
});
const register = async (over: Partial<patients.NewPatient> = {}, who = h.desk) => {
  const result = await patients.registerPatient(who, form(over));
  if (!("patient" in result)) throw new Error("Unexpected duplicate warning");
  return result.patient;
};
const row = (id: string) => db().patient.findUniqueOrThrow({ where: { id }, include: { patientContacts: true, patientAllergies: true, patientCoverages: true } });
const cover = (over: Partial<patients.CoverageInput> = {}): patients.CoverageInput => ({ payerName: "", tpaName: "", policyNumber: "", relationship: "Self", validTo: "", ...over });

describe("registering", () => {
  it("keeps the new details, an age in months, and a relative without a phone", async () => {
    const { id } = await register({ title: "Mrs", mandal: "Test mandal", district: "Test district", origin: "Referral", preferredLanguage: "Telugu", isVip: true, guardianName: "Test Husband", guardianRelationship: "Husband" });
    const saved = await row(id);
    expect(saved).toMatchObject({ title: "Mrs", mandal: "Test mandal", district: "Test district", origin: "Referral", preferredLanguage: "Telugu", isVip: true });
    expect(saved.patientContacts).toMatchObject([{ phone: null, isGuardian: false }]);
    const baby = await register({ age: "5", ageUnit: "months", guardianName: "Test Mother", guardianRelationship: "Mother", guardianPhone: phone() });
    expect(Date.now() - (await row(baby.id)).dateOfBirth!.getTime()).toBeLessThan(170 * 86_400_000);
    await expect(register({ age: "5", ageUnit: "days", guardianName: "Test Mother", guardianRelationship: "Mother" })).rejects.toThrow(/phone number/);
  });

  it("pressing twice registers once, also for temporary records", async () => {
    const requestKey = randomUUID();
    const nobody = { temporary: true, givenName: "", familyName: "", sex: "", age: "", mobile: "", requestKey };
    const { won } = await race(register(nobody), register(nobody), register(nobody));
    expect(new Set(won.map((p) => p.id)).size).toBe(1);
    expect(won).toHaveLength(3);
    await expect(register(nobody, other.desk)).rejects.toThrow(/again/);
  });

  it("insists on what the hospital's setting names, and uses the ID prefix for new patients", async () => {
    await saveSetting(other.admin, "registration.required", { hospitalId: other.hospitalId }, "district\nemail");
    await expect(register({}, other.desk)).rejects.toThrow(/Email is required.*|District is required/);
    await register({}, h.desk);
    const root = await superAdmin();
    try {
      await saveSetting(root, "registration.idPrefix", {}, "TST");
      const { id, uhid } = await register();
      expect(uhid).toMatch(/^TST-\d{6,}$/);
      expect((await patients.searchPatients(h.desk, uhid.toLowerCase())).map((p) => p.id)).toEqual([id]);
    } finally {
      await saveSetting(root, "registration.idPrefix", {}, "HSP");
    }
  });

  it("records an allergy and insurance in the same save, or nothing at all", async () => {
    const { itemId } = await makeStock(h, { quantity: 0 });
    const generic = (await db().item.findUniqueOrThrow({ where: { id: itemId } })).genericName!;
    const allergy = { substance: generic.toUpperCase(), reaction: "Rash", severity: "MILD" };
    const { id } = await register({ allergy, coverage: cover({ payerName: "Typed insurer (fictional)", policyNumber: "P 1/2", memberId: "M1", validFrom: "2026-01-01", validTo: "2027-01-01" }) });
    const saved = await row(id);
    expect(saved.allergyStatus).toBe("RECORDED");
    expect(saved.patientAllergies).toMatchObject([{ genericName: generic, verifiedById: null }]);
    expect(saved.patientCoverages).toMatchObject([{ policyNumber: "P-1-2", memberId: "M1", payerId: null }]);
    const mobile = phone();
    await expect(register({ mobile, coverage: cover({ payerName: "No policy" }) })).rejects.toThrow(/Policy number/);
    expect(await db().patient.count({ where: { mobile } })).toBe(0);
    expect((await row((await register({ noKnownAllergies: true })).id)).allergyStatus).toBe("NONE_KNOWN");
  });
});

describe("payers on a policy", () => {
  it("takes a payer of this hospital, with its letter when one is needed", async () => {
    const input = { type: "COMPANY", priceListId: "", bedTypeId: "", discount: "0", share: "100", allowsOp: true, allowsIp: true, allowsPharmacy: true, letterRequired: true };
    const payer = await createPayer(h.admin, h.hospitalId, { ...input, code: "LETTER", name: "Test company (fictional)" });
    const id = await makePatient(h);
    const add = (over: Partial<patients.CoverageInput>, who = h.desk) => patients.addCoverage(who, id, cover({ payerId: payer.id, employeeNumber: "E-9", employeeName: "Test Employee", ...over }));
    await expect(add({})).rejects.toThrow(/letter's number and date/);
    await add({ letterNumber: "L1", letterDate: "2026-12-01" });
    expect((await row(id)).patientCoverages).toMatchObject([{ payerId: payer.id, payerName: "Test company (fictional)", policyNumber: "E-9", letterNumber: "L1" }]);
    await expect(add({ letterNumber: "L1", letterDate: "2026-12-01" }, other.desk)).rejects.toThrow(/from the list/);
    await expect(add({ payerId: "", payerName: "X", policyNumber: "1", validFrom: "2027-01-01", validTo: "2026-01-01" })).rejects.toThrow(/before valid from/);
  });
});

describe("contacts", () => {
  it("corrects and switches off, keeping what was there, but never a child's only guardian", async () => {
    const { id } = await register({ age: "6", guardianName: "Test Mother", guardianRelationship: "Mother", guardianPhone: phone() });
    const contact = (await row(id)).patientContacts[0];
    const change = (over = {}) => patients.updateContact(h.desk, id, contact.id, { name: "Test Mothers", relationship: "Mother", phone: contact.phone!, isGuardian: true, isActive: true, version: contact.version, ...over });
    await expect(change({ isActive: false })).rejects.toThrow(/other guardian first/);
    await change();
    await expect(change({ name: "Later" })).rejects.toThrow(/Someone else/);
    expect((await patients.patientChanges(h.desk, id))[0]).toMatchObject({ changedFields: ["contact name"], previousValues: { "contact name": "Test Mother" } });
    await patients.addContact(h.desk, id, { name: "Test Father", relationship: "Father", phone: phone(), isGuardian: true });
    await change({ isActive: false, version: 2 });
    expect((await patients.getPatient(h.desk, id))!.contacts.map((c) => [c.name, c.isActive])).toEqual([["Test Father", true], ["Test Mothers", false]]);
    await expect(patients.updateContact(h.cashier, id, contact.id, { name: "X", relationship: "X", phone: "", isGuardian: false, isActive: true, version: 3 })).rejects.toThrow(DENIED);
  });
});

describe("history and record status", () => {
  it("keeps the kind and date of a condition", async () => {
    const id = await makePatient(h);
    await patients.addCondition(h.desk, id, "Test operation", "SURGICAL", "2020-05-01");
    await expect(patients.addCondition(h.desk, id, "Later", "PAST", "2999-01-01")).rejects.toThrow(/future/);
    expect(await db().patientCondition.findFirst({ where: { patientId: id } })).toMatchObject({ kind: "SURGICAL", sinceDate: new Date("2020-05-01") });
  });

  it("lets the treating doctor record a death and a Hospital Admin take it back", async () => {
    const { patientId } = await makeVisit(h, { doctor: h.doctor });
    const dead = (over = {}) => ({ date: "2026-12-01", time: "10:30", reason: "Test", version: 1, ...over });
    await expect(patients.markDeceased(h.desk, patientId, dead())).rejects.toThrow(DENIED);
    await expect(patients.markDeceased(h.surgeon, patientId, dead())).rejects.toThrow(/No such patient/);
    await expect(patients.markDeceased(h.doctor, patientId, dead({ date: "2999-01-01" }))).rejects.toThrow(/future/);
    await patients.markDeceased(h.doctor, patientId, dead());
    expect(await row(patientId)).toMatchObject({ status: "DECEASED", deceasedAt: new Date("2026-12-01T05:00:00Z"), version: 2 });
    await expect(patients.attendingPatient(h.desk, patientId)).rejects.toThrow(/deceased/);
    await expect(patients.setPatientActive(other.admin, patientId, true, { reason: "Wrong", version: 2 })).rejects.toThrow(DENIED);
    await patients.setPatientActive(h.admin, patientId, true, { reason: "Wrong patient", version: 2 });
    expect(await row(patientId)).toMatchObject({ status: "ACTIVE", deceasedAt: null });
    await expect(patients.setPatientActive(h.admin, patientId, false, { reason: "Unused", version: 3 })).rejects.toThrow(/open visit/);
    const spare = await makePatient(h);
    await patients.setPatientActive(h.admin, spare, false, { reason: "Unused", version: 1 });
    expect((await row(spare)).status).toBe("INACTIVE");
  });
});

describe("search", () => {
  it("finds parts of names in any order, short words, and signs typed as they are", async () => {
    const [given, family] = [letters(), letters()];
    const { id } = await register({ givenName: `${given} de`, familyName: family });
    for (const q of [family.slice(2, 8), `${family} ${given}`, `de ${given}`, `${given.toUpperCase()} D`]) {
      expect((await patients.searchPatients(h.desk, q)).map((p) => p.id), q).toEqual([id]);
    }
    expect(await patients.searchPatients(h.desk, `${given}%${family}`)).toEqual([]);
    expect(await patients.searchPatients(h.nurse, family)).toEqual([]);
    const visit = await makeVisit(h, { patientId: id });
    expect((await patients.searchPatients(h.nurse, family)).map((p) => p.id)).toEqual([visit.patientId]);
    expect((await patients.browsePatients(h.desk, { q: family, branchId: h.branchId })).total).toBe(1);
    expect((await patients.directoryBranches(h.nurse)).map((b) => b.id)).toEqual([h.branchId]);
  });
});

describe("a patient's accounts", () => {
  it("shows what is owed to billing roles in reach only", async () => {
    const v = await makeVisit(h);
    await db().$transaction(async (tx) => {
      const account = await openAccount(tx, h.desk.userId, { id: v.visitId, patientId: v.patientId, branchId: h.branchId });
      await postCharge(tx, h.desk.userId, { accountId: account.id, kind: "SERVICE", heading: "SERVICE", description: "Test", unitPrice: 250, source: { type: "test", id: randomUUID() } });
    });
    const rows = await accountsOfPatient(h.cashier, v.patientId);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].owes)).toBeGreaterThanOrEqual(250);
    expect(await accountsOfPatient(other.cashier, v.patientId)).toEqual([]);
    await expect(accountsOfPatient(h.nurse, v.patientId)).rejects.toThrow(DENIED);
  });
});

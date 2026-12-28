/** Step 2f against a real database. Every patient is fictional and kept under a throwaway hospital. */
import "dotenv/config";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ROLES } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor, type Actor } from "@/modules/access/service";
import * as org from "@/modules/organization/service";
import * as consents from "@/modules/patients/consent";
import { printDetails } from "@/modules/patients/print";
import * as merges from "@/modules/patients/merge";
import * as patients from "@/modules/patients/service";
import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;
const db = () => getDb();
const short = () => randomUUID().slice(0, 6).toUpperCase();
const letters = () => Array.from({ length: 9 }, () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)]).join("");
const phone = () => `9${randomInt(100_000_000, 999_999_999)}`;
const password = randomBytes(18).toString("base64url");

async function actor(code: string, place: { hospitalId?: string; branchId?: string; departmentId?: string } = {}) {
  const role = ROLES.find((r) => r.code === code)!;
  const id = await createUser(db(), {
    employeeId: `T-${randomUUID().slice(0, 12)}`, name: "Test Person", password,
    role: { code: role.code, name: role.name, ...place },
  });
  return loadActor(id);
}

async function hospital(root: Actor) {
  const h = await org.createHospital(root, { code: `T-${short()}`, name: "Test hospital (fictional)" });
  const b = await org.createBranch(root, { hospitalId: h.id, code: `ZZ-${short()}`, name: "Test branch" });
  const d = await org.createDepartment(root, { branchId: b.id, code: "GEN", name: "General", type: "CLINICAL" });
  const place = { hospitalId: h.id, branchId: b.id, departmentId: d.id };
  return {
    ...place,
    desk: await actor("RECEPTIONIST", { branchId: b.id }),
    nurse: await actor("NURSE", { branchId: b.id, departmentId: d.id }),
    admin: await actor("HOSPITAL_ADMIN", { hospitalId: h.id }),
  };
}

const form = (over: Partial<patients.NewPatient> = {}): patients.NewPatient => ({
  temporary: false, givenName: letters(), familyName: letters(), sex: "FEMALE", dateOfBirth: "", age: "34", mobile: phone(),
  noMobileReason: "", email: "", addressLine: "", city: "", state: "", postalCode: "", guardianName: "",
  guardianRelationship: "", guardianPhone: "", identifierType: "", identifierValue: "", duplicateReason: "", ...over,
});

async function register(by: Actor, over: Partial<patients.NewPatient> = {}) {
  const result = await patients.registerPatient(by, form(over));
  if (!("patient" in result)) throw new Error("Unexpected duplicate warning");
  return result.patient;
}

let mine: Awaited<ReturnType<typeof hospital>>, theirs: typeof mine;
let root: Actor;

beforeAll(async () => {
  root = await actor("SUPER_ADMIN");
  mine = await hospital(root);
  theirs = await hospital(root);
}, 60_000);

describe("registration", () => {
  it("gives a Patient ID, keeps the guardian and audits it", async () => {
    const { id, uhid } = await register(mine.desk, { age: "6", guardianName: "Meena Testcase", guardianRelationship: "Mother", guardianPhone: phone() });
    expect(uhid).toMatch(/^HSP-\d{6,}$/);
    const row = await db().patient.findUniqueOrThrow({ where: { id }, include: { patientContacts: true } });
    expect(row).toMatchObject({ registeredBranchId: mine.branchId, status: "ACTIVE", dobEstimated: true });
    expect(row.patientContacts).toMatchObject([{ name: "Meena Testcase", isGuardian: true }]);
    expect(await db().auditLog.count({ where: { patientId: id, action: "patient.registered" } })).toBe(1);
  });

  it("is open to reception only", async () => {
    await expect(register(mine.nurse)).rejects.toThrow(AccessDenied);
    await expect(register(mine.admin)).rejects.toThrow(AccessDenied);
  });

  it("warns about a likely duplicate and needs a reason to go ahead", async () => {
    const details = form();
    const first = await register(mine.desk, details);
    for (const again of [{ ...details }, { ...form(), mobile: details.mobile }]) {
      const warned = await patients.registerPatient(mine.desk, again);
      expect(warned).toMatchObject({ matches: [{ id: first.id }] });
    }
    const forced = await patients.registerPatient(mine.desk, { ...details, duplicateReason: "Twin sister, checked in person" });
    expect(forced).toHaveProperty("patient");
  });

  it("never gives one identifier to two patients", async () => {
    const identifier = { identifierType: "OTHER", identifierValue: `FICT-${short()}` };
    await register(mine.desk, identifier);
    await expect(register(mine.desk, { ...identifier, duplicateReason: "A different person altogether" })).rejects.toThrow(Invalid);
  });

  it("lets only one of two simultaneous identical registrations through", async () => {
    const details = form();
    const results = await Promise.all([patients.registerPatient(mine.desk, details), patients.registerPatient(mine.desk, details)]);
    expect(results.filter((r) => "patient" in r)).toHaveLength(1);
    expect(await db().patient.count({ where: { mobile: details.mobile } })).toBe(1);
  });

  it("completes a temporary record only under the full rules, keeping the old values", async () => {
    const { id } = await register(mine.desk, { temporary: true, givenName: "", familyName: "", sex: "", age: "", mobile: "" });
    const stored = await db().patient.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({ status: "TEMPORARY", givenName: "Unknown" });
    const change = { version: stored.version, reason: "Identified by family" };
    await expect(patients.updateDemographics(mine.desk, id, form({ mobile: "" }), change)).rejects.toThrow(Invalid);
    await patients.updateDemographics(mine.desk, id, form({ givenName: "Identified" }), change);
    expect(await db().patient.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "ACTIVE", givenName: "Identified" });
    const [history] = await db().patientHistory.findMany({ where: { patientId: id } });
    expect(history.previousValues).toMatchObject({ givenName: "Unknown", status: "TEMPORARY" });
    await expect(patients.updateDemographics(mine.desk, id, form(), change)).rejects.toThrow(/Someone else/);
  });
});

describe("finding and reading", () => {
  it("shows reception every hospital's demographics (D1) and others only their own patients", async () => {
    const details = form();
    const { id, uhid } = await register(mine.desk, details);
    for (const query of [uhid, details.mobile, `${details.givenName} ${details.familyName}`]) {
      expect((await patients.searchPatients(mine.desk, query)).map((p) => p.id)).toEqual([id]);
      expect((await patients.searchPatients(theirs.desk, query)).map((p) => p.id)).toEqual([id]);
      expect(await patients.searchPatients(mine.nurse, query)).toEqual([]);
    }
    expect(await patients.getPatient(mine.nurse, id)).toBeNull();
    expect(await db().auditLog.count({ where: { patientId: id, outcome: "DENIED" } })).toBeGreaterThan(0);
  });

  it("shows clinical entries only to clinical roles, and lets reception record them unverified", async () => {
    const { id } = await register(mine.desk);
    await patients.addAllergy(mine.desk, id, { substance: "Fictionomycin", reaction: "Rash", severity: "MILD" });
    const seen = await patients.getPatient(mine.desk, id);
    expect(seen).toMatchObject({ allergyStatus: "RECORDED", history: null });
    const entry = await db().patientAllergy.findFirstOrThrow({ where: { patientId: id } });
    await expect(patients.reviewClinicalEntry(mine.desk, id, "allergy", entry.id, "verify")).rejects.toThrow(AccessDenied);
    await expect(patients.recordNoKnownAllergies(mine.desk, id)).rejects.toThrow(Invalid);
    const again = { substance: "  fictionoMYCIN ", reaction: "", severity: "" };
    await expect(patients.addAllergy(mine.desk, id, again)).rejects.toThrow(/already recorded/);
    await db().patientAllergy.update({ where: { id: entry.id }, data: { status: "ENTERED_IN_ERROR" } });
    await patients.addAllergy(mine.desk, id, again); // A mistaken entry does not block the right one.
    expect(await db().patientAllergy.count({ where: { patientId: id, status: "ACTIVE" } })).toBe(1);
    // Not yet under this nurse's care, so refused.
    await expect(patients.reviewClinicalEntry(mine.nurse, id, "allergy", entry.id, "verify")).rejects.toThrow();
  });

  it("records an allergy once, however it is typed and however many people add it", async () => {
    const { id } = await register(mine.desk);
    const add = (substance: string) => patients.addAllergy(mine.desk, id, { substance, reaction: "", severity: "" });
    const results = await Promise.allSettled([add("Fictionomycin"), add("fictionomycin ")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(add("  FICTIONOMYCIN")).rejects.toThrow(/already recorded/);
    await add("Fictionomycin forte");
    expect(await db().patientAllergy.count({ where: { patientId: id } })).toBe(2);

    // Once withdrawn as a mistake, it can be recorded again.
    await db().patientAllergy.updateMany({ where: { patientId: id }, data: { status: "ENTERED_IN_ERROR" } });
    await add("Fictionomycin");
  });
});

describe("merging (D11)", () => {
  async function pair() {
    const details = form();
    const keep = await register(mine.desk, details);
    const retire = await register(mine.desk, { ...details, duplicateReason: "Testing a duplicate record" });
    await merges.requestMerge(mine.desk, retire.id, keep.uhid, "Same person, registered twice");
    const request = await db().patientMerge.findFirstOrThrow({ where: { sourceId: retire.id } });
    return { keep, retire, request };
  }

  it("needs a second person with the permission", async () => {
    const { request, retire, keep } = await pair();
    await expect(merges.approveMerge(mine.desk, request.id)).rejects.toThrow(AccessDenied);
    await expect(merges.approveMerge(theirs.admin, request.id)).rejects.toThrow(AccessDenied);
    await expect(merges.requestMerge(mine.desk, retire.id, keep.uhid, "Asking a second time")).rejects.toThrow(Invalid);
    expect((await merges.listMerges(theirs.admin)).some((m) => m.id === request.id)).toBe(false);
    await expect(db().patientMerge.update({
      where: { id: request.id }, data: { status: "APPROVED", approvedById: mine.desk.userId, approvedAt: new Date() },
    })).rejects.toThrow();
  });

  it("links the records, keeps the history of both, and can be reversed", async () => {
    const { keep, retire, request } = await pair();
    await patients.addAllergy(mine.desk, retire.id, { substance: "Fictionomycin", reaction: "", severity: "" });
    await merges.approveMerge(mine.admin, request.id);

    const survivor = await patients.getPatient(mine.desk, keep.id);
    expect(survivor).toMatchObject({ allergyStatus: "RECORDED", mergedUhids: [retire.uhid] });
    expect((await patients.searchPatients(mine.desk, retire.uhid)).map((p) => p.id)).toEqual([keep.id]);
    expect(await patients.resolvePatientId(retire.uhid)).toBe(keep.id);
    // The merged record's allergy counts as the survivor's.
    await expect(patients.addAllergy(mine.desk, keep.id, { substance: "fictionomycin", reaction: "", severity: "" })).rejects.toThrow(/already recorded/);
    await expect(patients.addContact(mine.desk, retire.id, { name: "A", relationship: "B", phone: phone(), isGuardian: false })).rejects.toThrow(/merged/);

    await merges.reverseMerge(mine.admin, request.id);
    expect(await db().patient.findUniqueOrThrow({ where: { id: retire.id } })).toMatchObject({ status: "ACTIVE", mergedIntoId: null });
    expect(await patients.getPatient(mine.desk, keep.id)).toMatchObject({ mergedUhids: [], allergyStatus: "NOT_ASKED" });
  });

  it("never leaves a chain of merged records", async () => {
    const { keep, retire, request } = await pair();
    await merges.approveMerge(mine.admin, request.id);
    const third = await register(mine.desk);
    await merges.requestMerge(mine.desk, keep.id, third.uhid, "All three are one person");
    const next = await db().patientMerge.findFirstOrThrow({ where: { sourceId: keep.id } });
    await merges.approveMerge(mine.admin, next.id);
    const rows = await db().patient.findMany({ where: { id: { in: [keep.id, retire.id] } } });
    expect(rows.map((r) => r.mergedIntoId)).toEqual([third.id, third.id]);
    await merges.reverseMerge(mine.admin, next.id);
    expect((await db().patient.findUniqueOrThrow({ where: { id: retire.id } })).mergedIntoId).toBe(keep.id);
  });
});

describe("consent and privacy", () => {
  const made: string[] = [];
  const draft = async (isNotice = false) => {
    const purpose = `T-${short()}`;
    await consents.draftPolicy(root, { purpose, version: "1", title: "Test wording", statement: "Fictional wording.", isNotice });
    made.push(purpose);
    return db().consentPolicy.findFirstOrThrow({ where: { purpose } });
  };
  const approved = async (isNotice = false) => {
    const policy = await draft(isNotice);
    await consents.changePolicy(mine.admin, policy.id, "approve");
    return policy.purpose;
  };
  // Left in use, they would appear on every patient's page.
  afterAll(() => db().consentPolicy.updateMany({ where: { purpose: { in: made } }, data: { isActive: false } }));

  const answer = (purpose: string, status: string, givenBy = "PATIENT", contactId = "", note = "") =>
    ({ purpose, status, givenBy, contactId, note });

  it("uses only wording that hospital management approved, and keeps it unchanged", async () => {
    const policy = await draft();
    const { id } = await register(mine.desk);
    await expect(consents.recordConsent(mine.desk, id, answer(policy.purpose, "GIVEN"))).rejects.toThrow(/approved wording/);
    await expect(consents.changePolicy(root, policy.id, "approve")).rejects.toThrow(/different person/);
    await expect(consents.draftPolicy(mine.admin, { purpose: "X", version: "1", title: "X", statement: "X", isNotice: false })).rejects.toThrow(AccessDenied);
    await consents.changePolicy(mine.admin, policy.id, "approve");
    await expect(db().consentPolicy.update({ where: { id: policy.id }, data: { statement: "Changed" } })).rejects.toThrow();
    await consents.recordConsent(mine.desk, id, answer(policy.purpose, "GIVEN"));
    await consents.changePolicy(mine.admin, policy.id, "stop");
    await expect(consents.recordConsent(mine.desk, id, answer(policy.purpose, "GIVEN"))).rejects.toThrow(Invalid);
  });

  it("records nothing by itself, then keeps every answer with who and when", async () => {
    const purpose = await approved();
    const { id } = await register(mine.desk);
    expect(await db().patientConsent.count({ where: { patientId: id } })).toBe(0);
    await expect(consents.recordConsent(mine.desk, id, answer(purpose, "WITHDRAWN"))).rejects.toThrow(/no granted consent/);
    for (const status of ["DECLINED", "GIVEN", "WITHDRAWN"]) await consents.recordConsent(mine.desk, id, answer(purpose, status));
    await expect(consents.recordConsent(mine.desk, id, answer(purpose, "UNAVAILABLE", "", ""))).rejects.toThrow(/why/);
    await consents.recordConsent(mine.desk, id, answer(purpose, "UNAVAILABLE", "", "", "Patient has left"));
    const rows = await db().patientConsent.findMany({ where: { patientId: id }, orderBy: { recordedAt: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["DECLINED", "GIVEN", "WITHDRAWN", "UNAVAILABLE"]);
    expect(rows.every((r) => r.recordedById === mine.desk.userId && r.noticeVersion === "1" && r.branchId === mine.branchId)).toBe(true);
    expect(await db().auditLog.count({ where: { patientId: id, action: "consent.recorded" } })).toBe(4);
    await expect(db().patientConsent.update({ where: { id: rows[0].id }, data: { status: "GIVEN" } })).rejects.toThrow();
    await expect(consents.recordConsent(mine.admin, id, answer(purpose, "GIVEN"))).rejects.toThrow(AccessDenied);
  });

  it("requires a recorded guardian for a child, and never withdraws a notice", async () => {
    const [purpose, notice] = [await approved(), await approved(true)];
    const { id } = await register(mine.desk, { age: "6", guardianName: "Meena Testcase", guardianRelationship: "Mother", guardianPhone: phone() });
    const guardian = await db().patientContact.findFirstOrThrow({ where: { patientId: id } });
    await expect(consents.recordConsent(mine.desk, id, answer(purpose, "GIVEN"))).rejects.toThrow(/guardian has to answer/);
    await expect(consents.recordConsent(mine.desk, id, answer(purpose, "GIVEN", "GUARDIAN", randomUUID()))).rejects.toThrow(Invalid);
    await consents.recordConsent(mine.desk, id, answer(purpose, "GIVEN", "GUARDIAN", guardian.id));
    await expect(consents.recordConsent(mine.desk, id, answer(notice, "WITHDRAWN", "GUARDIAN", guardian.id))).rejects.toThrow(/cannot be withdrawn/);
  });

  it("registers an emergency patient without consent and records it as unavailable", async () => {
    const purpose = await approved();
    const { id } = await register(mine.desk, { temporary: true, givenName: "", familyName: "", sex: "", age: "", mobile: "" });
    await consents.recordConsent(mine.desk, id, answer(purpose, "UNAVAILABLE", "", "", "Unconscious on arrival"));
    expect((await patients.getPatient(mine.desk, id))?.consents).toHaveLength(1);
  });
});

describe("printing, identifiers and change history", () => {
  it("prints only what identifies the registration, and audits it", async () => {
    const { id, uhid } = await register(mine.desk);
    const details = await printDetails(mine.desk, id, "card");
    expect(Object.keys(details).sort()).toEqual(["branch", "hospital", "hospitalCode", "name", "registeredOn", "uhid"]);
    expect(details.uhid).toBe(uhid);
    await expect(printDetails(mine.admin, id, "card")).rejects.toThrow(AccessDenied);
    expect(await db().auditLog.count({ where: { patientId: id, action: "patient.print_view" } })).toBe(1);
    const temporary = await register(mine.desk, { temporary: true, givenName: "", familyName: "", sex: "", age: "", mobile: "" });
    await expect(printDetails(mine.desk, temporary.id, "card")).rejects.toThrow(/temporary/);
  });

  it("adds an identifier later and shows what a correction replaced", async () => {
    const { id } = await register(mine.desk);
    await patients.addIdentifier(mine.desk, id, { type: "OTHER", value: `FICT-${short()}` });
    await patients.updateDemographics(mine.desk, id, form({ givenName: "Corrected" }), { version: 1, reason: "Spelling" });
    const patient = await patients.getPatient(mine.desk, id);
    expect(patient?.identifiers).toHaveLength(1);
    expect((await patients.patientChanges(mine.desk, id))[0]).toMatchObject({ reason: "Spelling" });
  });

  it("keeps a typed reason for a duplicate out of the audit log", async () => {
    const details = form();
    await register(mine.desk, details);
    const { id } = await register(mine.desk, { ...details, duplicateReason: "Typed words that stay private" });
    const entries = await db().auditLog.findMany({ where: { patientId: id } });
    expect(JSON.stringify(entries.map((e) => e.metadata))).not.toContain("private");
  });
});

describe("patient directory", () => {
  it("filters and pages within the caller's reach, and audits no typed text", async () => {
    const family = letters();
    for (let i = 0; i < 21; i++) await register(mine.desk, { familyName: family, sex: i ? "FEMALE" : "MALE", duplicateReason: "Separate fictional people" });
    const first = await patients.browsePatients(mine.desk, { q: family });
    expect(first).toMatchObject({ total: 21, pages: 2, page: 1 });
    expect((await patients.browsePatients(mine.desk, { q: family }, 2)).rows).toHaveLength(1);
    expect((await patients.browsePatients(mine.desk, { q: family, sex: "MALE" })).total).toBe(1);
    expect((await patients.browsePatients(mine.desk, { q: family, branchId: theirs.branchId })).total).toBe(0);
    expect((await patients.browsePatients(mine.desk, { q: family, status: "MERGED", sex: "nonsense" })).total).toBe(21);
    expect((await patients.browsePatients(mine.nurse, { q: family })).total).toBe(0);
    await expect(patients.browsePatients(await actor("STORE_KEEPER", { branchId: mine.branchId }))).rejects.toThrow(AccessDenied);
    const entries = await db().auditLog.findMany({ where: { actorId: mine.desk.userId, action: "patient.search" } });
    expect(JSON.stringify(entries.map((e) => e.metadata))).not.toContain(family);
  }, 30_000);
});

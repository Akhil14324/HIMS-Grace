/** Cancelled admissions, refusals by a payer, families of allergies, pictures, Form F wording and the bell. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { listDues } from "@/modules/billing/views";
import { balanceOf } from "@/modules/billing/accounts";
import * as claims from "@/modules/billing/claims";
import * as billing from "@/modules/billing/service";
import { imageOf } from "@/modules/images/service";
import * as ipd from "@/modules/inpatient/service";
import * as lab from "@/modules/laboratory/service";
import { noticesFor } from "@/modules/notifications/service";
import * as patients from "@/modules/patients/service";
import { emptyLine } from "@/modules/prescribing/policy";
import * as prescribing from "@/modules/prescribing/service";
import * as queue from "@/modules/queue/service";
import * as rad from "@/modules/radiology/service";
import { printReport } from "@/modules/results/service";
import { saveSetting } from "@/modules/settings/service";
import { setLogo } from "@/modules/settings/templates";
import { letterheadOf } from "@/modules/printing/service";
import * as users from "@/modules/users/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeStock, makeVisit, race, short, type TestHospital } from "./support";

const n = (v: { toString(): string } | null | undefined) => Number(v ?? 0);
let h: TestHospital, other: TestHospital;
beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  await db().bedTypeCharge.create({ data: { bedTypeId: h.bedType.id, serviceId: await makeService(h, { name: "Test bed", price: 1000, category: "BED_DAY" }) } });
}, 180_000);

const png = (size = 40) => { const b = new Uint8Array(size); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return new File([b], "x.png", { type: "image/png" }); };
const upi = (amount: number) => [{ mode: "UPI", amount, reference: "TEST" }];
async function admitted(advance?: number) {
  const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `X-${short()}` } });
  const patientId = await makePatient(h);
  const { id } = await ipd.admit(h.desk, {
    patientId, bedId: bed.id, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, diagnosis: "Test", attendantName: "Test Attendant", attendantRelation: "Spouse", attendantPhone: "9000000000",
    requestKey: randomUUID(), ...(advance ? { advance: upi(advance)[0] } : {}),
  });
  return db().admission.findUniqueOrThrow({ where: { id }, include: { bedStays: true } });
}

describe("an admission made by mistake", () => {
  it("is cancelled once: bed days come off, the bed is freed, and the patient can be admitted again", async () => {
    const a = await admitted();
    await db().$transaction((tx) => ipd.chargeBedDays(tx, a.id, new Date()));
    expect(n((await balanceOf(a.accountId)).charged)).toBeGreaterThan(0);
    const cancel = (who = h.admin) => ipd.cancelAdmission(who, a.id, { reason: "Wrong patient chosen", version: a.version });
    for (const who of [h.nurse, h.desk, h.billing, other.admin]) await expect(cancel(who)).rejects.toThrow();
    const { won, lost } = await race(cancel(), cancel(h.admin2));
    expect([won.length, lost.length]).toEqual([1, 1]);
    const now = await db().admission.findUniqueOrThrow({ where: { id: a.id }, include: { visit: { include: { encounters: true } }, account: true, bedStays: { include: { bed: true } } } });
    expect([now.status, now.account.status, now.visit.status === "OPEN", now.bedStays[0].bed.state, !!now.bedStays[0].toAt]).toEqual(["CANCELLED", "CLOSED", false, "CLEANING", true]);
    expect(now.visit.encounters.some((e) => e.status === "PLANNED" || e.status === "IN_PROGRESS")).toBe(false);
    const balance = await balanceOf(a.accountId);
    expect([n(balance.charged), n(balance.patientOwes)]).toEqual([0, 0]);
    const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `X-${short()}` } });
    await expect(ipd.admit(h.desk, { patientId: a.patientId, bedId: bed.id, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, diagnosis: "Test", attendantName: "T", attendantRelation: "Spouse", attendantPhone: "9000000000", requestKey: randomUUID() })).resolves.toMatchObject({ repeated: false });
  });

  it("is refused once money was taken or anything was ordered", async () => {
    const paid = await admitted(500), tested = await admitted();
    await work.raiseRequest(h.doctor, { encounterId: tested.encounterId!, serviceId: await makeService(h, { departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    await expect(ipd.cancelAdmission(h.admin, paid.id, { reason: "x", version: paid.version })).rejects.toThrow(/refunded first/);
    await expect(ipd.cancelAdmission(h.admin, tested.id, { reason: "x", version: tested.version })).rejects.toThrow(/ordered/);
    expect((await db().admission.findUniqueOrThrow({ where: { id: paid.id } })).status).toBe("ADMITTED");
  });
});

describe("what a payer refuses", () => {
  it("becomes the patient's due, once, and never more than the payer owes", async () => {
    const insurance = await actor("INSURANCE_EXECUTIVE", { branchId: h.branchId });
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: short(), name: "Test insurer (fictional)", type: "INSURANCE", payerSharePercent: 80 } });
    const v = await makeVisit(h, { doctor: h.doctor });
    await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId: await makeService(h, { price: 1000, departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    const account = await db().patientAccount.findUniqueOrThrow({ where: { visitId: v.visitId } });
    await billing.changePayer(h.billing, account.id, { payerId: payer.id });
    await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId: await makeService(h, { price: 1000, departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
    await db().$transaction((tx) => billing.issueBill(tx, h.billing, account.id));
    const before = await balanceOf(account.id);
    expect([n(before.payerOwes), n(before.patientOwes)]).toEqual([800, 1200]);
    const claim = await claims.requestPreauth(insurance, account.id, { amount: "800", note: "", requestKey: randomUUID() });
    const move = (amount: string, requestKey = randomUUID(), who = h.billing) => claims.moveToPatient(who, account.id, { payerId: payer.id, amount, reason: "Policy limit", requestKey });
    await expect(move("300")).rejects.toThrow(/still under way/);
    await claims.moveClaim(insurance, claim.id, { step: "submit", version: 1 });
    await claims.moveClaim(insurance, claim.id, { step: "settle", version: 2, amount: "500" });
    // The 500 that is on its way cannot be moved.
    await expect(move("301")).rejects.toThrow(/300.00 that can be moved/);
    for (const who of [insurance, h.nurse, other.billing]) await expect(move("300", randomUUID(), who)).rejects.toThrow(/permission/);
    const key = randomUUID();
    const [one, two] = await Promise.all([move("300", key), move("300", key)]);
    expect(two.id).toBe(one.id);
    await claims.postSettlement(h.billing, claim.id, { mode: "BANK", reference: "X" });
    await expect(move("0.01")).rejects.toThrow(/0.00 that can be moved/);
    const after = await balanceOf(account.id);
    expect([n(after.charged), n(after.payerOwes), n(after.patientOwes), n(after.unbilled)]).toEqual([n(before.charged), 0, 1500, 0]);
    expect(n((await listDues(h.billing, h.branchId)).rows.find((r) => r.id === account.id)?.owes)).toBe(1500);
    await billing.payAccount(h.cashier, account.id, { tenders: upi(1500), requestKey: randomUUID() });
    expect(n((await balanceOf(account.id)).patientOwes)).toBe(0);
  });
});

describe("families of allergies", () => {
  it("a penicillin allergy asks for a reason before amoxicillin; the hospital's own list decides", async () => {
    const { itemId } = await makeStock(h, { item: { genericName: "amoxicillin" } });
    const v = await makeVisit(h, { doctor: h.doctor });
    await queue.startConsultation(h.doctor, v.encounterId);
    await patients.addAllergy(h.doctor, v.patientId, { substance: "Penicillin", reaction: "Rash", severity: "" });
    const kinds = async () => (await prescribing.checkMedicines(h.doctor, { encounterId: v.encounterId }, [emptyLine({ itemId, medicineName: "x", dose: "1", doseUnit: "capsule", route: "Oral" })])).map((w) => [w.kind, w.weight]);
    expect(await kinds()).toEqual([["ALLERGY", "REASON"]]);
    await saveSetting(h.admin, "clinical.allergyGroups", { hospitalId: h.hospitalId }, "nsaid: aspirin; ibuprofen");
    expect(await kinds()).toEqual([]);
  });
});

describe("pictures", () => {
  const scanned = async (over: { category?: string } = {}) => {
    const v = await makeVisit(h, { doctor: h.doctor });
    const serviceId = await makeService(h, { name: "Test X-ray", module: "radiology", category: over.category ?? "IMAGING", departmentId: h.rad });
    const { id } = await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId, priority: "ROUTINE", key: randomUUID(), note: "Pain" });
    return { ...v, id };
  };
  it("of a scan are kept by radiology and opened by others only with the signed report", async () => {
    const scan = await scanned();
    await expect(rad.addScanImage(h.radTech, scan.id, png())).rejects.toThrow(/not done yet/);
    const answers = Object.fromEntries((await rad.openScan(h.radTech, scan.id)).questions.map((q) => [q, "no"]));
    await rad.startScan(h.radTech, scan.id, { answers, version: 0 });
    await rad.finishScan(h.radTech, scan.id, { films: 0, version: 1 });
    await expect(rad.addScanImage(h.radTech, scan.id, new File(["<svg/>"], "x.png", { type: "image/png" }))).rejects.toThrow(/Only JPEG and PNG/);
    await expect(rad.addScanImage(h.radTech, scan.id, png(2_500_001))).rejects.toThrow(/too large/);
    await expect(rad.addScanImage(h.radTech, scan.id, "text")).rejects.toThrow(/Choose a picture/);
    for (const who of [h.doctor, h.tech, other.radTech]) await expect(rad.addScanImage(who, scan.id, png())).rejects.toThrow();
    await rad.addScanImage(h.radTech, scan.id, png());
    const [image] = (await rad.openScan(h.radiologist, scan.id)).images;
    expect(await rad.mayOpenScan(h.radiologist, scan.id)).toBe(true);
    expect(await rad.mayOpenScan(h.doctor, scan.id)).toBe(false);
    const draft = await rad.saveReport(h.radiologist, scan.id, { history: "", technique: "Frontal", findings: "Clear", impression: "Normal", urgent: false, version: 0 });
    await rad.signScanReport(h.radiologist, scan.id, draft.version);
    expect(await rad.mayOpenScan(h.doctor, scan.id)).toBe(true);
    expect(await rad.mayOpenScan(other.doctor, scan.id)).toBe(false);
    await expect(rad.mayOpenScan(h.desk, scan.id)).rejects.toThrow(/permission/);
    await expect(db().storedImage.update({ where: { id: image.id }, data: { contentType: "image/jpeg" } })).rejects.toThrow(/only be withdrawn/);
    await expect(db().storedImage.delete({ where: { id: image.id } })).rejects.toThrow();
    await rad.removeScanImage(h.radTech, scan.id, image.id, "Wrong patient");
    await expect(rad.removeScanImage(h.radTech, scan.id, image.id, "Again")).rejects.toThrow(/already removed/);
    expect((await rad.openScan(h.radTech, scan.id)).images).toEqual([]);
  });

  it("a report keeps the signature it was signed with; the logo is the hospital's own", async () => {
    await expect(users.setSignature(h.desk, h.pathologist.userId, png())).rejects.toThrow();
    await expect(users.setSignature(other.admin, h.pathologist.userId, png())).rejects.toThrow();
    await users.setSignature(h.admin, h.pathologist.userId, png());
    const first = await imageOf({ userId: h.pathologist.userId });
    const serviceId = await makeService(h, { name: "Test count", module: "laboratory", category: "LAB_TEST", departmentId: h.lab });
    await db().labTestSetup.create({ data: { serviceId, sampleType: "Blood", container: "Purple top" } });
    const line = await db().testParameter.create({ data: { serviceId, name: "Main", unit: "g/dL", rank: 1 } });
    const v = await makeVisit(h, { doctor: h.doctor });
    const { id } = await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId, priority: "ROUTINE", key: randomUUID() });
    const [sample] = await lab.collect(h.tech, [id]);
    await lab.receiveSample(h.tech, sample.id, 1);
    await lab.signResults(h.pathologist, id, (await lab.saveResults(h.tech, id, { version: 0, values: { [line.id]: "12" } })).version);
    await users.setSignature(h.admin, h.pathologist.userId, png(50));
    const record = await db().clinicalRecord.findFirstOrThrow({ where: { serviceRequestId: id } });
    expect((await printReport(h.doctor, record.id)).report.content.signer?.signatureId).toBe(first);
    expect(await imageOf({ userId: h.pathologist.userId })).not.toBe(first);

    await expect(setLogo(other.admin, h.hospitalId, png())).rejects.toThrow(/permission/);
    await setLogo(h.admin, h.hospitalId, png());
    expect((await letterheadOf(h.branchId, "bill")).logoId).toBeTruthy();
    expect((await letterheadOf(other.branchId, "bill")).logoId).toBeNull();
  });
});

it("the words of Form F are each hospital's own", async () => {
  await saveSetting(h.admin, "radiology.formFDoctor", { hospitalId: h.hospitalId }, "Test words one.");
  expect((await rad.formFWords(h.hospitalId)).doctor).toBe("Test words one.");
  expect((await rad.formFWords(other.hospitalId)).doctor).not.toBe("Test words one.");
});

it("the bell counts only what waits for this person, here", async () => {
  const branch = { id: h.branchId, hospitalId: h.hospitalId }, elsewhere = { id: other.branchId, hospitalId: other.hospitalId };
  const count = async (who = h.billingHead, at = branch) => (await noticesFor(who, at)).find((x) => x.title === "Approvals waiting")?.count ?? 0;
  const before = await count();
  const v = await makeVisit(h, { doctor: h.doctor });
  await work.raiseRequest(h.doctor, { encounterId: v.encounterId, serviceId: await makeService(h, { price: 100, departmentId: h.lab }), priority: "ROUTINE", key: randomUUID() });
  const account = await db().patientAccount.findUniqueOrThrow({ where: { visitId: v.visitId } });
  await billing.requestApproval(h.cashier, { kind: "CONCESSION", accountId: account.id, amount: 10, reason: "x" });
  expect(await count()).toBe(before + 1);
  expect(await count(h.nurse)).toBe(0);
  expect(await count(h.billingHead, elsewhere)).toBe(0);
  for (const who of [h.doctor, h.nurse, h.pharmacist, h.desk, h.tech, h.storeKeeper]) expect(Array.isArray(await noticesFor(who, branch))).toBe(true);
});

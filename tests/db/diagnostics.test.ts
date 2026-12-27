/** Laboratory and radiology: samples, results, signing, corrections, scans, Form F and who may see what. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { Actor } from "@/modules/access/service";
import * as billing from "@/modules/billing/service";
import { orderPaid, ordersPaid } from "@/modules/billing/gates";
import * as lab from "@/modules/laboratory/service";
import { FORM_F_INDICATIONS, FORM_F_PROCEDURES } from "@/modules/radiology/policy";
import * as rad from "@/modules/radiology/service";
import type { LabContent } from "@/modules/results/policy";
import * as results from "@/modules/results/service";
import { saveSetting } from "@/modules/settings/service";
import * as work from "@/modules/work/service";

import { actor, db, makeHospital, makePatient, makeService, makeVisit, race, type TestHospital } from "./support";

let h: TestHospital, other: TestHospital;
let blood: string, glucose: string, xray: string;
beforeAll(async () => {
  h = await makeHospital();
  other = await makeHospital();
  blood = await makeTest("Blood count", "Purple top");
  glucose = await makeTest("Glucose", "Grey top");
  xray = await makeService(h, { name: "Chest X-ray", module: "radiology", category: "IMAGING", departmentId: h.rad });
}, 180_000);

async function makeTest(name: string, container: string, price?: number) {
  const serviceId = await makeService(h, { name, module: "laboratory", category: "LAB_TEST", departmentId: h.lab, price });
  await db().labTestSetup.create({ data: { serviceId, sampleType: "Blood", container } });
  await db().testParameter.create({ data: { serviceId, name: "Main", unit: "g/dL", rank: 1, secondUnit: "g/L", secondFactor: 10, referenceRanges: { create: [
    { sex: "MALE", low: 13, high: 17, criticalLow: 6, criticalHigh: 20 }, { sex: "FEMALE", low: 12, high: 15, criticalLow: 6, criticalHigh: 20 },
  ] } } });
  await db().testParameter.create({ data: { serviceId, name: "Film", kind: "CHOICE", choices: ["Nil", "Present"], rank: 2, referenceRanges: { create: { textValue: "Nil" } } } });
  return serviceId;
}
const order = async (serviceId: string, over: { visit?: Awaited<ReturnType<typeof makeVisit>>; priority?: string; who?: Actor } = {}) => {
  const visit = over.visit ?? await makeVisit(h);
  const made = await work.raiseRequest(over.who ?? h.doctor, { encounterId: visit.encounterId, serviceId, priority: over.priority ?? "ROUTINE", key: randomUUID(), note: "Tired" });
  return { ...visit, id: made.id };
};
const received = async (serviceId = blood, visit?: Awaited<ReturnType<typeof makeVisit>>) => {
  const made = await order(serviceId, { visit });
  const [sample] = await lab.collect(h.tech, [made.id]);
  await lab.receiveSample(h.tech, sample.id, 1);
  return { ...made, sampleId: sample.id };
};
const values = async (serviceId: string, main: string, film = "Nil") => {
  const [one, two] = await db().testParameter.findMany({ where: { serviceId }, orderBy: { rank: "asc" } });
  return { [one.id]: main, [two.id]: film };
};
const enter = async (id: string, main: string, over: Partial<lab.Results> & { who?: Actor; film?: string } = {}) =>
  lab.saveResults(over.who ?? h.tech, id, { version: over.version ?? 0, values: await values(blood, main, over.film), reason: over.reason });
const reported = async (main: string, visit?: Awaited<ReturnType<typeof makeVisit>>) => {
  const made = await received(blood, visit);
  await lab.signResults(h.pathologist, made.id, (await enter(made.id, main)).version);
  return made;
};
const now = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16);
const branch = () => ({ id: h.branchId, timezone: "Asia/Kolkata" });
const labRow = async (who: Actor, id: string, filter = {}) => (await lab.labList(who, branch(), filter)).rows.find((r) => r.requestId === id);

describe("paying before the test", () => {
  it("holds back a self-paying out-patient until the money is in, and nobody else", async () => {
    const priced = await makeTest("Priced test", "Purple top", 300);
    const made = await order(priced);
    expect(await orderPaid(db(), made.id)).toEqual({ paid: false, noPrice: false });
    expect((await labRow(h.tech, made.id))!.paymentDue).toBe(true);
    await expect(lab.collect(h.tech, [made.id])).rejects.toThrow(/payment is due/);
    const { accountId } = await db().charge.findFirstOrThrow({ where: { sourceId: made.id } });
    await db().$transaction((tx) => billing.billAndPay(tx, h.cashier, accountId, { tenders: [{ mode: "UPI", amount: 300, reference: "TEST" }], requestKey: randomUUID() }));
    expect(await orderPaid(db(), made.id)).toEqual({ paid: true, noPrice: false });
    expect(await lab.collect(h.tech, [made.id])).toHaveLength(1);

    const unpriced = await order(blood), urgent = await order(priced, { priority: "EMERGENCY" }), casualty = await order(priced, { visit: await makeVisit(h, { type: "EMERGENCY" }) });
    expect(await orderPaid(db(), unpriced.id)).toEqual({ paid: true, noPrice: true });
    for (const free of [urgent, casualty]) expect(await orderPaid(db(), free.id)).toEqual({ paid: true, noPrice: false });

    const company = await order(priced);
    const payer = await db().payer.create({ data: { hospitalId: h.hospitalId, code: "CO", name: "Company", type: "COMPANY" } });
    await billing.changePayer(h.billing, (await db().charge.findFirstOrThrow({ where: { sourceId: company.id } })).accountId, { payerId: payer.id });
    expect(await orderPaid(db(), company.id)).toEqual({ paid: true, noPrice: false });

    const waiting = await order(priced);
    // The list and the gate give the same answer for all of them.
    const gates = await ordersPaid([made, unpriced, urgent, casualty, company, waiting].map((o) => o.id));
    expect([...gates].filter(([, g]) => !g.paid).map(([id]) => id)).toEqual([waiting.id]);
    await saveSetting(h.admin, "billing.payBeforeTests", { branchId: h.branchId }, "false");
    expect(await orderPaid(db(), waiting.id)).toEqual({ paid: true, noPrice: false });
    await saveSetting(h.admin, "billing.payBeforeTests", { branchId: h.branchId }, "true");
  });
});

describe("samples", () => {
  it("one tube serves the tests that use it, however often it is pressed", async () => {
    const visit = await makeVisit(h);
    const [one, two, three] = [await order(blood, { visit }), await order(blood, { visit }), await order(glucose, { visit })];
    expect((await lab.toCollect(h.tech, one.id)).waiting).toHaveLength(3);
    const press = () => lab.collect(h.tech, [one.id, two.id, three.id]);
    const { won, lost } = await race(press(), press());
    expect(lost).toEqual([]);
    expect(won[0].map((s) => s.id).sort()).toEqual(won[1].map((s) => s.id).sort());
    expect(won[0]).toHaveLength(2);
    expect(won[0][0].number).toMatch(/^LAB-ZZ-\w+-\d\d-\d\d-\d{6}$/);
    expect(await db().sample.count({ where: { patientId: visit.patientId } })).toBe(2);
    expect((await db().workItem.findFirstOrThrow({ where: { requestId: one.id } })).status).toBe("IN_PROGRESS");
    expect(await lab.sampleLabels(h.tech, won[0].map((s) => s.id))).toHaveLength(2);
  });

  it("is refused for two patients at once, a cancelled order and one that is not there", async () => {
    const [one, two] = [await order(blood), await order(blood)];
    await expect(lab.collect(h.tech, [one.id, two.id])).rejects.toThrow(/one patient/);
    await expect(lab.collect(h.tech, [randomUUID()])).rejects.toThrow(/No such order/);
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: one.id } });
    await work.changeTask(h.doctor, task.id, { step: "cancel", version: task.version, reason: "Not needed" });
    await expect(lab.collect(h.tech, [one.id])).rejects.toThrow();
    expect((await labRow(h.tech, one.id))!.state).toBe("CLOSED");
  });

  it("a nurse of the department that ordered it may collect, but not receive, see values or collect for others", async () => {
    const made = await order(blood);
    const row = (await labRow(h.nurse, made.id))!;
    expect([row.state, row.ours, (await lab.labList(h.nurse, branch())).laboratory]).toEqual(["TO_COLLECT", false, false]);
    const [sample] = await lab.collect(h.nurse, [made.id]);
    // The task stays with the laboratory and is not given to the nurse.
    expect(await db().workItem.findFirstOrThrow({ where: { requestId: made.id } })).toMatchObject({ status: "IN_PROGRESS", assignedUserId: null });
    await expect(lab.receiveSample(h.nurse, sample.id, 1)).rejects.toThrow(/permission/);
    await expect(lab.openLabOrder(h.nurse, made.id)).rejects.toThrow(/permission/);
    const second = await order(blood);
    await expect(lab.collect(h.theatreNurse, [second.id])).rejects.toThrow(/No such order/);
    expect(await labRow(h.theatreNurse, second.id)).toBeUndefined();
  });

  it("a rejected sample is kept, and the next one replaces it", async () => {
    const made = await received();
    await enter(made.id, "13");
    await expect(lab.rejectSample(h.tech, made.sampleId, 1, "Clotted")).rejects.toThrow(/Someone else/);
    await expect(lab.rejectSample(h.tech, made.sampleId, 2, " ")).rejects.toThrow(/Why it is rejected/);
    await lab.rejectSample(h.tech, made.sampleId, 2, "Clotted");
    expect(await labRow(h.tech, made.id, { state: "TO_COLLECT" })).toMatchObject({ state: "TO_COLLECT", needsNewSample: true });
    // The values of the bad sample are neither signed nor offered again.
    await expect(lab.signResults(h.pathologist, made.id, 1)).rejects.toThrow(/was rejected/);
    const [again] = await lab.collect(h.tech, [made.id]);
    expect(await db().sample.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ replacesId: made.sampleId, status: "COLLECTED" });
    expect((await db().sample.findUniqueOrThrow({ where: { id: made.sampleId } })).rejectReason).toBe("Clotted");
    await lab.receiveSample(h.tech, again.id, 1);
    expect((await lab.openLabOrder(h.tech, made.id)).lines.every((l) => l.now === null)).toBe(true);
    await expect(enter(made.id, "13", { version: 0 })).rejects.toThrow(/another window/);
    await expect(enter(made.id, "13", { version: 1 })).resolves.toMatchObject({ version: 2 });
  });

  it("two people receive one sample: the second is told", async () => {
    const made = await order(blood);
    const [sample] = await lab.collect(h.tech, [made.id]);
    const { won, lost } = await race(lab.receiveSample(h.tech, sample.id, 1), lab.receiveSample(h.pathologist, sample.id, 1));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]).toMatch(/Someone else/);
  });
});

describe("results", () => {
  it("are entered by a technician, signed only by a pathologist, and then shown to the doctor", async () => {
    const made = await order(blood);
    await expect(enter(made.id, "13")).rejects.toThrow(/Receive the sample/);
    const [sample] = await lab.collect(h.tech, [made.id]);
    await lab.receiveSample(h.tech, sample.id, 1);
    await expect(enter(made.id, "high")).rejects.toThrow(/Main: enter a number/);
    const { version } = await enter(made.id, "15.5", { film: "Present" });
    expect((await labRow(h.tech, made.id, { state: "ENTERED" }))!.state).toBe("ENTERED");
    expect(await results.resultsOf(h.doctor, made.patientId)).toEqual([]);
    expect((await results.resultsReady(h.doctor)).some((r) => r.requestId === made.id)).toBe(false);
    await expect(lab.signResults(h.tech, made.id, version)).rejects.toThrow(/permission/);
    await expect(lab.signResults(h.radiologist, made.id, version)).rejects.toThrow(/No such order/);
    await expect(lab.signResults(h.pathologist, made.id, version + 1)).rejects.toThrow(/another window/);
    const { won, lost } = await race(lab.signResults(h.pathologist, made.id, version), lab.signResults(h.pathologist, made.id, version));
    expect([won.length, lost.length]).toEqual([1, 1]);

    const [report] = await results.resultsOf(h.doctor, made.patientId);
    const content = report.content as LabContent;
    // The patient is a woman, so 15.5 is high; for a man it would be normal.
    expect(content.lines.map((l) => [l.value, l.flag, l.range, l.second])).toEqual([["15.5", "HIGH", "12 – 15", "155 g/L"], ["Present", "ABNORMAL", "Nil", null]]);
    expect(content.signer?.name).toMatch(/Pathologist/);
    expect((await results.resultsReady(h.doctor))[0]).toMatchObject({ requestId: made.id, corrected: false, attention: false });
    expect((await db().serviceRequest.findUniqueOrThrow({ where: { id: made.id } })).status).toBe("COMPLETED");
    expect((await labRow(h.tech, made.id, { state: "SIGNED" }))!.state).toBe("SIGNED");
    await expect(enter(made.id, "13", { version: 0 })).rejects.toThrow(/permission/);
    await expect(lab.rejectSample(h.tech, sample.id, 2, "Clotted")).rejects.toThrow(/is signed/);
    await expect(db().testResult.updateMany({ where: { recordVersionId: report.versionId }, data: { value: "1" } })).rejects.toThrow(/signed/);
  });

  it("every line needs a value or 'Not done' before signing", async () => {
    const made = await received();
    const { version } = await enter(made.id, "13", { film: "" });
    await expect(lab.signResults(h.pathologist, made.id, version)).rejects.toThrow(/Still empty: Film/);
    const next = await enter(made.id, "13", { film: "Not done", version, who: h.pathologist });
    await lab.signResults(h.pathologist, made.id, next.version);
  });

  it("a critical value is signed only after somebody was told and read it back", async () => {
    const made = await received();
    const first = await enter(made.id, "5");
    expect(first.critical).toBe(true);
    const sign = (version: number) => lab.signResults(h.pathologist, made.id, version);
    const tell = (readBack: boolean) => results.recordNotice(h.tech, "laboratory", made.id, { toldName: "Dr Test", toldAt: now(), readBack });
    await expect(sign(first.version)).rejects.toThrow(/critical value/);
    await expect(results.recordNotice(h.tech, "laboratory", made.id, { toldName: "Dr Test", toldAt: "2099-01-01T10:00", readBack: true })).rejects.toThrow(/future/);
    // The minute of the order itself may already have begun, so its creation is moved back.
    await db().serviceRequest.update({ where: { id: made.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    await tell(false);
    await expect(sign(first.version)).rejects.toThrow(/critical value/);
    // Another critical value is new information, so it has to be told again.
    await results.recordNotice(h.tech, "laboratory", made.id, { toldName: "Dr Other", toldAt: now(), readBack: true });
    const second = await enter(made.id, "4", { version: first.version });
    await expect(sign(second.version)).rejects.toThrow(/critical value/);
    await results.recordNotice(h.tech, "laboratory", made.id, { toldName: "Dr Third", toldAt: now(), readBack: true });
    await sign(second.version);
    await expect(db().criticalNotice.updateMany({ where: { serviceRequestId: made.id }, data: { toldName: "x" } })).rejects.toThrow();
    expect((await results.resultsReady(h.doctor)).find((r) => r.requestId === made.id)!.attention).toBe(true);
  });

  it("a correction is a new version with a reason, and the first stays readable", async () => {
    const made = await reported("13");
    await expect(lab.saveResults(h.pathologist, made.id, { version: 0, values: await values(blood, "14") })).rejects.toThrow(/Reason for the correction/);
    const { version } = await enter(made.id, "14", { who: h.pathologist, reason: "Typed wrongly" });
    // Until it is signed, the doctor still sees the first one.
    expect((await results.resultsOf(h.doctor, made.patientId))[0]).toMatchObject({ corrected: false, number: 1 });
    await lab.signResults(h.pathologist, made.id, version);
    const [report] = await results.resultsOf(h.doctor, made.patientId);
    expect([report.corrected, report.reason, (report.content as LabContent).lines[0].value]).toEqual([true, "Typed wrongly", "14"]);
    const old = await results.printReport(h.doctor, report.recordId, 1);
    expect([old.replaced, (old.report.content as LabContent).lines[0].value]).toEqual([true, "13"]);
    expect((await results.printReport(h.doctor, report.recordId)).report.corrected).toBe(true);
  });

  it("shows the patient's earlier values and their course, and keeps a report when the setup changes", async () => {
    const visit = await makeVisit(h);
    const first = await reported("13", visit);
    await reported("14", visit);
    const third = await received(blood, visit);
    const [main] = await db().testParameter.findMany({ where: { serviceId: blood }, orderBy: { rank: "asc" } });
    expect((await lab.openLabOrder(h.tech, third.id)).lines[0].previous.map((p) => p.value)).toEqual(["14", "13"]);
    expect((await results.trendOf(h.doctor, visit.patientId, main.id)).map((t) => t.line.value)).toEqual(["13", "14"]);
    await db().testParameter.update({ where: { id: main.id }, data: { name: "Renamed" } });
    const { recordId } = (await results.resultsOf(h.doctor, visit.patientId)).find((r) => r.requestId === first.id)!;
    expect(((await results.printReport(h.doctor, recordId)).report.content as LabContent).lines[0].name).toBe("Main");
    await db().testParameter.update({ where: { id: main.id }, data: { name: "Main" } });
  });

  it("are hidden from another department, another branch and roles without the permission", async () => {
    const made = await reported("13");
    const { recordId } = (await results.resultsOf(h.doctor, made.patientId))[0];
    for (const who of [h.surgeon, other.doctor, other.pathologist]) {
      expect(await results.resultsOf(who, made.patientId)).toEqual([]);
      await expect(results.printReport(who, recordId)).rejects.toThrow(/permission/);
    }
    for (const who of [h.desk, h.billing, h.admin]) await expect(results.resultsOf(who, made.patientId)).rejects.toThrow(/permission/);
    const waiting = await received();
    await expect(enter(waiting.id, "13", { who: other.tech })).rejects.toThrow(/No such order/);
    await expect(lab.labList(h.desk, branch())).rejects.toThrow(/permission/);
    await expect(lab.labList(other.tech, branch())).rejects.toThrow(/permission/);
  });

  it("of a confidential visit are seen by its own department only", async () => {
    const visit = await makeVisit(h);
    const made = await reported("13", visit);
    // A later visit of its own; while the first is open, surgery would join it.
    await db().visit.update({ where: { id: visit.visitId }, data: { status: "CLOSED", endedAt: new Date() } });
    await makeVisit(h, { patientId: visit.patientId, departmentId: h.surg });
    expect(await results.resultsOf(h.surgeon, visit.patientId)).toHaveLength(1);
    await db().visit.update({ where: { id: visit.visitId }, data: { isConfidential: true } });
    expect(await results.resultsOf(h.surgeon, visit.patientId)).toEqual([]);
    expect((await results.resultsOf(h.doctor, visit.patientId)).map((r) => r.requestId)).toEqual([made.id]);
  });

  it("are found by patient and by sample number, within the person's own laboratory", async () => {
    const made = await received();
    const { uhid } = await db().patient.findUniqueOrThrow({ where: { id: made.patientId } });
    const { number } = await db().sample.findUniqueOrThrow({ where: { id: made.sampleId } });
    for (const query of [uhid, number.toLowerCase()]) expect((await lab.findLabOrders(h.tech, h.branchId, query)).map((r) => r.requestId)).toEqual([made.id]);
    expect(await lab.findLabOrders(other.tech, h.branchId, number)).toEqual([]);
  });

  it("cannot be ticked off as a task", async () => {
    const made = await received();
    const task = await db().workItem.findFirstOrThrow({ where: { requestId: made.id } });
    await expect(work.changeTask(h.tech, task.id, { step: "complete", version: task.version, outcome: "Done" })).rejects.toThrow(/laboratory or radiology screen/);
    const [shown] = (await work.myTasks(h.tech, h.branchId)).incoming.filter((r) => r.id === made.id);
    expect(shown.tasks[0].steps).not.toContain("complete");
    expect(shown.tasks[0].screen).toBe(`/laboratory/orders/${made.id}`);
  });
});

describe("radiology", () => {
  const room = async () => (await db().location.create({ data: { branchId: h.branchId, code: `R-${randomUUID().slice(0, 6)}`, name: "Test room", type: "ROOM", departmentId: h.rad } })).id;
  const at = (hours: number) => new Date(Date.now() + 5.5 * 3_600_000 + hours * 3_600_000).toISOString().slice(0, 16);
  const answers = Object.fromEntries(["Could the patient be pregnant?", "Any reaction to contrast before?", "Any metal implant or pacemaker?"].map((q) => [q, "no"]));
  const text = { history: "Cough", technique: "Frontal view", findings: "Clear lungs", impression: "Normal", urgent: false };
  const version = async (id: string) => (await db().imagingStudy.findUnique({ where: { serviceRequestId: id } }))?.version ?? 0;
  const scanned = async () => {
    const made = await order(xray);
    await rad.startScan(h.radTech, made.id, { answers, version: 0 });
    await rad.finishScan(h.radTech, made.id, { films: 1, version: 1 });
    return made;
  };

  it("two bookings of one room at one time: one succeeds, one is told", async () => {
    const roomId = await room();
    const [one, two] = [await order(xray), await order(xray)];
    const book = (id: string, hours: number, v = 0) => rad.bookScan(h.radTech, id, { roomId, at: at(hours), minutes: 30, version: v });
    const { won, lost } = await race(book(one.id, 2), book(two.id, 2.25));
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]).toMatch(/room is taken/);
    const [free, booked] = won[0].serviceRequestId === one.id ? [two.id, one.id] : [one.id, two.id];
    await book(free, 3);
    await expect(book(booked, 4, 0)).rejects.toThrow(/Someone else/);
    await rad.cancelBooking(h.radTech, booked, 1);
    await book(free, 2.25, 1);
    await expect(rad.bookScan(h.radTech, free, { roomId, at: at(-2), minutes: 30, version: 2 })).rejects.toThrow(/has passed/);
    await expect(rad.bookScan(h.tech, free, { roomId, at: at(5), minutes: 30, version: 2 })).rejects.toThrow(/No such order/);
  });

  it("is done by a technician, reported by a radiologist and seen when signed", async () => {
    const made = await order(xray);
    const doctorVisit = await db().visit.findUniqueOrThrow({ where: { id: made.visitId } });
    await db().diagnosis.create({ data: { patientId: made.patientId, visitId: doctorVisit.id, kind: "PROVISIONAL", description: "Bronchitis", recordedById: h.doctor.userId } });
    await expect(rad.startScan(h.radTech, made.id, { answers: {}, version: 0 })).rejects.toThrow(/every safety question/);
    await rad.startScan(h.radTech, made.id, { answers, version: 0 });
    await expect(rad.startScan(h.radTech, made.id, { answers, version: 1 })).rejects.toThrow(/already started/);
    await expect(rad.saveReport(h.radiologist, made.id, { ...text, version: 0 })).rejects.toThrow(/not done yet/);
    await rad.finishScan(h.radTech, made.id, { films: 2, version: await version(made.id) });
    await expect(rad.saveReport(h.radTech, made.id, { ...text, version: 0 })).rejects.toThrow(/permission/);
    const open = await rad.openScan(h.radiologist, made.id);
    expect([open.history, open.state, open.templates[0].name]).toEqual(["Bronchitis\nTired", "DONE", "Chest X-ray, normal"]);
    const draft = await rad.saveReport(h.radiologist, made.id, { ...text, impression: "", version: 0 });
    await expect(rad.signScanReport(h.radiologist, made.id, draft.version)).rejects.toThrow(/findings and an impression/);
    const ready = await rad.saveReport(h.radiologist, made.id, { ...text, version: draft.version });
    expect(await results.resultsOf(h.doctor, made.patientId)).toEqual([]);
    await rad.signScanReport(h.radiologist, made.id, ready.version);
    expect((await results.resultsOf(h.doctor, made.patientId))[0]).toMatchObject({ kind: "radiology", content: { impression: "Normal" } });
    expect((await db().serviceRequest.findUniqueOrThrow({ where: { id: made.id } })).status).toBe("COMPLETED");
    const fixed = await rad.saveReport(h.radiologist, made.id, { ...text, impression: "Normal chest", version: 0, reason: "Wording" });
    await rad.signScanReport(h.radiologist, made.id, fixed.version);
    expect((await results.resultsOf(h.doctor, made.patientId))[0]).toMatchObject({ corrected: true, reason: "Wording" });
  });

  it("an urgent finding is told before the report is signed", async () => {
    const made = await scanned();
    const draft = await rad.saveReport(h.radiologist, made.id, { ...text, urgent: true, version: 0 });
    await expect(rad.signScanReport(h.radiologist, made.id, draft.version)).rejects.toThrow(/marked urgent/);
    await db().serviceRequest.update({ where: { id: made.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    await results.recordNotice(h.radiologist, "radiology", made.id, { toldName: "Dr Test", toldAt: now(), readBack: true });
    await rad.signScanReport(h.radiologist, made.id, draft.version);
  });

  it("an unpaid scan does not start", async () => {
    const priced = await makeService(h, { name: "Priced scan", module: "radiology", category: "IMAGING", departmentId: h.rad, price: 500 });
    const made = await order(priced);
    await expect(rad.startScan(h.radTech, made.id, { answers, version: 0 })).rejects.toThrow(/Payment is due/);
    expect((await rad.scanList(h.radTech, branch(), { state: "TO_BOOK" })).rows.find((r) => r.requestId === made.id)!.paymentDue).toBe(true);
  });

  it("a pregnancy scan needs a complete, signed Form F, and its report never tells the sex", async () => {
    const pregnancy = await makeService(h, { name: "Ultrasound in pregnancy", module: "radiology", category: "ULTRASOUND_PREGNANCY", departmentId: h.rad });
    const made = await order(pregnancy, { visit: await makeVisit(h, { patientId: await makePatient(h, { addressLine: "1 Test Street" }) }) });
    const start = async () => rad.startScan(h.radTech, made.id, { answers, version: 0 });
    await expect(start()).rejects.toThrow(/Form F/);
    const form = {
      relativeName: "Test Relative", address: "1 Test Street", livingSons: "1", livingDaughters: "0", referredBy: "Dr Test", lastPeriod: "", weeks: "20", procedure: FORM_F_PROCEDURES[0], indication: FORM_F_INDICATIONS[1],
      resultTo: "Patient", patientDeclared: true, doctorDeclared: false, date: at(0).slice(0, 10),
    };
    await expect(rad.saveFormF(h.radTech, made.id, { ...form, indication: "Other" }, 0)).rejects.toThrow(/indication from the list/);
    await rad.saveFormF(h.radTech, made.id, form, 0);
    await expect(rad.signFormF(h.radTech, made.id, 1)).rejects.toThrow(/permission/);
    await expect(rad.signFormF(h.radiologist, made.id, 1)).rejects.toThrow(/Still empty: Doctor's declaration/);
    await expect(start()).rejects.toThrow(/Form F/);
    await rad.saveFormF(h.radiologist, made.id, { ...form, doctorDeclared: true }, 1);
    const signed = await rad.signFormF(h.radiologist, made.id, 2);
    await expect(rad.saveFormF(h.radiologist, made.id, form, 3)).rejects.toThrow(/signed and cannot/);
    await expect(db().pcpndtForm.update({ where: { id: signed.id }, data: { content: {} } })).rejects.toThrow(/signed form/);
    expect((await rad.formFRegister(h.radTech, branch())).rows.map((r) => r.id)).toContain(signed.id);
    await saveSetting(h.admin, "radiology.formFDoctor", { hospitalId: h.hospitalId }, "Changed later.");
    const printed = (await rad.printFormF(h.radTech, signed.id)).form.content;
    expect([printed.relativeName, printed.doctorWords?.startsWith("I declare")]).toEqual(["Test Relative", true]);
    await expect(rad.printFormF(other.radTech, signed.id)).rejects.toThrow(/permission/);
    await expect(rad.formFRegister(h.desk, branch())).rejects.toThrow(/permission/);
    await start();
    await rad.finishScan(h.radTech, made.id, { films: 0, version: 1 });
    await expect(rad.saveReport(h.radiologist, made.id, { ...text, findings: "Male foetus", version: 0 })).rejects.toThrow(/law forbids/);
    await rad.saveReport(h.radiologist, made.id, { ...text, findings: "Single live foetus", version: 0 });
    await expect(rad.saveFormF(h.radiologist, (await order(xray)).id, form, 0)).rejects.toThrow(/only for ultrasound/);
  });

  it("the list shows each state, and other hospitals see none of it", async () => {
    const made = await scanned();
    const find = async (state: string) => (await rad.scanList(h.radiologist, branch(), { state })).rows.some((r) => r.requestId === made.id && r.state === state);
    expect([await find("DONE"), await find("REPORTED")]).toEqual([true, false]);
    await rad.saveReport(h.radiologist, made.id, { ...text, version: 0 });
    expect([await find("DONE"), await find("REPORTED")]).toEqual([false, true]);
    await expect(rad.scanList(other.radiologist, branch())).rejects.toThrow(/permission/);
    await expect(rad.openScan(other.radiologist, made.id)).rejects.toThrow(/No such order/);
    const outsider = await actor("RADIOLOGIST", { branchId: h.branchId, departmentId: h.anaes });
    await expect(rad.openScan(outsider, made.id)).rejects.toThrow(/No such order/);
  });
});

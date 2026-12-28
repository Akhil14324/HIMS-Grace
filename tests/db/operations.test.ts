/** Blood storage, staff, infection control, what the hospital owes, and feedback. Everything is fictional. */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import type { Actor } from "@/modules/access/service";
import { addDays, localParts } from "@/modules/appointments/policy";
import * as blood from "@/modules/blood/service";
import { serviceCode } from "@/modules/blood/policy";
import * as leaving from "@/modules/discharge/service";
import * as feedback from "@/modules/feedback/service";
import * as finance from "@/modules/finance/service";
import * as ipd from "@/modules/inpatient/service";
import { emptyLine } from "@/modules/prescribing/policy";
import * as prescribing from "@/modules/prescribing/service";
import * as quality from "@/modules/quality/service";
import { saveSetting } from "@/modules/settings/service";
import * as staff from "@/modules/staff/service";

import { actor, db, makeHospital, makePatient, makeStock, race, short, type TestHospital } from "./support";

const key = () => randomUUID();
const zone = "Asia/Kolkata";
const today = () => localParts(new Date(), zone).date;
const n = (v: { toString(): string } | null | undefined) => Number(v ?? 0);
let h: TestHospital, other: TestHospital, officer: Actor, hr: Actor, manager: Actor, accountant: Actor;
beforeAll(async () => {
  [h, other] = [await makeHospital(), await makeHospital()];
  officer = await actor("QUALITY_OFFICER", { branchId: h.branchId }); hr = await actor("HR_EXECUTIVE", { branchId: h.branchId });
  accountant = await actor("ACCOUNTANT", { branchId: h.branchId }); manager = await actor("DEPARTMENT_MANAGER", { branchId: h.branchId, departmentId: h.gen });
}, 240_000);
const admit = async () => {
  const bed = await db().bed.create({ data: { branchId: h.branchId, locationId: h.ward.id, bedTypeId: h.bedType.id, code: `O-${short()}` } });
  const { id } = await ipd.admit(h.desk, { patientId: await makePatient(h), bedId: bed.id, kind: "PLANNED", departmentId: h.gen, mainDoctorId: h.doctor.userId, diagnosis: "Anaemia (fictional)", attendantName: "T", attendantRelation: "Spouse", attendantPhone: "9000000000", requestKey: key() });
  return db().admission.findUniqueOrThrow({ where: { id } });
};

describe("blood", () => {
  const bag = (group = "A_POS", over: Partial<blood.NewUnit> = {}) => blood.receiveUnit(h.tech, { branchId: h.branchId, number: `BAG-${short()}`, source: "Test blood bank", component: "RED_CELLS", group, collectedOn: "", expiresOn: addDays(today(), 20), volumeMl: "280", tested: true, ...over });
  const ask = async (over: Partial<blood.NewBloodRequest> = {}) => {
    const a = await admit();
    return { a, r: await blood.requestBlood(h.doctor, { encounterId: a.encounterId!, component: "RED_CELLS", units: "1", urgency: "ROUTINE", reason: "Low haemoglobin", neededAt: "", requestKey: key(), ...over }) };
  };
  const version = async (id: string) => (await db().bloodRequest.findUniqueOrThrow({ where: { id } })).version;
  const group = async (id: string, g = "A_POS", confirmed = false, who = h.tech) => blood.recordGroup(who, id, { group: g, confirmed, version: await version(id) });
  const issue = (id: string, unitId: string, reason = "") => blood.issueUnit(h.tech, id, { unitId, takenBy: "Test porter", reason });
  const consent = (id: string) => blood.giveBloodConsent(h.doctor, id, { giver: "PATIENT", language: "English", explained: true });

  it("only tested, unexpired bags come in, once, by the laboratory", async () => {
    for (const bad of [{ tested: false }, { expiresOn: addDays(today(), -1) }, { group: "C" }, { component: "MILK" }, { number: " " }]) await expect(bag("A_POS", bad)).rejects.toThrow();
    for (const who of [h.doctor, h.nurse, h.desk, other.tech]) await expect(blood.receiveUnit(who, { branchId: h.branchId, number: "X", source: "x", component: "RED_CELLS", group: "A_POS", collectedOn: "", expiresOn: addDays(today(), 5), volumeMl: "", tested: true })).rejects.toThrow(/permission/);
    const one = await bag("O_POS", { number: "same-1" });
    await expect(bag("O_POS", { number: "SAME-1" })).rejects.toThrow(/already recorded/);
    const stock = await blood.bloodStock(h.nurse, h.branchId);
    expect(stock.find((u) => u.id === one.id)).toMatchObject({ number: "SAME-1", expired: false, soon: false });
    await blood.discardUnit(h.tech, one.id, { reason: "Bag damaged", version: 1 });
    expect((await blood.bloodStock(h.tech, h.branchId)).some((u) => u.id === one.id)).toBe(false);
  });

  it("goes from the doctor's request to the bedside, is charged once, and never to the wrong patient", async () => {
    const [good, wrong] = [await bag("A_POS"), await bag("B_POS")];
    const service = await db().service.findUniqueOrThrow({ where: { code: serviceCode("RED_CELLS") } });
    await db().price.create({ data: { priceListId: h.priceListId, serviceId: service.id, amount: 1500, effectiveFrom: new Date(Date.now() - 86_400_000) } });
    const { a, r } = await ask();
    for (const who of [h.nurse, h.tech, h.surgeon]) await expect(blood.requestBlood(who, { encounterId: a.encounterId!, component: "RED_CELLS", units: "1", urgency: "ROUTINE", reason: "x", neededAt: "", requestKey: key() })).rejects.toThrow();
    // Seen by the laboratory and by those who treat the patient.
    expect((await blood.bloodRequests(h.tech, h.branchId)).some((x) => x.id === r.id)).toBe(true);
    expect((await blood.bloodRequests(h.nurse, h.branchId)).some((x) => x.id === r.id)).toBe(true);
    expect([await blood.getBloodRequest(h.anaesthetist, r.id), await blood.getBloodRequest(h.admin, r.id), await blood.getBloodRequest(other.tech, r.id).catch(() => null)]).toEqual([null, null, null]);

    await expect(issue(r.id, good.id)).rejects.toThrow(/group first|not tested/);
    await expect(blood.reserveUnit(h.tech, r.id, { unitId: good.id, result: "yes" })).rejects.toThrow(/group first/);
    await expect(group(r.id, "A_POS", false, h.nurse)).rejects.toThrow(/permission/);
    await group(r.id);
    expect((await blood.getBloodRequest(h.tech, r.id))!.stock.map((u) => u.id)).toContain(good.id);
    expect((await blood.getBloodRequest(h.tech, r.id))!.stock.map((u) => u.id)).not.toContain(wrong.id);
    await expect(issue(r.id, good.id)).rejects.toThrow(/Match this bag/);
    await expect(blood.reserveUnit(h.tech, r.id, { unitId: wrong.id, result: "yes" })).rejects.toThrow(/must not be given/);
    await expect(issue(r.id, wrong.id, "I insist")).rejects.toThrow(/must not be given/);
    await expect(blood.reserveUnit(h.tech, r.id, { unitId: good.id, result: "" })).rejects.toThrow(/cross-match/);
    expect(await blood.reserveUnit(h.tech, r.id, { unitId: good.id, result: "yes" })).toBe(true);
    // Kept for this patient, so nobody else can take it.
    const second = await ask();
    await group(second.r.id);
    await expect(blood.reserveUnit(h.tech, second.r.id, { unitId: good.id, result: "yes" })).rejects.toThrow(/taken/);

    const { won, lost } = await race(issue(r.id, good.id), issue(r.id, good.id));
    expect([won.length, lost.length, won[0].priced]).toEqual([1, 1, true]);
    const given = won[0].id;
    const charges = () => db().charge.findMany({ where: { accountId: a.accountId, serviceId: service.id } });
    expect((await charges()).map((c) => n(c.total))).toEqual([1500]);

    const start = (over = {}, who = h.nurse) => blood.startTransfusion(who, given, { checkedById: h.nurse2.userId, sameNumber: good.number, ...over });
    await expect(start()).rejects.toThrow(/consent/);
    await expect(blood.giveBloodConsent(h.nurse, r.id, { giver: "PATIENT", language: "English", explained: true })).rejects.toThrow();
    await consent(r.id); await consent(r.id);
    expect(await db().procedureConsent.count({ where: { visitId: a.visitId, kind: "BLOOD" } })).toBe(1);
    await expect(start({ checkedById: h.nurse.userId })).rejects.toThrow(/second doctor or nurse/);
    await expect(start({ checkedById: h.cashier.userId })).rejects.toThrow(/second doctor or nurse/);
    await expect(start({ sameNumber: wrong.number })).rejects.toThrow(/Do not start/);
    await expect(start({}, h.tech)).rejects.toThrow();
    await start({ sameNumber: good.number.toLowerCase() });
    await expect(blood.takeBackUnit(h.tech, given, "x")).rejects.toThrow(/was started/);
    await expect(blood.closeRequest(h.doctor, r.id, "x")).rejects.toThrow(/still with the ward/);
    await expect(blood.finishTransfusion(h.nurse, given, { givenMl: "280", reaction: "yes", details: "" })).rejects.toThrow(/What happened/);
    await blood.finishTransfusion(h.nurse, given, { givenMl: "280", reaction: "yes", details: "Mild fever, stopped and settled" });
    expect(await db().bloodRequest.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "DONE" });
    expect(await db().bloodUnit.findUniqueOrThrow({ where: { id: good.id } })).toMatchObject({ status: "TRANSFUSED" });
    expect(JSON.stringify(await db().auditLog.findMany({ where: { patientId: a.patientId } }))).not.toMatch(/fever|haemoglobin/);
  }, 60_000);

  it("a different group than before is stopped until a Pathologist confirms it", async () => {
    const { a, r } = await ask();
    await group(r.id, "A_POS");
    const again = await blood.requestBlood(h.doctor, { encounterId: a.encounterId!, component: "PLASMA", units: "1", urgency: "URGENT", reason: "Bleeding", neededAt: "", requestKey: key() });
    await expect(group(again.id, "O_POS")).rejects.toThrow(/earlier test says A positive/);
    await expect(group(again.id, "O_POS", true)).rejects.toThrow(/Pathologist/);
    await group(again.id, "O_POS", true, h.pathologist);
  });

  it("in an emergency only blood that suits everybody, with a reason; an unused bag comes back and the charge with it", async () => {
    const { a, r } = await ask({ urgency: "EMERGENCY" });
    const [any, notAny] = [await bag("O_NEG"), await bag("A_NEG")];
    await expect(issue(r.id, notAny.id, "Bleeding")).rejects.toThrow(/only O red cells/);
    await expect(issue(r.id, any.id)).rejects.toThrow(/Write why/);
    const { id } = await issue(r.id, any.id, "Bleeding, no time to match");
    expect(await blood.takeBackUnit(h.tech, id, "Bleeding stopped")).toBe("stock");
    expect((await db().charge.findMany({ where: { accountId: a.accountId, sourceType: { startsWith: "blood" } } })).reduce((t, c) => t + n(c.total), 0)).toBe(0);
    const late = await issue(r.id, any.id, "Bleeding again");
    await db().$executeRaw`UPDATE blood_issue SET "createdAt" = now() - interval '2 hours' WHERE "id" = ${late.id}::uuid`;
    expect(await blood.takeBackUnit(h.tech, late.id, "Too late")).toBe("discarded");
    expect(await db().bloodUnit.findUniqueOrThrow({ where: { id: any.id } })).toMatchObject({ status: "DISCARDED" });
  });

  it("a bag that does not match goes back into stock; an open request holds the discharge; closing frees the bags", async () => {
    const { a, r } = await ask({ units: "2" });
    await group(r.id);
    const [no, yes] = [await bag("A_POS"), await bag("O_POS")];
    expect(await blood.reserveUnit(h.tech, r.id, { unitId: no.id, result: "no" })).toBe(false);
    expect(await db().bloodUnit.findUniqueOrThrow({ where: { id: no.id } })).toMatchObject({ status: "AVAILABLE", requestId: null });
    await expect(issue(r.id, no.id)).rejects.toThrow();
    await blood.reserveUnit(h.tech, r.id, { unitId: yes.id, result: "yes" });
    const step = async () => (await leaving.progressOf([await db().admission.findUniqueOrThrow({ where: { id: a.id } })])).get(a.id)!.steps.find((s) => s.step === "TESTS")!;
    expect(await step()).toMatchObject({ done: false, detail: "a blood request" });
    await expect(blood.closeRequest(h.nurse, r.id, "x")).rejects.toThrow();
    await blood.closeRequest(h.doctor, r.id, "Improved");
    expect((await step()).done).toBe(true);
    expect(await db().bloodUnit.findUniqueOrThrow({ where: { id: yes.id } })).toMatchObject({ status: "AVAILABLE", requestId: null });
    expect(await db().bloodRequest.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CANCELLED" });
    // The patient's own group is offered first; O negative, kept for emergencies, last.
    const next = await ask();
    await bag("O_NEG", { expiresOn: addDays(today(), 1) }); await bag("A_NEG", { expiresOn: addDays(today(), 2) }); await group(next.r.id);
    const offered = (await blood.getBloodRequest(h.tech, next.r.id))!.stock.map((u) => u.group);
    expect([offered[0], offered.at(-1), offered.lastIndexOf("A_POS") < offered.indexOf("A_NEG")]).toEqual(["A_POS", "O_NEG", true]);
    // The test results themselves can never be rewritten.
    await expect(db().crossmatch.updateMany({ where: { requestId: r.id }, data: { compatible: true } })).rejects.toThrow();
  });
});

describe("staff", () => {
  const input = (over: Partial<staff.StaffInput> = {}): staff.StaffInput => ({ number: `S-${short()}`, name: `Test Person ${short()}`, designation: "Nurse", departmentId: h.gen, phone: "", emergencyContact: "", employment: "PERMANENT", joinedOn: "2020-01-01", leftOn: "", registrationNumber: "", registrationValidTo: "", employeeId: "", ...over });
  const loginOf = async (who: Actor) => (await db().user.findUniqueOrThrow({ where: { id: who.userId } })).employeeId!;
  let day8: string, night: string;
  beforeAll(async () => {
    for (const s of [["DAY", "08:00", "8"], ["EVE", "16:00", "8"], ["NIGHT", "20:00", "12"]]) await staff.saveShift(hr, h.branchId, { code: s[0], name: s[0], start: s[1], hours: s[2], isActive: true, version: 0 });
    const all = await staff.shiftsOf(h.branchId);
    [day8, night] = ["DAY", "NIGHT"].map((c) => all.find((s) => s.code === c)!.id);
  });
  const plan = (ids: string[], shiftId: string, from: string, to = from, who = hr) => staff.assignShifts(who, h.branchId, { staffIds: ids, shiftId, from, to });

  it("are kept by HR for the branch and by a manager for their own department", async () => {
    const [mine, theirs] = [await staff.addStaff(hr, h.branchId, input()), await staff.addStaff(hr, h.branchId, input({ departmentId: h.surg, registrationValidTo: addDays(today(), 10) }))];
    expect((await staff.listStaff(hr, h.branchId)).find((s) => s.id === theirs.id)).toMatchObject({ licence: "soon" });
    const seen = (await staff.listStaff(manager, h.branchId)).map((s) => s.id);
    expect([seen.includes(mine.id), seen.includes(theirs.id)]).toEqual([true, false]);
    await expect(staff.getStaff(manager, theirs.id)).rejects.toThrow(/permission/);
    await expect(staff.addStaff(manager, h.branchId, input({ departmentId: h.surg }))).rejects.toThrow(/own department/);
    await expect(staff.saveShift(manager, h.branchId, { code: "X", name: "X", start: "08:00", hours: "8", isActive: true, version: 0 })).rejects.toThrow(/whole branch/);
    for (const who of [h.doctor, h.desk, other.admin, await actor("HR_EXECUTIVE", { branchId: other.branchId })]) await expect(staff.listStaff(who, h.branchId)).rejects.toThrow(/permission/);
    await expect(staff.addStaff(hr, h.branchId, input({ number: mine.number.toLowerCase() }))).rejects.toThrow(/staff number/);
    await expect(staff.addStaff(hr, h.branchId, input({ employeeId: await loginOf(other.nurse) }))).rejects.toThrow(/No login of this hospital/);
    for (const bad of [{ name: "" }, { joinedOn: "2026-02-31" }, { leftOn: "2019-01-01" }, { departmentId: other.gen }, { phone: "abc" }]) await expect(staff.addStaff(hr, h.branchId, input(bad))).rejects.toThrow();
  });

  it("nobody is planned twice, on leave, without rest or too many days in a row, and a plan is saved whole or not at all", async () => {
    const [a, b] = [await staff.addStaff(hr, h.branchId, input()), await staff.addStaff(hr, h.branchId, input())];
    const d = (i: number) => addDays(today(), 10 + i);
    expect(await plan([a.id, b.id], day8, d(0), d(2))).toBe(6);
    expect(await plan([a.id, b.id], day8, d(0), d(2))).toBe(0);
    await expect(plan([a.id], night, d(2))).rejects.toThrow(/rest less than 8 hours/);
    const before = await db().rosterEntry.count({ where: { staffId: b.id } });
    // Fine for the first days, too long at the end: nothing at all is kept.
    await expect(plan([b.id], day8, d(3), d(8))).rejects.toThrow(/more than 6 days in a row/);
    expect(await db().rosterEntry.count({ where: { staffId: b.id } })).toBe(before);
    await expect(plan([a.id], day8, addDays(today(), -5))).rejects.toThrow(/passed/);
    const week = await staff.roster(hr, h.branchId, d(0));
    expect(week.people.find((p) => p.id === a.id)!.cells.map((c) => c.shifts.map((s) => s.shift.code).join())).toEqual(["DAY", "DAY", "DAY", "", "", "", ""]);
    const outsider = await staff.addStaff(hr, h.branchId, input({ departmentId: h.surg }));
    await expect(plan([outsider.id], day8, d(0), d(0), manager)).rejects.toThrow(/from the list/);
    const entry = await db().rosterEntry.findFirstOrThrow({ where: { staffId: a.id, cancelledAt: null }, orderBy: { day: "asc" } });
    await staff.removeShift(manager, entry.id, "Swapped");
    await expect(staff.removeShift(manager, entry.id, "x")).rejects.toThrow(/already/);
    // Two planners at once cannot give one person two shifts at the same time.
    const { won, lost } = await race(plan([a.id], day8, d(20)), plan([a.id], night, d(20)));
    expect([won.length, lost.length]).toEqual([1, 1]);
  });

  it("everyone marks their own arrival and asks for leave; somebody else decides, after the shifts are covered", async () => {
    await expect(staff.askLeave(h.nurse, { type: "Casual leave", from: today(), to: "", reason: "x", requestKey: key() })).rejects.toThrow(/not linked/);
    const me = await staff.addStaff(hr, h.branchId, input({ employeeId: await loginOf(h.nurse) }));
    await staff.addStaff(hr, h.branchId, input({ employeeId: await loginOf(manager) }));
    await expect(staff.clockSelf(h.nurse, "out")).rejects.toThrow(/not marked your arrival/);
    const { won } = await race(staff.clockSelf(h.nurse, "in"), staff.clockSelf(h.nurse, "in"));
    expect(won).toHaveLength(1);
    await staff.clockSelf(h.nurse, "out");
    await expect(staff.clockSelf(h.nurse, "in")).rejects.toThrow(/already marked/);
    expect((await staff.myself(h.nurse))!.attendance).toMatchObject({ status: "PRESENT", outAt: expect.any(Date) });

    const from = addDays(today(), 40);
    await plan([me.id], day8, from);
    const ask = (who: Actor, start = from) => staff.askLeave(who, { type: "Casual leave", from: start, to: addDays(start, 1), reason: "Family", requestKey: key() });
    const leave = await ask(h.nurse);
    await expect(ask(h.nurse, addDays(from, 1))).rejects.toThrow(/already have leave/);
    const own = await ask(manager);
    const listed = await staff.leaveToDecide(manager, h.branchId);
    expect(listed.find((l) => l.id === leave.id)).toMatchObject({ shifts: 1 });
    expect(listed.some((l) => l.id === own.id)).toBe(false);
    const decide = (who: Actor, id: string, over = {}) => staff.decideLeave(who, id, { approve: true, note: "", version: 1, ...over });
    await expect(decide(manager, own.id)).rejects.toThrow(/Somebody else decides/);
    await expect(decide(manager, leave.id)).rejects.toThrow(/1 shift planned/);
    await staff.removeShift(manager, (await db().rosterEntry.findFirstOrThrow({ where: { staffId: me.id, cancelledAt: null } })).id, "Leave");
    await decide(manager, leave.id);
    await expect(plan([me.id], day8, from)).rejects.toThrow(/on leave/);
    await expect(decide(hr, own.id, { approve: false })).rejects.toThrow(/Why it is refused/);
    await expect(staff.cancelLeave(manager, leave.id)).rejects.toThrow(/No such request/);
    await staff.cancelLeave(h.nurse, leave.id);
    expect(await plan([me.id], day8, from)).toBe(1);

    const mark = (over = {}) => staff.markAttendance(manager, me.id, { date: addDays(today(), -1), status: "PRESENT", in: "20:00", out: "08:00", note: "", version: 0, ...over });
    await mark();
    const row = await db().attendance.findFirstOrThrow({ where: { staffId: me.id, day: new Date(`${addDays(today(), -1)}T00:00:00Z`) } }).catch(() => null);
    if (row) expect(row.outAt!.getTime() - row.inAt!.getTime()).toBe(12 * 3_600_000);
    await expect(mark()).rejects.toThrow(/Someone else changed/);
    await expect(mark({ date: addDays(today(), 1) })).rejects.toThrow(/not come yet/);
  }, 60_000);
});

describe("infection control and quality", () => {
  const infection = (over = {}) => ({ kind: "URINARY_CATHETER", onsetOn: today(), organism: "", multiResistant: true, isolation: true, details: "Fever after the catheter", notifiable: false, authorityToldOn: "", authorityReference: "", requestKey: key(), ...over });
  it("cases come from the ward, are seen by those concerned, and are closed by the Quality Officer", async () => {
    const a = await admit();
    const made = await quality.reportInfection(h.nurse, h.branchId, { ...infection(), admissionId: a.id });
    expect(made).toMatchObject({ admissionId: a.id, departmentId: h.gen });
    expect(await quality.inIsolation([a.id])).toEqual(new Set([a.id]));
    const sees = async (who: Actor) => (await quality.infections(who, h.branchId)).some((c) => c.id === made.id);
    expect([await sees(officer), await sees(h.doctor), await sees(h.pathologist)]).toEqual([true, true, false]);
    for (const who of [h.desk, h.cashier, other.admin]) await expect(sees(who)).rejects.toThrow(/permission/);
    await expect(quality.reportInfection(h.nurse, h.branchId, { ...infection(), uhid: "X" })).rejects.toThrow(/admission/);
    await expect(quality.reportInfection(h.surgeon, h.branchId, { ...infection(), admissionId: a.id })).rejects.toThrow();
    const { uhid } = await db().patient.findUniqueOrThrow({ where: { id: a.patientId } });
    expect(await quality.reportInfection(officer, h.branchId, { ...infection({ notifiable: true }), uhid: uhid.toLowerCase() })).toMatchObject({ admissionId: a.id });
    await expect(quality.closeInfection(h.nurse, made.id, { note: "x", version: 1 })).rejects.toThrow(/permission/);
    await expect(quality.updateInfection(h.doctor, made.id, { ...infection(), version: 1 })).rejects.toThrow(/permission/);
    await quality.updateInfection(h.nurse, made.id, { ...infection({ notifiable: true, organism: "E. coli" }), version: 1 });
    await expect(quality.closeInfection(officer, made.id, { note: "Cured", version: 2 })).rejects.toThrow(/authority has not been told/);
    await quality.updateInfection(officer, made.id, { ...infection({ notifiable: true, authorityToldOn: today() }), version: 2 });
    await quality.closeInfection(officer, made.id, { note: "Cured", version: 3 });
    expect((await quality.infections(officer, h.branchId, true)).find((c) => c.id === made.id)).toMatchObject({ isolation: false, closeNote: "Cured" });
  });

  it("who was exposed is seen only by the reporter and the Quality Officer", async () => {
    const report = await quality.reportExposure(h.nurse, h.branchId, { personName: "Test Cleaner", departmentId: h.gen, kind: "NEEDLE_STICK", occurredAt: `${today()}T00:00`, description: "Needle in the bin bag", actionTaken: "Washed", followUpOn: addDays(today(), 30), requestKey: key() });
    const sees = async (who: Actor) => (await quality.exposures(who, h.branchId)).some((r) => r.id === report.id);
    expect([await sees(h.nurse), await sees(officer), await sees(h.nurse2), await sees(manager)]).toEqual([true, true, false, false]);
    await expect(quality.closeExposure(h.nurse, report.id, { note: "x", version: 1 })).rejects.toThrow(/permission/);
    await quality.closeExposure(officer, report.id, { note: "Tests negative", version: 1 });
  });

  it("an audit answers every question, and a no needs an action that is followed up", async () => {
    await quality.saveTopic(officer, h.branchId, { title: "Hand washing", questions: "Soap is there\nHands are washed\nHands are washed\n", isActive: true, version: 0 });
    await expect(quality.saveTopic(officer, h.branchId, { title: "hand WASHING", questions: "x", isActive: true, version: 0 })).rejects.toThrow(/already/);
    const [topic] = await quality.auditTopics(officer, h.branchId);
    expect(topic.questions).toEqual(["Soap is there", "Hands are washed"]);
    const record = (over: Partial<quality.AuditInput> = {}) => quality.recordAuditOf(officer, h.branchId, { topicId: topic.id, departmentId: h.gen, doneOn: today(), answers: [{ question: "Soap is there", answer: "YES" }, { question: "Hands are washed", answer: "NO" }], finding: "", action: "Teach again", actionDueOn: addDays(today(), 7), requestKey: key(), ...over });
    await expect(record({ answers: [{ question: "Soap is there", answer: "YES" }] })).rejects.toThrow(/every question/);
    await expect(record({ action: "", actionDueOn: "" })).rejects.toThrow(/will be done/);
    const { id } = await record();
    expect((await quality.audits(manager, h.branchId)).find((r) => r.id === id)).toMatchObject({ percent: 50, late: false, mayFinish: false });
    expect((await quality.audits(h.surgeon, h.branchId)).some((r) => r.id === id)).toBe(false);
    await quality.finishAction(officer, id, { note: "Taught", version: 1 });
    await expect(quality.finishAction(officer, id, { note: "x", version: 2 })).rejects.toThrow();
  });

  it("lists antibiotics that run too long", async () => {
    const a = await admit();
    const { itemId } = await makeStock(h, { item: { name: "Test antibiotic", isAntibiotic: true } });
    await prescribing.issuePrescription(h.doctor, { admissionId: a.id }, { version: 0, lines: [emptyLine({ itemId, medicineName: "Test antibiotic", dose: "1", doseUnit: "tablet", morning: "1", days: "5", route: "Oral" })] });
    expect((await quality.antibioticsToReview(officer, h.branchId)).rows.some((r) => r.admissionId === a.id)).toBe(false);
    await db().$executeRaw`UPDATE prescription SET "issuedAt" = now() - interval '80 hours' WHERE "admissionId" = ${a.id}::uuid`;
    const mine = async () => (await quality.antibioticsToReview(officer, h.branchId)).rows.find((r) => r.admissionId === a.id);
    expect(await mine()).toMatchObject({ medicine: "Test antibiotic", days: 3 });
    await saveSetting(h.admin, "quality.antibioticReviewHours", { hospitalId: h.hospitalId }, "96");
    expect(await mine()).toBeUndefined();
    await expect(quality.antibioticsToReview(h.doctor, h.branchId)).rejects.toThrow(/permission/);
  });
});

describe("what the hospital owes", () => {
  let vendorId: string;
  const receipt = (total: number, daysAgo = 40) => db().goodsReceipt.create({ data: { number: `T-${short()}`, storeId: h.stores.central.id, vendorId, invoiceNumber: short(), invoiceDate: new Date(`${addDays(today(), -daysAgo)}T00:00:00Z`), total } });
  beforeAll(async () => { vendorId = (await db().vendor.create({ data: { hospitalId: h.hospitalId, name: `Test supplier ${short()}`, paymentDays: 30 } })).id; });
  const pay = (lines: finance.PaymentInput["lines"], over: Partial<finance.PaymentInput> = {}, who = accountant) => finance.enterPayment(who, h.branchId, { vendorId, lines, mode: "BANK", reference: "UTR-1", paidOn: today(), note: "", requestKey: key(), ...over });
  const account = async () => (await finance.supplierAccount(accountant, h.branchId, vendorId))!;

  it("goods received are owed, goods sent back lower it, and nothing is ever paid twice", async () => {
    const [old, fresh] = [await receipt(1000), await receipt(500, 1)];
    const back = await db().vendorReturn.create({ data: { number: `T-${short()}`, storeId: h.stores.central.id, vendorId, reason: "Damaged", total: 200 } });
    expect(await account()).toMatchObject({ open: expect.arrayContaining([expect.objectContaining({ id: old.id, overdue: true }), expect.objectContaining({ id: fresh.id, overdue: false })]) });
    expect(n((await account()).owed)).toBe(1300);
    for (const who of [h.cashier, h.storeKeeper, h.billingHead, await actor("ACCOUNTANT", { branchId: other.branchId })]) await expect(pay([{ kind: "receipt", id: old.id, amount: "1" }], {}, who)).rejects.toThrow(/permission/);
    await expect(pay([{ kind: "receipt", id: old.id, amount: "1000.01" }])).rejects.toThrow(/only ₹1000.00 is open/);
    await expect(pay([{ kind: "return", id: back.id, amount: "200" }])).rejects.toThrow(/sent back are worth more/);
    await expect(pay([{ kind: "receipt", id: old.id, amount: "10" }], { reference: "" })).rejects.toThrow(/Reference/);
    const lines = [{ kind: "receipt", id: old.id, amount: "1000" }, { kind: "return", id: back.id, amount: "200" }];
    const { won, lost } = await race(pay(lines), pay(lines));
    expect([won.length, lost.length, n(won[0].amount)]).toEqual([1, 1, 800]);
    const { id } = won[0];
    // It waits: the bills are held, but nothing is paid until somebody else approves.
    expect(n((await account()).owed)).toBe(500);
    await expect(finance.decidePayment(accountant, id, { approve: true, note: "", version: 1 })).rejects.toThrow(/permission/);
    await finance.decidePayment(h.billingHead, id, { approve: true, note: "", version: 1 });
    await expect(finance.decidePayment(h.admin, id, { approve: false, note: "x", version: 2 })).rejects.toThrow(/already decided/);
    await expect(finance.cancelPayment(accountant, id, { reason: "Bounced", version: 2 })).rejects.toThrow(/permission/);
    await finance.cancelPayment(h.billingHead, id, { reason: "Cheque bounced", version: 2 });
    expect(n((await account()).owed)).toBe(1300);
    // The database itself refuses to change what was paid, or one person doing both.
    await expect(db().supplierPayment.update({ where: { id }, data: { amount: 1 } })).rejects.toThrow(/only be decided or cancelled/);
    const mine = await pay([{ kind: "receipt", id: fresh.id, amount: "500" }]);
    await expect(db().supplierPayment.update({ where: { id: mine.id }, data: { status: "APPROVED", decidedById: accountant.userId, decidedAt: new Date() } })).rejects.toThrow(/two_people/);
    await finance.cancelPayment(accountant, mine.id, { reason: "Typed wrong", version: 1 });
  });

  it("other expenses are entered once, paid in parts, and cancelled only while unpaid", async () => {
    const add = (over: Partial<finance.ExpenseInput> = {}) => finance.addExpense(accountant, h.branchId, { vendorId: "", payeeName: "Test power company", category: "Electricity", description: "December", invoiceNumber: "E-1", invoiceDate: today(), dueOn: addDays(today(), 10), amount: "1180", taxAmount: "180", requestKey: key(), ...over });
    const e = await add();
    await expect(add({ invoiceNumber: "e-1", payeeName: "TEST power company" })).rejects.toThrow(/already entered/);
    for (const bad of [{ amount: "0" }, { amount: "" }, { taxAmount: "1180" }, { category: "Bribes" }, { invoiceDate: addDays(today(), 1) }, { dueOn: addDays(today(), -1) }, { vendorId: randomUUID() }]) await expect(add({ invoiceNumber: short(), ...bad })).rejects.toThrow();
    const part = await pay([{ kind: "expense", id: e.id, amount: "500" }], { vendorId: "", expenseId: e.id, mode: "CASH", reference: "" });
    await finance.decidePayment(h.admin, part.id, { approve: true, note: "", version: 1 });
    expect((await finance.expenses(accountant, h.branchId)).rows.find((r) => r.id === e.id)).toMatchObject({ state: "Partly paid" });
    await expect(finance.cancelExpense(accountant, e.id, { reason: "x", version: 1 })).rejects.toThrow(/Cancel the payment first/);
    expect(n((await finance.payables(h.admin, h.branchId)).rows.find((r) => r.key === e.id)?.owed)).toBe(680);
    await expect(finance.payables(h.doctor, h.branchId)).rejects.toThrow(/permission/);
  });
});

describe("feedback", () => {
  const say = (who: Actor, over: Partial<feedback.ConcernInput> = {}) => feedback.addConcern(who, h.branchId, { kind: "COMPLAINT", category: "Waiting time", departmentId: h.gen, uhid: "", personName: "Test Visitor", phone: "", urgent: false, channel: "In person", description: "Waited two hours", requestKey: key(), ...over });
  const step = async (who: Actor, id: string, s: string, over = {}) => feedback.handleConcern(who, id, { step: s, version: (await db().concern.findUniqueOrThrow({ where: { id } })).version, ...over });

  it("a complaint has a time limit, somebody who answers it, and a history that cannot be rewritten", async () => {
    const c = await say(h.desk), elsewhere = await say(h.desk, { departmentId: h.surg, urgent: true });
    expect(Math.round((c.dueAt!.getTime() - Date.now()) / 3_600_000)).toBe(72);
    expect(Math.round((elsewhere.dueAt!.getTime() - Date.now()) / 3_600_000)).toBe(24);
    expect((await say(h.desk, { kind: "PRAISE" })).dueAt).toBeNull();
    const sees = async (who: Actor) => (await feedback.concerns(who, h.branchId)).map((r) => r.id);
    expect(await sees(officer)).toEqual(expect.arrayContaining([c.id, elsewhere.id]));
    expect((await sees(manager)).includes(c.id) && !(await sees(manager)).includes(elsewhere.id)).toBe(true);
    expect(await sees(h.nurse)).toEqual([]);
    for (const who of [h.doctor, h.cashier, other.admin]) await expect(sees(who)).rejects.toThrow(/permission/);
    await expect(step(h.desk, c.id, "resolve", { text: "x" })).rejects.toThrow(/permission/);
    await expect(step(manager, elsewhere.id, "note", { text: "x" })).rejects.toThrow(/permission/);
    await expect(step(manager, c.id, "assign", { userId: other.doctor.userId })).rejects.toThrow(/Choose who/);
    // A doctor has no feedback permission, but what was given to them opens for them.
    await step(manager, c.id, "assign", { userId: h.doctor.userId });
    expect(await sees(h.doctor)).toEqual([c.id]);
    expect(await feedback.concernsOfMine(h.doctor, h.branchId)).toBe(1);
    expect(await feedback.getConcern(h.doctor, elsewhere.id)).toBeNull();
    await expect(step(h.doctor, c.id, "resolve")).rejects.toThrow(/found and answered/);
    await step(h.doctor, c.id, "resolve", { text: "Explained, second doctor from Monday" });
    await step(officer, c.id, "reopen", { text: "Not satisfied" });
    await step(officer, c.id, "resolve", { text: "Called back" });
    await step(officer, c.id, "close");
    await expect(step(officer, c.id, "note", { text: "x" })).rejects.toThrow(/already answered/);
    const full = (await feedback.getConcern(officer, c.id))!;
    expect([full.status, full.timesReopened, full.events.map((e) => e.type)]).toEqual(["CLOSED", 1, ["received", "assigned", "resolved", "reopened", "resolved", "closed"]]);
    await expect(db().concernEvent.deleteMany({ where: { concernId: c.id } })).rejects.toThrow();
  });

  it("ratings use the hospital's questions, and may leave some out", async () => {
    const rate = (answers: { question: string; score: string }[], who = h.desk) => feedback.addRating(who, h.branchId, { answers, departmentId: "", uhid: "", channel: "Paper form", comment: "Kind nurses", requestKey: key() });
    await expect(rate([])).rejects.toThrow(/at least one/);
    await expect(rate([{ question: "Doctors", score: "6" }])).rejects.toThrow(/1 to 5/);
    await expect(rate([{ question: "Doctors", score: "4" }], h.cashier)).rejects.toThrow(/permission/);
    await rate([{ question: "Doctors", score: "4" }, { question: "Nursing", score: "5" }, { question: "Invented", score: "1" }]);
    await rate([{ question: "Doctors", score: "3" }]);
    const s = await feedback.ratingSummary(officer, h.branchId);
    expect(s).toMatchObject({ count: 2, questions: expect.arrayContaining([{ question: "Doctors", average: 3.5, answers: 2 }, { question: "Nursing", average: 5, answers: 1 }]) });
    await expect(feedback.addConcern(h.desk, h.branchId, { kind: "COMPLAINT", category: "Other", departmentId: "", uhid: "NOBODY-1", personName: "", phone: "", urgent: false, channel: "Phone", description: "x", requestKey: key() })).rejects.toThrow(/no patient/);
  });
});

/**
 * FICTIONAL staff records, rosters, blood, infection control, bills to pay and feedback, so that these
 * screens of a demonstration are not empty. Everything goes through the application's services. Safe to
 * repeat: each part is skipped where a branch has it already.
 */
import { randomUUID } from "node:crypto";

import type { Actor } from "../../src/modules/access/service";
import { addDays, localParts } from "../../src/modules/appointments/policy";
import * as blood from "../../src/modules/blood/service";
import * as feedback from "../../src/modules/feedback/service";
import * as finance from "../../src/modules/finance/service";
import * as quality from "../../src/modules/quality/service";
import * as staff from "../../src/modules/staff/service";
import { getDb } from "../../src/server/db/client";

export interface OperationsTeam {
  number: number;
  branch: { id: string; departments: Map<string, string> };
  admin: Actor; desk: Actor; nurse: Actor; surgeon: Actor; technician: Actor; manager: Actor; head: Actor; officer: Actor; hr: Actor; accountant: Actor;
}

const DESIGNATION: Record<string, string> = {
  DOCTOR: "Doctor", NURSE: "Nurse", RECEPTIONIST: "Front desk", LAB_TECHNICIAN: "Laboratory technician", PATHOLOGIST: "Pathologist", RADIOLOGIST: "Radiologist", RADIOLOGY_TECHNICIAN: "X-ray technician", PHARMACIST: "Pharmacist",
  BILLING_EXECUTIVE: "Billing", BILLING_HEAD: "Billing head", CASHIER: "Cashier", STORE_KEEPER: "Store keeper", INSURANCE_EXECUTIVE: "Insurance desk", DEPARTMENT_MANAGER: "Department manager", QUALITY_OFFICER: "Quality officer", HR_EXECUTIVE: "HR", ACCOUNTANT: "Accountant",
};
const TOPICS: [string, string[]][] = [
  ["Hand washing (demo)", ["Soap and water or hand rub are at every bed", "Hands are washed before touching a patient", "Hands are washed after touching a patient"]],
  ["Medical waste (demo)", ["Coloured bins are in place", "Needles go into the puncture-proof box", "Bins are not more than three quarters full"]],
];
/** [group, kind, days until it expires] */
const BAGS: [string, string, number][] = [
  ["O_NEG", "RED_CELLS", 21], ["O_NEG", "RED_CELLS", 3], ["O_POS", "RED_CELLS", 25], ["O_POS", "RED_CELLS", 18], ["A_POS", "RED_CELLS", 20], ["A_POS", "RED_CELLS", 12], ["B_POS", "RED_CELLS", 15], ["B_POS", "RED_CELLS", 30], ["AB_POS", "RED_CELLS", 9],
  ["O_POS", "PLATELETS", 4], ["B_POS", "PLATELETS", 3], ["AB_POS", "PLASMA", 200], ["A_POS", "PLASMA", 180],
];

export async function operationsUnderWay(team: OperationsTeam): Promise<void> {
  const db = getDb(), branchId = team.branch.id, department = (code: string) => team.branch.departments.get(code)!;
  const { timezone, hospitalId } = await db.branch.findUniqueOrThrow({ where: { id: branchId }, select: { timezone: true, hospitalId: true } });
  const today = localParts(new Date(), timezone).date, key = () => randomUUID();

  if (!(await db.staffMember.count({ where: { branchId } }))) {
    for (const [code, name, start, hours] of [["DAY", "Day shift", "08:00", "8"], ["EVE", "Evening shift", "16:00", "8"], ["NIGHT", "Night shift", "20:00", "12"]]) await staff.saveShift(team.hr, branchId, { code, name, start, hours, isActive: true, version: 0 });
    const people = await db.user.findMany({
      where: { status: "ACTIVE", employeeId: { startsWith: "DEMO" }, staffMember: null, userRoles: { some: { revokedAt: null, OR: [{ branchId }, { department: { branchId } }] } } }, orderBy: { employeeId: "asc" },
      select: { employeeId: true, name: true, userRoles: { where: { revokedAt: null }, take: 1, select: { departmentId: true, role: { select: { code: true } } } } },
    });
    const blank = { phone: "", emergencyContact: "", employment: "PERMANENT", joinedOn: "2024-04-01", leftOn: "", registrationNumber: "", registrationValidTo: "", employeeId: "" };
    for (const [i, p] of people.entries()) {
      const role = p.userRoles[0], clinical = role.role.code === "DOCTOR" || role.role.code === "NURSE";
      await staff.addStaff(team.hr, branchId, { ...blank, number: `ST-${team.number + 1}${String(i + 1).padStart(3, "0")}`, name: p.name, designation: DESIGNATION[role.role.code] ?? "Staff", departmentId: role.departmentId ?? "", employeeId: p.employeeId!, ...(clinical ? { registrationNumber: `DEMO-${i + 1}`, registrationValidTo: addDays(today, i % 5 === 0 ? 25 : 500) } : {}) });
    }
    for (const [i, [name, designation]] of [["Gopal Demo", "Cleaner"], ["Salma Demo", "Cleaner"], ["Peter Demo", "Porter"]].entries()) await staff.addStaff(team.hr, branchId, { ...blank, number: `ST-${team.number + 1}9${String(i + 1).padStart(2, "0")}`, name: `${name} (fictional)`, designation, departmentId: department("GENMED"), employment: "CONTRACT" });
    const [nurses, helpers, shifts] = [await db.staffMember.findMany({ where: { branchId, designation: "Nurse" }, orderBy: { number: "asc" } }), await db.staffMember.findMany({ where: { branchId, userId: null } }), await staff.shiftsOf(branchId)];
    const shift = (code: string) => shifts.find((s) => s.code === code)!.id;
    for (const [i, n] of nurses.entries()) await staff.assignShifts(team.hr, branchId, { staffIds: [n.id], shiftId: shift(["DAY", "EVE", "NIGHT"][i % 3]), from: today, to: addDays(today, 4) });
    await staff.assignShifts(team.hr, branchId, { staffIds: helpers.map((h) => h.id), shiftId: shift("DAY"), from: today, to: addDays(today, 4) });
    for (const [i, h] of helpers.entries()) await staff.markAttendance(team.hr, h.id, { date: addDays(today, -1), status: i === 2 ? "ABSENT" : "PRESENT", in: i === 2 ? "" : "08:05", out: i === 2 ? "" : "16:10", note: "", version: 0 });
    await staff.askLeave(team.nurse, { type: "Casual leave", from: addDays(today, 12), to: addDays(today, 13), reason: "Family function (demo)", requestKey: key() });
    await staff.addTraining(team.hr, helpers[0].id, { title: "Handling medical waste (demo)", heldOn: addDays(today, -340), validTo: addDays(today, 25) });
  }

  if (!(await db.bloodUnit.count({ where: { branchId } }))) {
    for (const [i, [group, component, days]] of BAGS.entries()) await blood.receiveUnit(team.technician, { branchId, number: `DEMO-${team.number + 1}${String(i + 1).padStart(3, "0")}`, source: "Fictional City Blood Bank", component, group, collectedOn: "", expiresOn: addDays(today, days), volumeMl: component === "RED_CELLS" ? "280" : "200", tested: true });
    const list = await db.priceList.findFirst({ where: { hospitalId, isStandard: true } });
    for (const s of await db.service.findMany({ where: { category: "BLOOD" } })) {
      if (list && !(await db.price.count({ where: { priceListId: list.id, serviceId: s.id } }))) await db.price.create({ data: { priceListId: list.id, serviceId: s.id, amount: s.code.includes("RED") || s.code.includes("WHOLE") ? 1500 : 900, effectiveFrom: new Date("2026-04-01T00:00:00+05:30") } });
    }
    const surgical = await db.admission.findFirst({ where: { branchId, status: "ADMITTED", mainDoctorId: team.surgeon.userId }, orderBy: { admittedAt: "asc" } });
    if (surgical?.encounterId) {
      const asked = await blood.requestBlood(team.surgeon, { encounterId: surgical.encounterId, component: "RED_CELLS", units: "2", urgency: "URGENT", reason: "Surgery tomorrow, haemoglobin low (demo)", neededAt: "", requestKey: key() });
      await blood.recordGroup(team.technician, asked.id, { group: "B_POS", confirmed: false, version: 1 });
    }
  }

  for (const [title, questions] of TOPICS) if (!(await db.auditTopic.count({ where: { hospitalId, title } }))) await quality.saveTopic(team.officer, branchId, { title, questions: questions.join("\n"), isActive: true, version: 0 });
  if (!(await db.qualityAudit.count({ where: { branchId } }))) {
    for (const [i, topic] of (await quality.auditTopics(team.officer, branchId)).entries()) {
      await quality.recordAuditOf(team.officer, branchId, { topicId: topic.id, departmentId: department("GENMED"), doneOn: addDays(today, -i - 1), answers: topic.questions.map((question, q) => ({ question, answer: i === 0 && q === 1 ? "NO" : "YES" })), finding: "", action: i ? "" : "Short training at the next handover", actionDueOn: i ? "" : addDays(today, 5), requestKey: key() });
    }
    const patient = await db.admission.findFirst({ where: { branchId, status: "ADMITTED", departmentId: department("GENMED") }, orderBy: { admittedAt: "asc" } });
    if (patient) await quality.reportInfection(team.nurse, branchId, { admissionId: patient.id, kind: "URINARY_CATHETER", onsetOn: today, organism: "", multiResistant: false, isolation: true, details: "Fever two days after the catheter was put in (demo)", notifiable: false, authorityToldOn: "", authorityReference: "", requestKey: key() });
    await quality.reportExposure(team.nurse, branchId, { personName: "Gopal Demo (fictional)", departmentId: department("GENMED"), kind: "NEEDLE_STICK", occurredAt: `${addDays(today, -1)}T11:00`, description: "Pricked by a needle in a bin bag (demo)", actionTaken: "Washed, blood taken for tests", followUpOn: addDays(today, 40), requestKey: key() });
  }

  if (!(await db.expense.count({ where: { branchId } }))) {
    const bill = (over: object) => finance.addExpense(team.accountant, branchId, { vendorId: "", payeeName: "", category: "", description: "", invoiceNumber: "", invoiceDate: addDays(today, -12), dueOn: "", amount: "", taxAmount: "", requestKey: key(), ...over });
    const power = await bill({ payeeName: "Fictional Power Company", category: "Electricity", description: "Last month (demo)", invoiceNumber: "DEMO-E1", dueOn: addDays(today, 3), amount: "48200" });
    await bill({ payeeName: "Fictional Lift Repairs", category: "Repairs", description: "Lift door (demo)", invoiceNumber: "DEMO-R1", dueOn: addDays(today, -2), amount: "5900", taxAmount: "900" });
    const water = await bill({ payeeName: "Fictional Water Supply", category: "Water", description: "Tankers (demo)", invoiceNumber: "DEMO-W1", amount: "7500" });
    const pay = (id: string, amount: string) => finance.enterPayment(team.accountant, branchId, { expenseId: id, lines: [{ kind: "expense", id, amount }], mode: "BANK", reference: "DEMO-UTR", paidOn: today, note: "", requestKey: key() });
    await finance.decidePayment(team.head, (await pay(water.id, "7500")).id, { approve: true, note: "", version: 1 });
    await pay(power.id, "48200");
  }

  if (!(await db.concern.count({ where: { branchId } }))) {
    const say = (over: object) => feedback.addConcern(team.desk, branchId, { kind: "COMPLAINT", category: "Waiting time", departmentId: department("GENMED"), uhid: "", personName: "Visitor (fictional)", phone: "", urgent: false, channel: "In person", description: "", requestKey: key(), ...over });
    const first = await say({ description: "Waited two hours although the appointment was at ten (demo)." });
    await feedback.handleConcern(team.officer, first.id, { step: "assign", userId: team.manager.userId, text: "Please look at Monday's list", version: 1 });
    await say({ category: "Cleanliness", urgent: true, description: "The toilet beside the lift was dirty (demo)." });
    await say({ kind: "PRAISE", category: "Staff behaviour", description: "The night nurse was very kind (demo)." });
    const { questions } = await feedback.feedbackChoices(team.desk, branchId);
    for (let i = 0; i < 6; i++) await feedback.addRating(team.desk, branchId, { answers: questions.map((question, q) => ({ question, score: String(3 + ((i + q) % 3)) })), departmentId: "", uhid: "", channel: "Paper form", comment: i ? "" : "Good care, long wait (demo).", requestKey: key() });
  }
}

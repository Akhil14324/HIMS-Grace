/**
 * FICTIONAL work under way in the departments, so that no screen of a demonstration is empty: paid
 * visits, in-patients, tests at each stage, medicines, a booked surgery and a discharge in progress.
 * Everything goes through the application's services, then admissions are moved back a day or two.
 */
import { randomUUID } from "node:crypto";

import type { Actor } from "../../src/modules/access/service";
import { addDays, localParts } from "../../src/modules/appointments/policy";
import { saveVisit } from "../../src/modules/billing/desk";
import { decideDischarge } from "../../src/modules/discharge/service";
import { admit } from "../../src/modules/inpatient/service";
import * as lab from "../../src/modules/laboratory/service";
import * as nursing from "../../src/modules/nursing/service";
import { registerPatient } from "../../src/modules/patients/service";
import { emptyLine } from "../../src/modules/prescribing/policy";
import { issuePrescription } from "../../src/modules/prescribing/service";
import { createBooking } from "../../src/modules/theatre/service";
import { recordVitals } from "../../src/modules/vitals/service";
import { raiseRequests } from "../../src/modules/work/service";
import { getDb } from "../../src/server/db/client";

export interface CareTeam {
  /** Keeps the made-up mobile numbers of the branches apart. */
  number: number;
  branch: { id: string; departments: Map<string, string> };
  desk: Actor; physician: Actor; surgeon: Actor; anaesthetist: Actor; nurse: Actor; technician: Actor; pathologist: Actor;
}

const HOUR = 3_600_000;
/** What brought each in-patient in, and for how many hours they have been here. */
const STAYS = [
  { bed: "G1", diagnosis: "Viral fever (fictional)", hours: 50, tests: ["LAB-CBC", "RAD-CXR"], medicine: true, leaving: true },
  { bed: "G2", diagnosis: "Pneumonia (fictional)", hours: 30, tests: ["LAB-CBC", "LAB-RFT"], medicine: true, leaving: false },
  { bed: "G3", diagnosis: "Gastritis (fictional)", hours: 8, tests: ["LAB-GLU"], medicine: false, leaving: false },
  { bed: "S1", diagnosis: "Appendicitis (fictional)", hours: 20, tests: ["LAB-CBC"], medicine: false, leaving: false },
];

export async function careUnderWay(team: CareTeam): Promise<void> {
  const db = getDb();
  const { branch } = team;
  const department = (code: string) => branch.departments.get(code)!;
  if (await db.admission.count({ where: { branchId: branch.id } })) return;
  // People of their own, so that nobody's appointments get in the way.
  const free: string[] = [];
  for (const [i, givenName] of ["Anjali", "Babu", "Celine", "Dev", "Elsa", "Faisal", "Gauri"].entries()) {
    const made = await registerPatient(team.desk, {
      temporary: false, givenName, familyName: "Wardmock", sex: i % 2 ? "MALE" : "FEMALE", dateOfBirth: "", age: String(28 + i * 6), mobile: `0000088${String(team.number * 100 + i).padStart(3, "0")}`, noMobileReason: "", email: "",
      addressLine: `${i + 1} Fictional Street`, city: "Demo City", state: "Demo State", postalCode: "000000", guardianName: "", guardianRelationship: "", guardianPhone: "",
      identifierType: "", identifierValue: "", duplicateReason: "Demonstration data: a separate fictional person.",
    });
    if ("patient" in made) free.push(made.patient.id);
  }
  const services = new Map((await db.service.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  const paracetamol = await db.item.findFirst({ where: { genericName: "paracetamol", isActive: true }, orderBy: { code: "asc" } });

  for (const patientId of free.splice(0, 3)) {
    await saveVisit(team.desk, {
      patientId, departmentId: department("GENMED"), providerId: team.physician.userId, type: "OUTPATIENT", kind: "FIRST", caseType: "GENERAL", reason: "Cough (demo)", origin: "", referrerId: "", isConfidential: false,
      payerId: "", coverageId: "", tenders: [{ mode: "UPI", amount: 500, reference: "DEMO" }], concession: "", due: "", approvalReason: "", payLater: false, requestKey: randomUUID(),
    });
  }

  for (const [i, stay] of STAYS.entries()) {
    const patientId = free[i];
    const surgical = stay.bed.startsWith("S");
    const doctor = surgical ? team.surgeon : team.physician;
    const bed = await db.bed.findFirstOrThrow({ where: { branchId: branch.id, code: stay.bed } });
    const { id } = await admit(team.desk, {
      patientId, bedId: bed.id, kind: surgical ? "PLANNED" : "EMERGENCY", departmentId: department(surgical ? "GENSURG" : "GENMED"), mainDoctorId: doctor.userId, diagnosis: stay.diagnosis,
      attendantName: "Attendant (demo)", attendantRelation: "Spouse", attendantPhone: "0000099999", requestKey: randomUUID(), ...(i % 2 ? {} : { advance: { mode: "UPI", amount: 5000, reference: "DEMO" } }),
    });
    const at = new Date(Date.now() - stay.hours * HOUR);
    await db.bedStay.updateMany({ where: { admissionId: id }, data: { fromAt: at } });
    const { encounterId, visitId, version } = await db.admission.update({ where: { id }, data: { admittedAt: at } });
    const orders = await raiseRequests(doctor, { encounterId: encounterId!, key: randomUUID(), items: stay.tests.map((code) => ({ serviceId: services.get(code)!, priority: "ROUTINE", note: "Demonstration order" })) });

    if (surgical) {
      const theatre = await db.location.findFirstOrThrow({ where: { branchId: branch.id, code: "OT-1" } });
      const surgery = await db.surgery.findFirstOrThrow({ where: { service: { code: "SUR-APPX" } } });
      const { timezone } = await db.branch.findUniqueOrThrow({ where: { id: branch.id } });
      await createBooking(team.surgeon, {
        theatreId: theatre.id, date: addDays(localParts(new Date(), timezone).date, 1), time: "10:00", minutes: 60, visitId, departmentId: department("GENSURG"), surgeryIds: [surgery.id], sides: { [surgery.id]: "NOT_APPLICABLE" }, diagnosis: stay.diagnosis, anaesthesia: "GENERAL",
        team: [{ userId: team.surgeon.userId, role: "SURGEON" }, { userId: team.anaesthetist.userId, role: "ANAESTHETIST" }], requestKey: randomUUID(),
      });
      continue;
    }
    await recordVitals(team.nurse, { admissionId: id }, { pulse: "84", temperatureC: "37.6", systolic: "124", diastolic: "80", spo2: "97" });
    if (stay.medicine && paracetamol) {
      await issuePrescription(doctor, { admissionId: id }, { version: 0, lines: [emptyLine({ itemId: paracetamol.id, medicineName: paracetamol.name, dose: "1", doseUnit: "tablet", morning: "1", night: "1", days: "3", route: "Oral", overrideReason: "Checked for the demonstration" })] });
      const line = await db.prescriptionLine.findFirstOrThrow({ where: { prescription: { admissionId: id } } });
      // The second patient's request waits for the pharmacy.
      if (i === 1) await nursing.askPharmacy(team.nurse, id, { storeId: "", urgent: false, quantities: { [line.id]: "6" }, requestKey: randomUUID() });
    }
    // One blood count is reported, one is with the laboratory, one still has to be collected.
    const count = await db.serviceRequest.findFirst({ where: { id: { in: orders.map((o) => o.id) }, service: { code: "LAB-CBC" } }, select: { id: true, serviceId: true } });
    if (count) {
      const [sample] = await lab.collect(team.technician, [count.id]);
      if (i === 0) {
        await lab.receiveSample(team.technician, sample.id, 1);
        const lines = await db.testParameter.findMany({ where: { serviceId: count.serviceId }, include: { referenceRanges: true } });
        const values = Object.fromEntries(lines.map((l) => {
          const [range] = l.referenceRanges;
          return [l.id, l.kind === "NUMBER" && range?.low && range.high ? String(Math.round((Number(range.low) + Number(range.high)) * 5) / 10) : l.choices[0] ?? "Not done"];
        }));
        await lab.signResults(team.pathologist, count.id, (await lab.saveResults(team.technician, count.id, { version: 0, values })).version);
      }
    }
    if (stay.leaving) await decideDischarge(doctor, id, (await db.admission.findUniqueOrThrow({ where: { id }, select: { version: true } })).version ?? version);
  }
}

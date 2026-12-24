/**
 * FICTIONAL demonstration data for local development. Safe to run again.
 * Also loads the draft roles and permissions. Creates no users.
 * Run with `npm run db:seed`.
 */
import "dotenv/config";

import { PrismaClient, type Sex } from "../src/generated/prisma/client";
import { demoHospitals } from "../src/modules/organization/demo-data";
import { demoPatients } from "../src/modules/patients/demo-data";
import { moduleRegistry, platformCapabilities } from "../src/modules/registry";
import { createAdapter } from "../src/server/db/adapter";
import { syncRoles } from "../scripts/lib/sync-roles";
import { departmentCatalogue } from "./department-catalogue";
import { assertLocalDatabase } from "./local-only";

const url = assertLocalDatabase(process.env.MIGRATION_DATABASE_URL);
const db = new PrismaClient({ adapter: createAdapter(url) });

/** Each branch gets the whole catalogue; only these are switched on, with their modules. */
const departmentModules: Record<string, string[]> = {
  GENMED: ["opd", "emr"],
  CARD: ["opd", "emr"],
  PAED: ["opd", "emr"],
  GENSURG: ["opd", "operation-theatre", "emr"],
  ANAES: ["operation-theatre"],
  EMERG: ["emergency"],
  LAB: ["laboratory"],
  RAD: ["radiology"],
  PHARM: ["pharmacy"],
  FIN: ["insurance"],
};

/** [code, name, module, category, performing department, turnaround minutes] */
const services = [
  ["LAB-CBC", "Complete blood count", "laboratory", "LAB_TEST", "LAB", 120],
  ["RAD-CXR", "Chest X-ray", "radiology", "IMAGING", "RAD", 90],
  ["OT-BOOK", "Operation theatre booking", "operation-theatre", "PROCEDURE", "GENSURG", 1440],
  ["ANAES-PAC", "Pre-anaesthesia assessment", "operation-theatre", "ASSESSMENT", "ANAES", 480],
  ["INS-PREAUTH", "Insurance pre-authorisation", "insurance", "ADMIN", "FIN", 1440],
] as const;

const extraPatients = [
  // A deliberate look-alike pair, for testing duplicate detection.
  { name: "Asha Sampel", age: 34, sex: "F" as const },
  { name: "Asha Sample", age: 34, sex: "F" as const },
];

async function main() {
  await syncRoles(db);

  const moduleIds = new Map<string, string>();
  for (const [entry, isCore] of [
    ...moduleRegistry.map((m) => [m, false] as const),
    ...platformCapabilities.map((m) => [m, true] as const),
  ]) {
    const data = { name: entry.name, category: entry.section, isCore };
    const row = await db.module.upsert({ where: { code: entry.code }, update: data, create: { code: entry.code, ...data } });
    moduleIds.set(entry.code, row.id);
  }

  const serviceIds = new Map<string, string>();
  for (const [code, name, moduleCode, category, , minutes] of services) {
    const data = { name, moduleId: moduleIds.get(moduleCode)!, category, defaultTurnaroundMinutes: minutes };
    const row = await db.service.upsert({ where: { code }, update: data, create: { code, ...data } });
    serviceIds.set(code, row.id);
  }

  let firstBranchId: string | undefined;
  for (const hospital of demoHospitals) {
    const hospitalCode = hospital.branches[0].id.split("-")[0];
    const { id: hospitalId } = await db.hospital.upsert({
      where: { code: hospitalCode },
      update: {}, // Administrators may rename these; reseeding leaves them alone.
      create: { code: hospitalCode, name: hospital.name },
    });

    for (const branch of hospital.branches) {
      const { id: branchId } = await db.branch.upsert({
        where: { hospitalId_code: { hospitalId, code: branch.id } },
        update: {},
        create: { hospitalId, code: branch.id, name: branch.name },
      });
      firstBranchId ??= branchId;

      const departmentIds = new Map<string, string>();
      for (const [code, name, type] of departmentCatalogue) {
        const row = await db.department.upsert({
          where: { branchId_code: { branchId, code } },
          update: {},
          create: { branchId, code, name, type, isActive: code in departmentModules },
        });
        departmentIds.set(code, row.id);
        for (const moduleCode of departmentModules[code] ?? []) {
          const key = { departmentId: row.id, moduleId: moduleIds.get(moduleCode)! };
          await db.departmentModule.upsert({ where: { departmentId_moduleId: key }, update: {}, create: key });
        }
      }

      await db.location.upsert({
        where: { branchId_code: { branchId, code: "REG-1" } },
        update: {},
        create: { branchId, code: "REG-1", name: "Registration counter 1", type: "COUNTER" },
      });

      for (const [code, , , , departmentCode] of services) {
        const key = { serviceId: serviceIds.get(code)!, branchId, departmentId: departmentIds.get(departmentCode)! };
        if (!(await db.serviceDepartment.findFirst({ where: key }))) {
          await db.serviceDepartment.create({ data: key });
        }
      }

      const rule = await db.routingRule.upsert({
        where: { branchId_code: { branchId, code: "OT-BOOKING" } },
        update: {},
        create: { branchId, code: "OT-BOOKING", serviceId: serviceIds.get("OT-BOOK")! },
      });
      const steps = [
        { stepKey: "assessment", serviceId: serviceIds.get("ANAES-PAC")! },
        { stepKey: "preauth", serviceId: serviceIds.get("INS-PREAUTH")!, condition: "IF_INSURED" as const },
        { stepKey: "theatre", serviceId: serviceIds.get("OT-BOOK")!, dependsOnStepKeys: ["assessment"] },
      ];
      for (const step of steps) {
        await db.routingRuleStep.upsert({
          where: { ruleId_stepKey: { ruleId: rule.id, stepKey: step.stepKey } },
          update: {},
          create: { ruleId: rule.id, ...step },
        });
      }
    }
  }

  // The dashboard's demo patients keep their digits but use the Patient ID format.
  const patients = [
    ...demoPatients.map((p) => ({ number: Number(p.uhid.slice(-6)), name: p.name, age: p.age, sex: p.sex })),
    ...extraPatients.map((p, i) => ({ number: 107 + i, ...p })),
  ];
  const sexes: Record<"F" | "M", Sex> = { F: "FEMALE", M: "MALE" };
  for (const patient of patients) {
    const uhid = `HSP-${String(patient.number).padStart(6, "0")}`;
    const [givenName, ...rest] = patient.name.split(" ");
    await db.patient.upsert({
      where: { uhid },
      update: {},
      create: {
        uhid,
        givenName,
        familyName: rest.join(" "),
        sex: sexes[patient.sex],
        dateOfBirth: new Date(Date.UTC(new Date().getUTCFullYear() - patient.age, 0, 1)),
        dobEstimated: true,
        // Not a real number. The look-alike pair shares one.
        mobile: `00000${String(Math.min(patient.number, 107)).padStart(5, "0")}`,
        registeredBranchId: firstBranchId!,
      },
    });
  }
  // Placeholder wording for hospital management to replace and approve. Nothing can be
  // recorded against a version until it is approved.
  const policies = [
    { purpose: "PRIVACY_NOTICE", title: "Privacy notice", isNotice: true },
    { purpose: "TREATMENT", title: "Consent to treatment", isNotice: false },
    { purpose: "INSURANCE_SHARING", title: "Sharing details with insurers", isNotice: false },
    { purpose: "COMMUNICATION", title: "Messages and reminders", isNotice: false },
  ];
  for (const policy of policies) {
    await db.consentPolicy.upsert({
      where: { purpose_version: { purpose: policy.purpose, version: "0.1-draft" } },
      update: {},
      create: { ...policy, version: "0.1-draft", statement: "DRAFT PLACEHOLDER. Hospital management has not approved any wording." },
    });
  }

  // New registrations continue after the seeded IDs; the sequence never goes backwards.
  await db.$executeRaw`SELECT setval('patient_uhid_seq', GREATEST((SELECT last_value FROM patient_uhid_seq), ${Math.max(...patients.map((p) => p.number))}::bigint))`;

  console.log(
    `Seeded fictional data: ${await db.module.count()} modules and capabilities, ` +
      `${await db.hospital.count()} hospitals, ${await db.branch.count()} branches, ` +
      `${await db.department.count()} departments, ${await db.patient.count()} patients.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

/** Run by global-setup. Creates accounts with a random password and prints them as JSON. */
import { randomBytes, randomUUID } from "node:crypto";

import { assertLocalDatabase } from "../../prisma/local-only";
import { ROLES } from "../../src/modules/access/catalogue";
import { createAdapter } from "../../src/server/db/adapter";
import { createUser } from "../../scripts/lib/create-user";
import { PrismaClient } from "../../src/generated/prisma/client";

const accounts = {
  STAFF: {},
  LEAVER: {},
  LOCKME: {},
  IDLE: {},
  KEYADMIN: { role: { code: "SUPER_ADMIN", name: "Super Admin" } },
  SWITCHADMIN: { role: { code: "SUPER_ADMIN", name: "Super Admin" } },
  NEWADMIN: { mustChangePassword: true, role: { code: "SUPER_ADMIN", name: "Super Admin" } },
};

async function main() {
  const db = new PrismaClient({
    adapter: createAdapter(assertLocalDatabase(process.env.TEST_DATABASE_URL)),
  });
  const run = randomUUID().slice(0, 8);
  const password = randomBytes(18).toString("base64url");
  const env: Record<string, string> = { E2E_PASSWORD: password };
  try {
    // CARD has no seeded or test-made care records, so this doctor starts with no patients.
    const card = await db.department.findFirstOrThrow({
      where: { code: "CARD", branch: { hospital: { code: { not: { startsWith: "T-" } } } } }, orderBy: { branch: { code: "asc" } }, include: { branch: true },
    });
    const clinical = {
      DOCTOR: { role: { code: "DOCTOR", name: "Doctor", branchId: card.branchId, departmentId: card.id } },
      DESK: { role: { code: "RECEPTIONIST", name: "Receptionist", branchId: card.branchId } },
      MERGEADMIN: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      LISTADMIN: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      LISTSUPER: { role: { code: "SUPER_ADMIN", name: "Super Admin" } },
      DOCTOR2: { role: { code: "DOCTOR", name: "Doctor", branchId: card.branchId, departmentId: card.id } },
      ADMIN1: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      ADMIN2: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      ADMIN3: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      SUPER: { role: { code: "SUPER_ADMIN", name: "Super Admin" } },
      ADMIN4: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      HADMIN: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
    };
    // A department of its own for the appointment journey.
    const opd = await db.department.findFirstOrThrow({
      where: { branchId: card.branchId, code: "PAED" },
    });
    const journey = {
      OPDDESK: { role: { code: "RECEPTIONIST", name: "Receptionist", branchId: card.branchId } },
      OPDADMIN: { role: { code: "HOSPITAL_ADMIN", name: "Hospital Admin", hospitalId: card.branch.hospitalId } },
      OPDDOC: { role: { code: "DOCTOR", name: "Doctor", branchId: card.branchId, departmentId: opd.id } },
      OPDDOC2: { role: { code: "DOCTOR", name: "Doctor", branchId: card.branchId, departmentId: opd.id } },
      OPDNURSE: { role: { code: "NURSE", name: "Nurse", branchId: card.branchId, departmentId: opd.id } },
    };
    // Departments for the service request journey.
    for (const [key, departmentCode] of [["GMDOC", "GENMED"], ["ANAESDOC", "ANAES"], ["SURGDOC", "GENSURG"]] as const) {
      const department = await db.department.findFirstOrThrow({ where: { branchId: card.branchId, code: departmentCode } });
      Object.assign(journey, { [key]: { role: { code: "DOCTOR", name: "Doctor", branchId: card.branchId, departmentId: department.id } } });
      env[`E2E_${departmentCode}`] = department.id;
    }
    env.E2E_OPD = opd.id;
    env.E2E_CARD = card.id;
    env.E2E_CARD_BRANCH = card.branchId;
    env.E2E_OTHER_BRANCH = (await db.branch.findFirstOrThrow({
      where: { hospitalId: { not: card.branch.hospitalId }, hospital: { code: { not: { startsWith: "T-" } } } },
    })).id;
    for (const [key, extra] of Object.entries({ ...accounts, ...clinical, ...journey, TWOBRANCH: clinical.DESK })) {
      const employeeId = `E2E-${key}-${run}`;
      const id = await createUser(db, { employeeId, name: `Test ${key}`, password, mustChangePassword: false, ...extra });
      env[`E2E_${key}`] = employeeId;
      // Names repeat from run to run, so a test that has to pick one person uses the ID.
      env[`E2E_${key}_ID`] = id;
    }
    // One account for every role, for the demonstration sign-in test.
    const place = {
      INSTALLATION: {},
      HOSPITAL: { hospitalId: card.branch.hospitalId },
      BRANCH: { branchId: card.branchId },
      DEPARTMENT: { branchId: card.branchId, departmentId: card.id },
      ASSIGNED: { branchId: card.branchId, departmentId: card.id },
      SELF: {},
    };
    for (const role of ROLES.filter((r) => r.isActive !== false)) {
      const employeeId = `E2E-ROLE-${role.code}-${run}`;
      await createUser(db, {
        employeeId, name: `Test ${role.name}`, password, mustChangePassword: false,
        role: { code: role.code, name: role.name, ...place[role.scope] },
      });
      env[`E2E_ROLE_${role.code}`] = employeeId;
    }
    // Accounts that already have a second step, which a demonstration copy must not ask for.
    for (const key of ["HASAPP", "HASKEY"]) {
      const employeeId = `E2E-${key}-${run}`;
      const id = await createUser(db, {
        employeeId, name: `Test ${key}`, password, mustChangePassword: false, role: { code: "SUPER_ADMIN", name: "Super Admin" },
      });
      if (key === "HASAPP") {
        await db.twoFactor.create({ data: { userId: id, secret: randomUUID(), backupCodes: randomUUID() } });
        await db.user.update({ where: { id }, data: { twoFactorEnabled: true } });
      } else {
        await db.passkey.create({ data: { userId: id, credentialId: randomUUID(), publicKey: new Uint8Array([1]) } });
      }
      env[`E2E_${key}`] = employeeId;
    }
    // The branch selector needs someone with more than one branch and no second sign-in step.
    const [two, role] = await Promise.all([
      db.user.findFirstOrThrow({ where: { employeeId: env.E2E_TWOBRANCH } }),
      db.role.findUniqueOrThrow({ where: { code: "RECEPTIONIST" } }),
    ]);
    await db.userRole.create({ data: { userId: two.id, roleId: role.id, branchId: env.E2E_OTHER_BRANCH } });
  } finally {
    await db.$disconnect();
  }
  process.stdout.write(JSON.stringify(env));
}

void main();

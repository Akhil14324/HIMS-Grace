/** The demo loader must never touch a database that holds anything but the demonstration. */
import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { expect, it } from "vitest";

import { getDb } from "@/server/db/client";

import { createUser } from "../../scripts/lib/create-user";
import { loadDemo } from "../../scripts/lib/demo";
import { setDemoPassword } from "../../scripts/lib/demo-password";
import { addRouting } from "../../scripts/lib/demo-routing";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;

it("refuses a database with a hospital of its own, changing nothing", async () => {
  const db = getDb();
  await db.hospital.create({ data: { code: `T-${randomUUID().slice(0, 8)}`, name: "Test hospital (fictional)" } });
  const before = await db.user.count();
  await expect(loadDemo({ say: () => {} })).rejects.toThrow(/not a demonstration/);
  expect(await db.user.count()).toBe(before);
});

it("gives only demonstration staff the shared password", async () => {
  const db = getDb();
  const password = randomBytes(18).toString("base64url");
  const account = (employeeId: string) => createUser(db, { employeeId, name: "Test Person", password: `old-${password}` });
  const run = randomUUID().slice(0, 8);
  const demo = await account(`DEMO1-T${run}`);
  const others = [await account(`ADMIN-T${run}`), await account(`DEMOX-T${run}`)];
  const read = async (id: string) => ({
    hash: (await db.account.findFirstOrThrow({ where: { userId: id } })).password!,
    mustChange: (await db.user.findUniqueOrThrow({ where: { id } })).mustChangePassword,
  });
  const before = await Promise.all(others.map(read));

  await expect(setDemoPassword(db, "too-short")).rejects.toThrow("Nothing was changed");
  expect(await setDemoPassword(db, password)).toBeGreaterThanOrEqual(1);

  const after = await read(demo);
  expect(await verifyPassword({ hash: after.hash, password })).toBe(true);
  expect(after.mustChange).toBe(false);
  expect(await Promise.all(others.map(read))).toEqual(before);
  expect(await db.auditLog.count({ where: { entityId: demo, action: "user.password_reset" } })).toBe(1);
});

it("adds only the routing a demonstration branch is missing", async () => {
  const undo = new Error("undo");
  // Rolled back, so the branch made here does not stay in the shared test database.
  await expect(getDb().$transaction(async (tx) => {
    await addRouting(tx);
    const { hospitalId } = await tx.branch.findFirstOrThrow({ where: { code: "lakeview-city" } });
    const code = `T-${randomUUID().slice(0, 8)}`;
    const { id: branchId } = await tx.branch.create({ data: { hospitalId, code, name: "Test branch (fictional)" } });
    await tx.department.create({ data: { branchId, code: "PHARM", name: "Pharmacy", type: "SUPPORT" } });

    expect(await addRouting(tx)).toEqual({ links: 1, rules: 1 });
    expect(await addRouting(tx)).toEqual({ links: 0, rules: 0 });
    expect(await tx.routingRuleStep.count({ where: { rule: { branchId } } })).toBe(3);
    throw undo;
  }, { timeout: 30_000 })).rejects.toBe(undo);
});

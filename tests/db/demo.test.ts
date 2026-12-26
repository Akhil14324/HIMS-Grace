/** The demo loader must never touch a database that holds anything but the demonstration. */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { getDb } from "@/server/db/client";

import { loadDemo } from "../../scripts/lib/demo";
import { addRouting } from "../../scripts/lib/demo-routing";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;

it("refuses a database with a hospital of its own, changing nothing", async () => {
  const db = getDb();
  await db.hospital.create({ data: { code: `T-${randomUUID().slice(0, 8)}`, name: "Test hospital (fictional)" } });
  const before = await db.user.count();
  await expect(loadDemo({ say: () => {} })).rejects.toThrow(/not a demonstration/);
  expect(await db.user.count()).toBe(before);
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

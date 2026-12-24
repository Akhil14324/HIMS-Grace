import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../../src/generated/prisma/client";
import { createAdapter } from "../../src/server/db/adapter";
import { runBootstrap } from "../../scripts/lib/bootstrap";
import { createUser } from "../../scripts/lib/create-user";
import { hasSuperAdmin } from "../../scripts/lib/first-admin";

const url = process.env.TEST_DATABASE_URL!;
const db = new PrismaClient({ adapter: createAdapter(url) });
afterAll(() => db.$disconnect());

const prompt = (answer: string) => {
  const asked: string[] = [];
  const reply = async (question: string) => (asked.push(question), answer);
  return { asked, ask: reply, askHidden: reply };
};
const counts = async () => [await db.role.count(), await db.permission.count(), await db.rolePermission.count(), await db.module.count(), await db.user.count(), await db.patient.count()];

describe("production bootstrap", () => {
  it("changes nothing unless the database name is typed", async () => {
    const before = await db.auditLog.count({ where: { action: "system.bootstrap" } });
    await expect(runBootstrap(db, prompt("yes"), url, () => {})).rejects.toThrow(/Nothing was changed/);
    expect(await db.auditLog.count({ where: { action: "system.bootstrap" } })).toBe(before);
  });

  it("can be repeated, adds no patients and no second Super Admin", async () => {
    if (!(await hasSuperAdmin(db))) {
      await createUser(db, {
        employeeId: `BOOT-${Date.now()}`, name: "Bootstrap Test", password: crypto.randomUUID(),
        role: { code: "SUPER_ADMIN", name: "Super Admin" },
      });
    }
    const before = await counts();
    const input = prompt("hims_test");
    await runBootstrap(db, input, url, () => {});
    expect(await counts()).toEqual(before);
    expect(input.asked).toHaveLength(1); // No account details were asked for.
  });
});

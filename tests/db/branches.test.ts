import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../../src/generated/prisma/client";
import { createAdapter } from "../../src/server/db/adapter";
import type { Grant } from "../../src/modules/access/policy";
import { ownBranches } from "../../src/modules/organization/policy";

const db = new PrismaClient({ adapter: createAdapter(process.env.TEST_DATABASE_URL!) });
afterAll(() => db.$disconnect());

const grant = (scope: Grant["scope"], place: Partial<Grant> = {}): Grant => ({
  role: "TEST", resource: "organisation", action: "read", scope,
  hospitalId: null, branchId: null, departmentId: null, ...place,
});
const ids = async (grants: Grant[]) =>
  (await db.branch.findMany({ where: ownBranches(grants), select: { id: true } })).map((b) => b.id).sort();

describe("branches offered in the header", () => {
  it("returns a hospital's branches, one branch, or none", async () => {
    const hospital = await db.hospital.findFirstOrThrow({ where: { code: "sunrise" }, include: { branches: true } });
    const open = hospital.branches.filter((b) => b.isActive).map((b) => b.id).sort();
    expect(await ids([grant("HOSPITAL", { hospitalId: hospital.id })])).toEqual(open);
    expect(await ids([grant("BRANCH", { branchId: open[0] })])).toEqual([open[0]]);
    expect(await ids([])).toEqual([]);
    expect((await ids([grant("INSTALLATION")])).length).toBeGreaterThan(open.length);
  });
});

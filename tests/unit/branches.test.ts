import { describe, expect, it } from "vitest";

import type { Grant } from "@/modules/access/policy";
import { ownBranches, pickBranch } from "@/modules/organization/policy";
import { demoPatients } from "@/modules/patients/demo-data";

const grant = (scope: Grant["scope"], place: Partial<Grant> = {}): Grant => ({
  role: "TEST", resource: "organisation", action: "read", scope,
  hospitalId: null, branchId: null, departmentId: null, ...place,
});
const open = { isActive: true, hospital: { isActive: true } };

describe("ownBranches", () => {
  it("offers every open branch to an installation-wide role", () => {
    expect(ownBranches([grant("INSTALLATION")])).toEqual(open);
  });

  it("limits other roles to their hospital or branch", () => {
    expect(ownBranches([grant("HOSPITAL", { hospitalId: "h1" }), grant("BRANCH", { branchId: "b2" }), grant("DEPARTMENT", { branchId: "b3", departmentId: "d" })]))
      .toEqual({ ...open, OR: [{ hospitalId: { in: ["h1"] } }, { id: { in: ["b2", "b3"] } }] });
  });

  it("offers nothing without a usable grant", () => {
    expect(ownBranches([grant("SELF"), grant("BRANCH")]))
      .toEqual({ ...open, OR: [{ hospitalId: { in: [] } }, { id: { in: [] } }] });
  });
});

describe("pickBranch", () => {
  const branches = [{ id: "a" }, { id: "b" }];
  it("keeps a saved branch the user has", () => expect(pickBranch(branches, "b")).toEqual({ id: "b" }));
  it.each([undefined, "", "someone-elses"])("falls back to the first for %j", (saved) => {
    expect(pickBranch(branches, saved)).toEqual({ id: "a" });
  });
  it("is empty when there are no branches", () => expect(pickBranch([], "a")).toBeUndefined());
});

describe("demo data", () => {
  it("is visibly fictional and uniquely identified", () => {
    for (const patient of demoPatients) expect(patient.uhid).toMatch(/^DEMO-\d{6}$/);
    expect(new Set(demoPatients.map((p) => p.uhid)).size).toBe(demoPatients.length);
  });
});

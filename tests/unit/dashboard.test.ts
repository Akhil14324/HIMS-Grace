import { describe, expect, it } from "vitest";

import { getDashboard } from "@/modules/dashboard/service";
import { demoHospitals, resolveBranchId } from "@/modules/organization/demo-data";
import { demoPatients } from "@/modules/patients/demo-data";

const branchIds = demoHospitals.flatMap((h) => h.branches.map((b) => b.id));

describe("resolveBranchId", () => {
  it("accepts known branches", () => {
    for (const id of branchIds) expect(resolveBranchId(id)).toBe(id);
  });

  it.each([undefined, "", "unknown", "__proto__"])("falls back for %j", (value) => {
    expect(resolveBranchId(value)).toBe("sunrise-main");
  });
});

describe("dashboard service", () => {
  it.each(branchIds)("totals pending work and keeps figures consistent for %s", async (id) => {
    const data = await getDashboard(id);
    expect(data.pendingWork).toBe(data.departments.reduce((sum, d) => sum + d.pending, 0));
    expect(data.metrics.availableBeds).toBeLessThanOrEqual(data.metrics.totalBeds);
  });
});

describe("demo data", () => {
  it("is visibly fictional and uniquely identified", () => {
    for (const patient of demoPatients) expect(patient.uhid).toMatch(/^DEMO-\d{6}$/);
    expect(new Set(demoPatients.map((p) => p.uhid)).size).toBe(demoPatients.length);
  });
});

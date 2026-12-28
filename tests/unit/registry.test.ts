import { describe, expect, it } from "vitest";

import { navItems } from "@/config/navigation";
import { moduleRegistry, platformCapabilities } from "@/modules/registry";

const all = [...moduleRegistry, ...platformCapabilities];
const slugs = navItems.map((item) => item.slug);

describe("module registry", () => {
  it("has the handoff's 45 modules, counted apart from platform capabilities", () => {
    expect(moduleRegistry).toHaveLength(45);
    expect(platformCapabilities).toHaveLength(9);
  });

  it("uses unique codes", () => {
    expect(new Set(all.map((m) => m.code)).size).toBe(all.length);
  });

  it("places every entry in an existing section, leaving none empty", () => {
    for (const entry of all) expect(slugs, entry.code).toContain(entry.section);
    for (const slug of slugs) expect(all.some((m) => m.section === slug), slug).toBe(true);
  });

  it("claims nothing beyond what has screens", () => {
    const claimed = Object.fromEntries(all.filter((m) => m.status !== "planned").map((m) => [m.code, m.status]));
    expect(claimed).toEqual({
      dashboard: "scaffolded", // Appointment and queue figures are real.
      "patient-registration": "in-progress", appointments: "in-progress", opd: "in-progress", "department-master": "in-progress", "users-access": "in-progress", "hospital-configuration": "in-progress",
      "work-queues": "in-progress", routing: "in-progress",
      ipd: "in-progress", emergency: "in-progress", emr: "in-progress", icu: "in-progress", laboratory: "in-progress", radiology: "in-progress", billing: "in-progress", insurance: "in-progress", pharmacy: "in-progress", inventory: "in-progress", procurement: "in-progress",
      nursing: "in-progress", "discharge-transfer": "in-progress", "operation-theatre": "in-progress", "audit-logs": "in-progress", "doctor-management": "in-progress", reports: "in-progress",
      "blood-bank": "in-progress", "human-resources": "in-progress", "quality-infection-control": "in-progress", "accounts-finance": "in-progress", "feedback-complaints": "in-progress",
    });
  });
});

describe("navigation", () => {
  it("has 20 sections with unique slugs", () => {
    expect(slugs).toHaveLength(20);
    expect(new Set(slugs).size).toBe(20);
  });
});

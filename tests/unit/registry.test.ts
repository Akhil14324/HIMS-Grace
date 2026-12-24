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

  it("claims nothing beyond the demo dashboard", () => {
    expect(all.filter((m) => m.status !== "planned").map((m) => m.code)).toEqual(["dashboard"]);
  });
});

describe("navigation", () => {
  it("has 20 sections with unique slugs", () => {
    expect(slugs).toHaveLength(20);
    expect(new Set(slugs).size).toBe(20);
  });
});

import { describe, expect, it } from "vitest";

import { runAround } from "@/modules/staff/policy";
import { GROUP_LABEL, serviceCode, suits } from "@/modules/blood/policy";
import type { BloodGroup } from "@/generated/prisma/client";

const groups = Object.keys(GROUP_LABEL) as BloodGroup[];
const fits = (component: Parameters<typeof suits>[0], patient: BloodGroup | null, verdict = "FITS") => groups.filter((g) => suits(component, g, patient) === verdict).sort();

describe("which blood may go to whom", () => {
  it("red cells follow the usual table", () => {
    expect(fits("RED_CELLS", "O_NEG")).toEqual(["O_NEG"]);
    expect(fits("RED_CELLS", "O_POS")).toEqual(["O_NEG", "O_POS"]);
    expect(fits("RED_CELLS", "A_NEG")).toEqual(["A_NEG", "O_NEG"]);
    expect(fits("RED_CELLS", "B_POS")).toEqual(["B_NEG", "B_POS", "O_NEG", "O_POS"]);
    expect(fits("RED_CELLS", "AB_POS")).toEqual([...groups].sort());
    expect(fits("RED_CELLS", "AB_NEG")).toEqual(["AB_NEG", "A_NEG", "B_NEG", "O_NEG"]);
  });
  it("a wrong ABO group can never be overruled; a positive bag for a negative patient needs a reason", () => {
    expect(fits("RED_CELLS", "O_POS", "NEVER")).toEqual(["AB_NEG", "AB_POS", "A_NEG", "A_POS", "B_NEG", "B_POS"]);
    expect(fits("RED_CELLS", "A_NEG", "REASON")).toEqual(["A_POS", "O_POS"]);
    expect(fits("WHOLE_BLOOD", "A_POS")).toEqual(["A_NEG", "A_POS"]);
    expect(fits("WHOLE_BLOOD", "A_POS", "NEVER")).toContain("O_NEG");
  });
  it("plasma goes the other way round", () => {
    expect(fits("PLASMA", "O_POS")).toEqual([...groups].sort());
    expect(fits("PLASMA", "AB_POS")).toEqual(["AB_NEG", "AB_POS"]);
    expect(fits("PLASMA", "A_POS", "NEVER")).toEqual(["B_NEG", "B_POS", "O_NEG", "O_POS"]);
    expect(fits("PLATELETS", "A_POS", "NEVER")).toEqual([]);
  });
  it("before the group is tested only what suits everybody", () => {
    expect([fits("RED_CELLS", null), fits("RED_CELLS", null, "REASON")]).toEqual([["O_NEG"], ["O_POS"]]);
    expect(fits("PLASMA", null)).toEqual(["AB_NEG", "AB_POS"]);
    expect(fits("WHOLE_BLOOD", null, "NEVER")).toHaveLength(8);
  });
  it("every kind has its own price entry", () => {
    expect(new Set((["WHOLE_BLOOD", "RED_CELLS", "PLATELETS", "PLASMA", "CRYOPRECIPITATE"] as const).map(serviceCode)).size).toBe(5);
  });
});

it("counts the run of days around a day, over a month's end", () => {
  const days = new Set(["2026-12-29", "2026-12-30", "2027-01-01", "2027-01-03"]);
  expect([runAround("2026-12-31", days), runAround("2027-01-02", days), runAround("2027-01-10", days)]).toEqual([4, 3, 1]);
});

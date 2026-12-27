import { describe, expect, it } from "vitest";

import { brokenDependencies, mayTake, mostSpecific, requestStatus, STEPS, type Step } from "@/modules/work/policy";

const nobody = { performs: false, manages: false, requests: false };
const all = ["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "REJECTED", "CANCELLED"] as const;
const allowed = (step: Step, who: typeof nobody) => all.filter((s) => mayTake(step, s, who));

describe("task steps", () => {
  it("lets the performing department move work forward, from the right state only", () => {
    const who = { ...nobody, performs: true };
    expect(allowed("accept", who)).toEqual(["PENDING"]);
    expect(allowed("reject", who)).toEqual(["PENDING"]);
    expect(allowed("start", who)).toEqual(["ACCEPTED"]);
    expect(allowed("hold", who)).toEqual(["IN_PROGRESS"]);
    expect(allowed("resume", who)).toEqual(["ON_HOLD"]);
    expect(allowed("complete", who)).toEqual(["IN_PROGRESS"]);
    expect(allowed("cancel", who)).toEqual([]);
  });

  it("lets a requester cancel only before work starts, and a manager any unfinished task", () => {
    expect(allowed("cancel", { ...nobody, requests: true })).toEqual(["BLOCKED", "PENDING", "ACCEPTED"]);
    expect(allowed("cancel", { ...nobody, manages: true })).toEqual(["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD"]);
    for (const step of Object.keys(STEPS) as Step[]) expect(allowed(step, nobody)).toEqual([]);
  });
});

describe("request status", () => {
  const t = (status: (typeof all)[number], isMandatory = true) => ({ status, isMandatory });
  it("follows the mandatory tasks", () => {
    expect(requestStatus([t("COMPLETED"), t("PENDING", false)])).toBe("COMPLETED");
    expect(requestStatus([t("COMPLETED"), t("REJECTED")])).toBe("ROUTED");
    expect(requestStatus([t("CANCELLED"), t("CANCELLED", false)])).toBe("CANCELLED");
    expect(requestStatus([t("CANCELLED"), t("COMPLETED")])).toBe("ROUTED");
    expect(requestStatus([t("REJECTED")])).toBe("CANCELLED");
    expect(requestStatus([t("PENDING", false)])).toBe("ROUTED");
  });
});

describe("choosing configuration", () => {
  const row = (name: string, visitType: "OUTPATIENT" | "INPATIENT" | null, priority: "URGENT" | null, rank: number) => ({ name, visitType, priority, rank });
  it("takes the most specific match, then the lowest rank", () => {
    const rows = [row("any2", null, null, 2), row("any1", null, null, 1), row("urgent", null, "URGENT", 9), row("in", "INPATIENT", null, 1)];
    const pick = (visitType: "OUTPATIENT" | "INPATIENT", priority: "ROUTINE" | "URGENT") =>
      mostSpecific(rows, { visitType, priority }, (a, b) => a.rank - b.rank)[0].name;
    expect(pick("OUTPATIENT", "ROUTINE")).toBe("any1");
    expect(pick("OUTPATIENT", "URGENT")).toBe("urgent");
    expect(pick("INPATIENT", "URGENT")).toBe("in");
  });

  it("refuses circular or missing dependencies", () => {
    const step = (stepKey: string, ...dependsOnStepKeys: string[]) => ({ stepKey, dependsOnStepKeys });
    expect(brokenDependencies([step("a"), step("b", "a"), step("c", "a", "b")])).toBe(false);
    expect(brokenDependencies([step("a", "b"), step("b", "a")])).toBe(true);
    expect(brokenDependencies([step("a", "gone")])).toBe(true);
  });
});

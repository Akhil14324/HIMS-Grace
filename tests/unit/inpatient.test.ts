import { describe, expect, it } from "vitest";

import { bedDays, dayNumber, standingOf, waited } from "@/modules/inpatient/policy";

const at = (s: string) => new Date(s);
const starts = (from: string, to: string, over: Partial<Parameters<typeof bedDays>[2]> = {}) =>
  bedDays(at(from), at(to), { rule: "24_HOURS", startsAt: 0, timeZone: "Asia/Kolkata", ...over }).map((d) => d.start.toISOString().slice(0, 16));

describe("bed days", () => {
  it("run in whole periods of 24 hours from admission; a part counts in full", () => {
    expect(starts("2026-01-31T04:00Z", "2026-01-31T04:00Z")).toHaveLength(1);
    expect(starts("2026-01-31T04:00Z", "2026-02-01T04:00Z")).toHaveLength(1);
    expect(starts("2026-01-31T04:00Z", "2026-02-01T04:01Z")).toEqual(["2026-01-31T04:00", "2026-02-01T04:00"]);
    expect(starts("2026-01-31T04:00Z", "2026-01-31T03:59Z")).toEqual([]);
  });

  it("or from a fixed time of day where the branch is", () => {
    const fixed = { rule: "FIXED_TIME", startsAt: 0 };
    // 23:30 in India: the first day is half an hour long.
    expect(starts("2026-01-31T18:00Z", "2026-02-01T18:31Z", fixed)).toEqual(["2026-01-31T18:00", "2026-01-31T18:30", "2026-02-01T18:30"]);
    // Admitted at the very time a day starts.
    expect(starts("2026-01-31T18:30Z", "2026-02-01T18:30Z", fixed)).toEqual(["2026-01-31T18:30"]);
    expect(starts("2026-01-31T18:00Z", "2026-02-01T18:31Z", { ...fixed, startsAt: 660 })).toEqual(["2026-01-31T18:00", "2026-02-01T05:30"]);
  });

  it("follow the clock when it changes for summer", () => {
    // New York moves on 8 March 2026: that day has 23 hours, and 11:00 stays 11:00.
    expect(starts("2026-03-07T17:00Z", "2026-03-09T16:00Z", { rule: "FIXED_TIME", startsAt: 660, timeZone: "America/New_York" })).toEqual(["2026-03-07T17:00", "2026-03-08T15:00", "2026-03-09T15:00"]);
    // 24 hours stay 24 hours, and no day is lost or doubled.
    expect(starts("2026-03-07T17:00Z", "2026-03-09T17:01Z", { timeZone: "America/New_York" })).toHaveLength(3);
  });

  it("are numbered from 1", () => {
    expect([dayNumber(at("2026-01-01T00:00Z"), at("2026-01-01T23:59Z")), dayNumber(at("2026-01-01T00:00Z"), at("2026-01-02T00:00Z"))]).toEqual([1, 2]);
  });
});

it("a bed is what its stay, state and reservation say, in that order", () => {
  const now = at("2026-01-01T00:00Z");
  const bed = { state: "READY" as const, reservedForId: null, reservedUntil: null };
  expect(standingOf(bed, null, now)).toBe("VACANT");
  expect(standingOf({ ...bed, reservedForId: "p" }, null, now)).toBe("RESERVED");
  expect(standingOf({ ...bed, reservedForId: "p", reservedUntil: at("2025-12-31T00:00Z") }, null, now)).toBe("VACANT");
  expect(standingOf({ ...bed, state: "CLEANING", reservedForId: "p" }, null, now)).toBe("CLEANING");
  expect(standingOf(bed, { dischargeDecidedAt: null }, now)).toBe("OCCUPIED");
  expect(standingOf(bed, { dischargeDecidedAt: now }, now)).toBe("DISCHARGE_PLANNED");
  expect(waited(at("2026-01-01T00:00Z"), at("2026-01-01T02:05Z"))).toBe("2 h 5 min");
});

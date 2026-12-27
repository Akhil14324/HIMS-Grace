import { describe, expect, it } from "vitest";

import { parseCsv, toCsv } from "@/lib/csv";
import { ageInDays, MAX_AGE_DAYS, rangeText } from "@/modules/catalogue/ages";
import { isSessionExpired, passwordExpired } from "@/modules/identity/policy";
import { nowAndNext, planChange } from "@/modules/pricing/timeline";
import { startingFrom } from "@/modules/settings/from";

describe("CSV", () => {
  it("reads quotes, commas, line breaks and Excel's mark, and keeps line numbers", () => {
    expect(parseCsv('\uFEFFa,b\r\n\r\n"x, ""y""\nz",2\r\nlast,')).toEqual([
      { line: 1, cells: ["a", "b"] }, { line: 3, cells: ['x, "y"\nz', "2"] }, { line: 5, cells: ["last", ""] },
    ]);
    expect(parseCsv("")).toEqual([]);
  });
  it("writes what it can read, and never a formula", () => {
    expect(toCsv([["=1+1", 'a"b', -5, null]])).toBe(`\uFEFF'=1+1,"a""b",-5,\r\n`);
  });
});

describe("periods of a price", () => {
  const at = (d: number) => new Date(Date.UTC(2027, 0, d));
  const rows = [{ id: "a", effectiveFrom: at(1), effectiveTo: at(10) }, { id: "x", effectiveFrom: at(8), effectiveTo: at(8) }, { id: "b", effectiveFrom: at(10), effectiveTo: null }];
  it("finds what a new one ends and where it stops", () => {
    expect(planChange(rows, at(5))).toMatchObject({ current: { id: "a" }, until: at(10) });
    expect(planChange(rows, at(10))).toMatchObject({ current: { id: "b" }, until: null });
    expect(nowAndNext(rows, at(5))).toMatchObject({ now: { id: "a" }, next: { id: "b" } });
  });
});

describe("dates, ages and sign-in limits", () => {
  const now = new Date("2026-12-27T20:00:00Z"); // Already the 28th in India.
  it("starts a change at the hospital's midnight", () => {
    expect(startingFrom("", "Asia/Kolkata", now)).toBeUndefined();
    expect(startingFrom("2026-12-28", "Asia/Kolkata", now)).toBeUndefined();
    expect(startingFrom("2026-12-29", "Asia/Kolkata", now)).toEqual(new Date("2026-12-28T18:30:00Z"));
    expect(() => startingFrom("2026-12-27", "Asia/Kolkata", now)).toThrow(/later date/);
  });
  it("turns ages into days and back into words", () => {
    expect(ageInDays("2", "months")).toBe(61);
    expect(ageInDays("x", "years")).toBeNull();
    expect(rangeText(0, ageInDays("18", "years")! - 1)).toBe("under 18 years");
    expect(rangeText(ageInDays("18", "years")!, MAX_AGE_DAYS)).toBe("18 years and over");
  });
  it("follows the settings for idle time and password age", () => {
    const session = { createdAt: new Date(now.getTime() - 600_000), updatedAt: new Date(now.getTime() - 300_000) };
    expect(isSessionExpired(session, now, 4 * 60_000)).toBe(true);
    expect(isSessionExpired(session, now, 6 * 60_000)).toBe(false);
    const set = new Date(now.getTime() - 40 * 86_400_000);
    expect([0, 30, 60].map((days) => passwordExpired(set, now, days))).toEqual([false, true, false]);
  });
});

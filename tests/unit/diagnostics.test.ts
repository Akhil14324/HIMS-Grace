import { describe, expect, it } from "vitest";

import { barcodePath, code128 } from "@/modules/laboratory/barcode";
import { ageInDays, checkValue, flagOf, inSecondUnit, labStateOf, rangeFor, type Range } from "@/modules/laboratory/policy";
import { FORM_F_LABELS, missingInFormF, scanStateOf, starterTemplates, tellsSex, type FormF } from "@/modules/radiology/policy";
import { ageText } from "@/modules/results/policy";

const range = (over: Partial<Range> = {}): Range => ({ sex: null, ageFromDays: 0, ageToDays: 54_750, low: 10, high: 20, criticalLow: 5, criticalHigh: 30, textValue: null, ...over });
const num = (value: string) => checkValue({ name: "Test", kind: "NUMBER", choices: [] }, value) as { value: string; number: number };

describe("laboratory values", () => {
  it.each([["4.9", "CRITICAL_LOW"], ["5", "CRITICAL_LOW"], ["9.9", "LOW"], ["10", "NORMAL"], ["20", "NORMAL"], ["20.1", "HIGH"], ["30", "CRITICAL_HIGH"]])("%s is %s", (value, flag) => {
    expect(flagOf(num(value), range())).toBe(flag);
  });

  it("says nothing without a range, a value or a measurement", () => {
    expect([flagOf(num("4"), null), flagOf(num(""), range()), flagOf(num("not done"), range()), flagOf(num("4"), range({ low: null, high: null, criticalLow: null, criticalHigh: null }))]).toEqual([null, null, null, null]);
  });

  it("refuses what does not fit the kind of line", () => {
    for (const bad of ["12a", "1,2", "1e5", "1.23456", "<5"]) expect(checkValue({ name: "Test", kind: "NUMBER", choices: [] }, bad)).toHaveProperty("problem");
    const choice = { name: "Protein", kind: "CHOICE" as const, choices: ["Nil", "1+"] };
    expect(checkValue(choice, "9+")).toHaveProperty("problem");
    expect(flagOf(checkValue(choice, "1+") as { value: string; number: null }, range({ textValue: "Nil" }))).toBe("ABNORMAL");
    expect(flagOf(checkValue(choice, "Nil") as { value: string; number: null }, range({ textValue: "Nil" }))).toBe("NORMAL");
  });

  it("chooses the range by sex and age in days, and guesses neither", () => {
    const baby = range({ ageToDays: 28, low: 1 }), woman = range({ sex: "FEMALE", ageFromDays: 6570, low: 2 }), anyone = range({ low: 3 });
    const all = [anyone, woman, baby];
    expect(rangeFor(all, { sex: "FEMALE", ageDays: 28 })).toBe(baby);
    expect(rangeFor(all, { sex: "FEMALE", ageDays: 29 })).toBe(anyone);
    expect(rangeFor(all, { sex: "FEMALE", ageDays: 9000 })).toBe(woman);
    expect(rangeFor(all, { sex: "UNKNOWN", ageDays: 9000 })).toBe(anyone);
    expect(rangeFor(all, { sex: "FEMALE", ageDays: null })).toBe(anyone);
    expect(rangeFor([range({ sex: "MALE" })], { sex: "UNKNOWN", ageDays: 9000 })).toBeNull();
  });

  it("counts ages in days and words, and converts units", () => {
    expect(ageInDays(new Date("2026-12-01"), "2026-12-26")).toBe(25);
    expect(ageText(null, "2026-12-27")).toBe("age unknown");
    expect(["2026-12-26", "2026-06-10", "1992-12-27", "1992-12-28"].map((born) => ageText(new Date(born), "2026-12-27"))).toEqual(["1 day", "6 months", "34 years", "33 years"]);
    expect([inSecondUnit(100, 0.0555), inSecondUnit(null, 2)]).toEqual(["5.55", null]);
  });
});

describe("states", () => {
  it("follows the sample and the report", () => {
    const lab = (status: Parameters<typeof labStateOf>[0]["status"], samples: Parameters<typeof labStateOf>[0]["samples"] = [], versions: Parameters<typeof labStateOf>[0]["versions"] = []) => labStateOf({ status, samples, versions });
    expect([lab("PENDING"), lab("IN_PROGRESS", ["REJECTED"]), lab("IN_PROGRESS", ["COLLECTED", "REJECTED"]), lab("IN_PROGRESS", ["RECEIVED"]), lab("IN_PROGRESS", ["RECEIVED"], ["DRAFT"]), lab("COMPLETED", ["RECEIVED"], ["SIGNED"]), lab("CANCELLED")])
      .toEqual(["TO_COLLECT", "TO_COLLECT", "COLLECTED", "RECEIVED", "ENTERED", "SIGNED", "CLOSED"]);
  });
  it("follows the scan and the report", () => {
    expect([scanStateOf({ status: "PENDING", study: "CANCELLED", versions: [] }), scanStateOf({ status: "IN_PROGRESS", study: "DONE", versions: ["DRAFT"] }), scanStateOf({ status: "COMPLETED", study: "DONE", versions: ["DRAFT", "SIGNED"] })])
      .toEqual(["TO_BOOK", "REPORTED", "SIGNED"]);
  });
});

describe("barcode", () => {
  // "A" is 33 in set B, so its check digit is (104 + 33) mod 103 = 34. Checked by hand and against another program.
  it("draws Code 128", () => {
    expect(code128("A").join("")).toBe("211214" + "111323" + "131123" + "2331112");
    expect(code128("LAB-LVCC-26-27-000001").reduce((a, b) => a + b, 0)).toBe(11 * 23 + 13);
    expect(barcodePath("A", 40).width).toBe(11 * 3 + 13 + 20);
    expect(() => code128("é")).toThrow();
    expect(() => code128("")).toThrow();
  });
});

describe("pregnancy scans", () => {
  it("finds words that would tell the sex", () => {
    for (const text of ["Male foetus", "it is a boy.", "Gender seen", "two GIRLS"]) expect(tellsSex(text)).toBe(true);
    for (const text of ["Single live foetus", "Reason: maternal pain", "Person", "Sextant"]) expect(tellsSex(text)).toBe(false);
    for (const t of starterTemplates("Ultrasound in pregnancy")) expect(tellsSex(t.findings + t.impression)).toBe(false);
  });
  it("lists every blank of Form F", () => {
    const full = { ...Object.fromEntries(Object.keys(FORM_F_LABELS).map((k) => [k, "0"])), lastPeriod: "", patientDeclared: true, doctorDeclared: true } as unknown as FormF;
    expect(missingInFormF(full)).toEqual([]);
    expect(missingInFormF({ ...full, weeks: "", livingSons: "", doctorDeclared: false })).toEqual(["Living sons", "Doctor's declaration", "Last period or weeks of pregnancy"]);
  });
});

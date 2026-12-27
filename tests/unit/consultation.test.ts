import { describe, expect, it } from "vitest";

import { ageText, asNote, checkNote, missingFrom } from "@/modules/consultation/policy";
import { emptyLine, genericParts, patternOf, quantityFor, readRows, readTiming, sameSubstance, timingText, unanswered, type MedicineLine, type Timing } from "@/modules/prescribing/policy";
import { bmiOf, readVitals, vitalsText } from "@/modules/vitals/policy";

const timing = (over: Partial<MedicineLine>): Timing => {
  const read = readTiming(emptyLine({ medicineName: "Test", doseUnit: "tablet", route: "Oral", ...over }));
  if ("problem" in read) throw new Error(read.problem);
  return read.timing;
};
const tablet = { unit: "tablet", strength: "500 mg" };

describe("medicine timings and quantities", () => {
  it("works out how many to hand out", () => {
    expect(quantityFor(timing({}), tablet)).toBe(10);
    expect(quantityFor(timing({ dose: "0.5", days: "3" }), tablet)).toBe(3);
    expect(quantityFor(timing({ dose: "1000", doseUnit: "mg", pattern: "THREE", days: "2" }), tablet)).toBe(12);
    expect(quantityFor(timing({ pattern: "HOURS", everyHours: "8", days: "1" }), tablet)).toBe(3);
    expect(quantityFor(timing({ pattern: "WEEKLY", days: "14" }), tablet)).toBe(2);
    // A vial is opened for each dose.
    expect(quantityFor(timing({ dose: "0.5", doseUnit: "g", days: "2" }), { unit: "vial", strength: "1 g" })).toBe(4);
    expect(quantityFor(timing({ pattern: "NEEDED", days: "" }), tablet)).toBeNull();
    expect(quantityFor(timing({ doseUnit: "drop" }), { unit: "bottle", strength: "0.5%" })).toBeNull();
    expect(quantityFor(timing({ pattern: "TIMES", morning: "1", night: "2" }), tablet)).toBe(15);
  });

  it("says a timing in words and finds its pattern again", () => {
    expect(timingText(timing({}))).toBe("twice a day (1-0-0-1)");
    expect(timingText(timing({ pattern: "TIMES", morning: "1", night: "2" }))).toBe("morning 1, night 2");
    expect(timingText(timing({ pattern: "NEEDED", days: "", everyHours: "6" }))).toBe("when needed, at least 6 hours apart");
    for (const pattern of ["MORNING", "NIGHT", "TWICE", "THREE", "FOUR", "WEEKLY", "NEEDED"] as const) expect(patternOf(timing({ pattern }))).toBe(pattern);
  });

  it("refuses unfinished or strange rows", () => {
    const problem = (over: Partial<MedicineLine>) => readTiming(emptyLine({ medicineName: "Test", doseUnit: "tablet", route: "Oral", ...over }));
    for (const over of [{ dose: "0" }, { dose: "-1" }, { dose: "1e3" }, { doseUnit: "" }, { route: "" }, { days: "" }, { days: "1.5" }, { pattern: "HOURS", everyHours: "" }, { pattern: "TIMES", morning: "", night: "" }, { pattern: "constructor" }] as Partial<MedicineLine>[]) {
      expect(problem(over), JSON.stringify(over)).toHaveProperty("problem");
    }
    expect(readRows("{}")).toBeNull();
    expect(readRows("[null]")).toBeNull();
    expect(readRows("nonsense")).toBeNull();
    expect(readRows('[{"dose":2,"medicineName":"A","extra":1}]')![0]).toMatchObject({ dose: "", medicineName: "A" });
  });

  it("matches the same substance and nothing by accident", () => {
    expect(genericParts("Amoxicillin + Clavulanic acid")).toEqual(["amoxicillin", "clavulanic acid"]);
    expect(sameSubstance("Amoxicillin", "amoxicillin trihydrate")).toBe(true);
    expect(sameSubstance("ace", "aceclofenac")).toBe(false);
    expect(sameSubstance("", "aspirin")).toBe(false);
  });

  it("asks for a reason or a tick, and never lets a block through", () => {
    const warnings = (["BLOCK", "REASON", "CHECK", "NOTE"] as const).map((weight) => ({ line: 0, kind: "INTERACTION" as const, weight, text: "" }));
    expect(unanswered([{ overrideReason: "", acknowledged: false }], warnings)).toHaveLength(3);
    expect(unanswered([{ overrideReason: "ok", acknowledged: true }], warnings).map((w) => w.weight)).toEqual(["BLOCK"]);
  });
});

describe("vitals", () => {
  it("reads numbers, refuses impossible ones, and works out BMI", () => {
    expect(readVitals({ systolic: "120", diastolic: "80", temperatureC: "37.2" })).toMatchObject({ values: { systolic: 120, temperatureC: 37.2, pulse: null } });
    for (const typed of [{}, { note: "only words" }, { systolic: "120" }, { systolic: "80", diastolic: "120" }, { spo2: "101" }, { pulse: "7.5" }, { temperatureC: "98.6" }]) expect(readVitals(typed)).toHaveProperty("problem");
    expect(bmiOf(60, 165)).toBe(22);
    expect(bmiOf(60, null)).toBeNull();
    const read = readVitals({ systolic: "120", diastolic: "80", weightKg: "60", heightCm: "165" });
    expect("values" in read && vitalsText(read.values)).toBe("BP 120/80 mmHg · Weight 60 kg · Height 165 cm · BMI 22");
  });
});

describe("the note", () => {
  it("reads anything that was sent, checks it, and says what is missing", () => {
    expect(asNote(null).complaint).toBe("");
    const note = asNote({ complaint: " Cough ", diagnoses: [{ description: " ", kind: "FINAL" }, { description: "Cough", kind: "x", code: 3 }], followUpOn: "2026-12-31" });
    expect(checkNote(note, "2026-12-27", "2027-12-27")).toMatchObject({ note: { complaint: "Cough", diagnoses: [{ kind: "PROVISIONAL", description: "Cough", code: "" }] } });
    expect(checkNote({ ...note, followUpOn: "2026-12-26" }, "2026-12-27", "2027-12-27")).toHaveProperty("problem");
    expect(missingFrom(asNote({}), ["complaint", "diagnosis"])).toHaveLength(2);
    expect(missingFrom(asNote({}), [])).toEqual([]);
  });

  it("says an age as a clinician does", () => {
    const now = new Date("2026-12-27T00:00:00Z");
    expect(ageText(new Date("1990-01-01"), false, now)).toBe("36 years");
    expect(ageText(new Date("2026-06-28"), false, now)).toBe("5 months");
    expect(ageText(new Date("2026-12-26"), false, now)).toBe("1 day");
    expect(ageText(null, false, now)).toBe("age unknown");
  });
});

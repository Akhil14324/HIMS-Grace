import { describe, expect, it } from "vitest";

import { ageOn, checkRegistration, formatUhid, normaliseMobile, type RegistrationInput } from "@/modules/patients/policy";

const now = new Date("2026-12-24T10:00:00Z");
const blank: RegistrationInput = {
  temporary: false, givenName: "", familyName: "", sex: "", dateOfBirth: "", age: "", mobile: "", noMobileReason: "",
  email: "", addressLine: "", city: "", state: "", postalCode: "", guardianName: "", guardianRelationship: "", guardianPhone: "",
};
const adult = { ...blank, givenName: "Asha", sex: "FEMALE", age: "34", mobile: "90000 00001" };
const problems = (input: Partial<RegistrationInput>) => checkRegistration({ ...adult, ...input }, now).problems.join(" ");

describe("registration rules (D7)", () => {
  it("accepts an adult with name, sex, age and mobile", () => {
    const result = checkRegistration(adult, now);
    expect(result.problems).toEqual([]);
    expect(result.demographics).toMatchObject({ mobile: "9000000001", dobEstimated: true });
  });
  it("asks for each mandatory field", () => {
    expect(problems({ givenName: " " })).toContain("Given name");
    expect(problems({ sex: "" })).toContain("sex");
    expect(problems({ age: "" })).toContain("date of birth or an age");
    expect(problems({ mobile: "" })).toContain("why there is none");
    expect(problems({ mobile: "", noMobileReason: "No phone" })).toBe("");
  });
  it("refuses impossible values", () => {
    expect(problems({ age: "-1" })).toContain("Age");
    expect(problems({ dateOfBirth: "2027-01-01" })).toContain("Date of birth");
    expect(problems({ mobile: "12345" })).toContain("10 digits");
    expect(problems({ mobile: "call me 9000000001" })).toContain("10 digits");
  });
  it("needs a complete guardian under 18", () => {
    expect(problems({ age: "17" })).toContain("guardian is required");
    expect(problems({ age: "18" })).toBe("");
    expect(problems({ age: "6", guardianName: "Meena" })).toContain("needs a name");
    expect(problems({ age: "6", guardianName: "Meena", guardianRelationship: "Mother", guardianPhone: "9000000002" })).toBe("");
    expect(checkRegistration({ ...adult, age: "6" }, now, true).problems).toEqual([]);
  });
  it("lets an unidentified emergency patient be recorded", () => {
    const result = checkRegistration({ ...blank, temporary: true }, now);
    expect(result.problems).toEqual([]);
    expect(result.demographics).toMatchObject({ givenName: "Unknown", sex: "UNKNOWN", dateOfBirth: null });
  });
  it("works out ages and numbers", () => {
    expect(ageOn(new Date("2008-12-25"), now)).toBe(17);
    expect(ageOn(new Date("2008-12-24"), now)).toBe(18);
    expect(normaliseMobile("+91 90000-00001")).toBe("9000000001");
    expect(formatUhid(42)).toBe("HSP-000042");
  });
});

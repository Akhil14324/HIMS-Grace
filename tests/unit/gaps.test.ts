import { describe, expect, it } from "vitest";

import { imageType } from "@/modules/images/policy";
import { allergyTo } from "@/modules/pharmacy/policy";
import { ALLERGY_GROUPS, allergyGroups, sharedGroup } from "@/modules/prescribing/allergy-groups";
import { SETTINGS, parseSetting, type SettingKey } from "@/modules/settings/catalogue";

const groups = allergyGroups(ALLERGY_GROUPS);
const shared = (allergy: string, medicine: string) => sharedGroup([allergy], [medicine], groups);

describe("medicines that share an allergy", () => {
  it("finds the family of an allergy written in ordinary words", () => {
    expect(shared("Penicillin", "amoxicillin + clavulanic acid")).toBe("penicillin");
    expect(shared("penicillins", "Piperacillin")).toBe("penicillin");
    expect(shared("Amoxicillin", "ampicillin")).toBe("penicillin");
    expect(shared("Sulfa drugs", "sulfamethoxazole")).toBe("sulfa");
    expect(shared("Aspirin", "ibuprofen")).toBe("nsaid");
  });
  it("does not warn about what is unrelated", () => {
    expect(shared("Penicillin", "paracetamol")).toBeNull();
    expect(shared("Sulfa drugs", "morphine sulfate")).toBeNull();
    expect(shared("Peanuts", "amoxicillin")).toBeNull();
    expect(shared("", "")).toBeNull();
  });
  it("is used by the pharmacy too, and a row that makes no sense is left out", () => {
    const allergy = { substance: "Penicillin", genericName: null };
    expect(allergyTo([allergy], { name: "Demo capsule", genericName: "amoxicillin" })).toBeUndefined();
    expect(allergyTo([allergy], { name: "Demo capsule", genericName: "amoxicillin" }, groups)).toBe(allergy);
    expect(allergyGroups(["no colon", ": x", "family:", "ab: cde", "family: one; medicine"])).toEqual([{ name: "family", members: ["one", "medicine"] }]);
  });
});

it("every starting value can be saved again on the settings screen", () => {
  for (const key of Object.keys(SETTINGS) as SettingKey[]) {
    const value = SETTINGS[key].default as unknown;
    expect(parseSetting(key, Array.isArray(value) ? value.join("\n") : String(value)), key).toEqual({ value });
  }
});

it("a picture is known by its bytes, not by its name", () => {
  expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))).toBe("image/png");
  expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  for (const text of ["<svg onload=alert(1)>", "GIF89a", "%PDF-1.7", ""]) expect(imageType(new TextEncoder().encode(text))).toBeNull();
});

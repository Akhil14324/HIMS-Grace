import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  isSessionExpired, mfaEnforced, newPasswordProblem, requiredStep, SESSION_ABSOLUTE_MS, SESSION_IDLE_MS,
} from "@/modules/identity/policy";

const now = new Date("2026-12-24T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("session limits", () => {
  it("keeps an active session", () => {
    expect(isSessionExpired({ createdAt: ago(60_000), updatedAt: ago(1000) }, now)).toBe(false);
  });

  it("ends an idle session", () => {
    expect(isSessionExpired({ createdAt: ago(SESSION_IDLE_MS * 2), updatedAt: ago(SESSION_IDLE_MS + 1) }, now)).toBe(true);
  });

  it("ends a session at the hard limit however active it is", () => {
    expect(isSessionExpired({ createdAt: ago(SESSION_ABSOLUTE_MS + 1), updatedAt: now }, now)).toBe(true);
  });
});

describe("required steps", () => {
  const account = { mustChangePassword: false, twoFactorEnabled: false, roleCodes: [] as string[] };

  it("puts the password change first", () => {
    expect(requiredStep({ ...account, mustChangePassword: true, roleCodes: ["SUPER_ADMIN"] })).toBe("/change-password");
  });

  it.each(["SUPER_ADMIN", "HOSPITAL_ADMIN"])("requires two-step verification for %s", (role) => {
    expect(requiredStep({ ...account, roleCodes: [role] })).toBe("/set-up-mfa");
    expect(requiredStep({ ...account, roleCodes: [role], twoFactorEnabled: true })).toBeNull();
  });

  it("asks nothing more of others", () => {
    expect(requiredStep({ ...account, roleCodes: ["RECEPTION"] })).toBeNull();
  });
});

describe("when two-step verification applies", () => {
  it("is skipped only by the development server on this computer", () => {
    expect(mfaEnforced("http://localhost:3000", "development")).toBe(false);
    expect(mfaEnforced("http://127.0.0.1:3000", "development")).toBe(false);
    expect(mfaEnforced("http://localhost:3000", "production")).toBe(true);
    expect(mfaEnforced("http://localhost:3000", undefined)).toBe(true);
    expect(mfaEnforced("https://hims.example.test", "development")).toBe(true);
    expect(mfaEnforced("http://localhost.example.test", "development")).toBe(true);
  });

  it("is switched off elsewhere only by the exact demo setting", () => {
    expect(mfaEnforced("https://hims.example.test", "production", "off-demo-only")).toBe(false);
    for (const setting of [undefined, "", "off", "false", "OFF-DEMO-ONLY", "off-demo-only "]) {
      expect(mfaEnforced("https://hims.example.test", "production", setting), String(setting)).toBe(true);
    }
  });

  const keyed = { mustChangePassword: true, twoFactorEnabled: false, hasPasskey: true, roleCodes: ["SUPER_ADMIN"] };

  it("asks for the passkey before anything else", () => {
    expect(requiredStep(keyed)).toBe("/verify-passkey");
    expect(requiredStep({ ...keyed, passkeyVerified: true })).toBe("/change-password");
    expect(requiredStep({ ...keyed, passkeyVerified: true, mustChangePassword: false })).toBeNull();
  });

  it("asks for neither when not enforced", () => {
    expect(requiredStep({ ...keyed, mustChangePassword: false }, false)).toBeNull();
    expect(requiredStep({ ...keyed, mustChangePassword: false, hasPasskey: false }, false)).toBeNull();
  });
});

describe("new passwords", () => {
  it("checks length, confirmation and difference", () => {
    expect(newPasswordProblem("a", "short", "short")).toMatch(/at least 12/);
    expect(newPasswordProblem("a", "x".repeat(129), "x".repeat(129))).toMatch(/at most/);
    expect(newPasswordProblem("a", "long-enough-one", "long-enough-two")).toMatch(/do not match/);
    expect(newPasswordProblem("long-enough-one", "long-enough-one", "long-enough-one")).toMatch(/different/);
    expect(newPasswordProblem("a", "long-enough-one", "long-enough-one")).toBeNull();
  });
});

describe("every application page", () => {
  const pages = readdirSync("src/app/(app)", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith("page.tsx"));

  it.each(pages)("%s checks the user itself", (file) => {
    expect(readFileSync(join("src/app/(app)", file), "utf8")).toContain("await requireUser();");
  });
});

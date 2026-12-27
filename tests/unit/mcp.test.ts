import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { catalog, describe as describeAction, HELD_BACK, READS } from "@/server/mcp/actions";
import { redirectMatches, sign, validRedirect, verifierMatches, verify } from "@/server/mcp/oauth";
import { assertNoSecrets, clean, models, plainData, readable } from "@/server/mcp/records";
import { checkUrl } from "@/server/mcp/safe-fetch";

vi.stubEnv("BETTER_AUTH_SECRET", "unit-test-secret-of-at-least-32-characters");
vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");

describe("connector actions", () => {
  it("offers the modules' actions but not signing in, passwords or signatures", () => {
    const names = [...catalog().keys()];
    expect(names.length).toBeGreaterThan(200);
    expect(names).toContain("patients.registerPatient");
    expect(names.filter((n) => n.startsWith("identity."))).toEqual([]);
    for (const held of HELD_BACK) expect(names).not.toContain(held);
    for (const read of READS) expect(names, read).toContain(read);
  });

  it("shows the field names an action reads, with the helpers it uses", () => {
    expect(describeAction("patients.registerPatient")).toContain('f("givenName")');
  });
});

describe("connector sign-in", () => {
  it("accepts only what it signed, of the right kind and in time", () => {
    const token = sign("access", { u: "1" }, 60);
    expect(verify<{ u: string }>("access", token)?.u).toBe("1");
    expect(verify("refresh", token)).toBeNull();
    expect(verify("access", `${token}x`)).toBeNull();
    expect(verify("access", sign("access", { u: "1" }, -1))).toBeNull();
  });

  it("checks redirect addresses and PKCE", () => {
    expect(validRedirect("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(validRedirect("http://evil.example/cb")).toBe(false);
    expect(redirectMatches(["https://a.example/cb"], "https://a.example/other")).toBe(false);
    const verifier = "v".repeat(50);
    expect(verifierMatches(verifier, createHash("sha256").update(verifier).digest("base64url"))).toBe(true);
    expect(verifierMatches("w".repeat(50), createHash("sha256").update(verifier).digest("base64url"))).toBe(false);
  });
});

describe("direct records", () => {
  it("keeps sign-in tables, secrets and nested writes out", () => {
    expect(readable()).toContain("Patient");
    expect(readable()).not.toContain("Account");
    expect(() => assertNoSecrets({ include: { accounts: true } })).toThrow();
    expect(() => assertNoSecrets({ where: { password: { startsWith: "a" } } })).toThrow();
    expect(clean({ a: { backupCodes: "x", name: "n" } })).toEqual({ a: { backupCodes: "[hidden]", name: "n" } });
    const hospital = models().get("Hospital")!;
    expect(plainData(hospital, { name: "x" })).toEqual({ name: "x" });
    expect(() => plainData(hospital, { branches: { deleteMany: {} } })).toThrow();
    expect(() => plainData(hospital, { name: { set: "x" } })).toThrow();
  });

  it("downloads only from public https addresses", () => {
    for (const u of ["http://example.com/a", "https://127.0.0.1/a", "https://10.1.2.3/a", "file:///etc/passwd"]) expect(() => checkUrl(u), u).toThrow();
  });
});

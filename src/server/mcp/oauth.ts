/**
 * OAuth 2.1 sign-in for Claude and ChatGPT, with PKCE. Consent is given from a browser that is already signed in
 * to HIMS, so the password, two-step verification and lockout rules are the application's own.
 *
 * No new tables: registrations, codes and tokens are signed with the sign-in secret, and the append-only audit
 * log remembers what was used or revoked. A password change or a switched-off account ends every connection.
 */
import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { countAudit, recordAudit } from "@/modules/audit/service";
import type { CurrentUser } from "@/modules/identity/service";
import { getDb } from "@/server/db/client";
import { getAuthEnv } from "@/server/env";

export const ACCESS_SECONDS = 60 * 60;
const REFRESH_SECONDS = 30 * 24 * 60 * 60;
const EPOCH = new Date(0);
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const APP_SCHEMES = ["cursor:", "vscode:", "vscode-insiders:"];

/** Off unless MCP_ENABLED is exactly "true". */
export const mcpOn = () => process.env.MCP_ENABLED === "true";
export const baseUrl = () => new URL(getAuthEnv().BETTER_AUTH_URL).origin;

const hmac = (data: string) =>
  createHmac("sha256", createHmac("sha256", getAuthEnv().BETTER_AUTH_SECRET).update("hims-mcp-v1").digest()).update(data).digest("base64url");

type Kind = "client" | "code" | "access" | "refresh";

export function sign(kind: Kind, payload: Record<string, unknown>, seconds?: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, t: kind, ...(seconds ? { exp: Math.floor(Date.now() / 1000) + seconds } : {}) })).toString("base64url");
  return `${body}.${hmac(body)}`;
}

/** The payload, or null when it was not signed here, is of another kind or has run out. */
export function verify<T>(kind: Kind, token: unknown): T | null {
  if (typeof token !== "string" || token.length > 8_000) return null;
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const expected = Buffer.from(hmac(body));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString()) as { t: Kind; exp?: number };
  if (data.t !== kind || (data.exp !== undefined && data.exp < Date.now() / 1000)) return null;
  return data as T;
}

export function validRedirect(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 600) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return LOOPBACK.includes(url.hostname);
  return APP_SCHEMES.includes(url.protocol);
}

/** Exact match, except that an address on this computer may come back on another port (RFC 8252). */
export function redirectMatches(registered: string[], asked: string): boolean {
  if (!validRedirect(asked)) return false;
  return registered.some((r) => {
    if (r === asked) return true;
    const a = new URL(r);
    const b = new URL(asked);
    if (a.protocol !== "http:" || !LOOPBACK.includes(a.hostname)) return false;
    a.port = "";
    b.port = "";
    return a.href === b.href;
  });
}

export function verifierMatches(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return createHash("sha256").update(verifier).digest("base64url") === challenge;
}

export interface Client { n: string; r: string[] }
export interface Grant { g: string; u: string; c: string; s: "read" | "write"; st: string }
export interface Code extends Grant { j: string; r: string; cc: string }
export interface Refresh extends Grant { j: string }

export const clientKey = (clientId: string) => createHash("sha256").update(clientId).digest("base64url").slice(0, 24);

/** The person as they are now, with a stamp that changes with their password. Null when they may not connect. */
export async function personFor(userId: string): Promise<{ stamp: string; user: CurrentUser } | null> {
  const db = getDb();
  const now = new Date();
  const row = await db.user.findUnique({
    where: { id: userId },
    include: { accounts: { where: { providerId: "credential" }, select: { password: true } } },
  });
  if (!row || row.status !== "ACTIVE" || row.mustChangePassword) return null;
  const roles = await db.userRole.findMany({
    where: {
      userId, revokedAt: null, pendingApproval: false, validFrom: { lte: now },
      OR: [{ validTo: null }, { validTo: { gt: now } }], role: { isActive: true },
    },
    select: { role: { select: { code: true } } },
  });
  return {
    stamp: hmac(`stamp:${row.accounts.at(0)?.password ?? ""}`).slice(0, 22),
    user: {
      id: row.id,
      // Filled with the connection's id by the caller, so the audit log shows which connection did what.
      sessionId: "",
      name: row.name,
      employeeId: row.employeeId,
      twoFactorEnabled: true,
      mustChangePassword: false,
      hasPasskey: false,
      passkeyVerified: true,
      roleCodes: roles.map((r) => r.role.code),
    },
  };
}

const revoked = async (grantId: string) => (await countAudit("mcp.revoked", "mcp_grant", grantId, EPOCH)) > 0;

export const revoke = (grantId: string, actorId: string) =>
  recordAudit({ action: "mcp.revoked", outcome: "SUCCESS", entityType: "mcp_grant", entityId: grantId, actorId });

/** True the first time only. Written before it is counted, so two at once cannot both pass. */
async function firstUse(action: string, id: string, actorId: string): Promise<boolean> {
  await recordAudit({ action, outcome: "SUCCESS", entityType: "mcp_ticket", entityId: id, actorId });
  return (await countAudit(action, "mcp_ticket", id, EPOCH)) === 1;
}

/** The person and grant behind an access or refresh token that is still good, or null. */
export async function alive<T extends Grant>(grant: T | null) {
  if (!grant || (await revoked(grant.g))) return null;
  const person = await personFor(grant.u);
  if (!person || person.stamp !== grant.st) return null;
  return { grant, user: { ...person.user, sessionId: grant.g } };
}

const tokens = (grant: Grant) => {
  const { g, u, c, s, st } = grant;
  return {
    access_token: sign("access", { g, u, c, s, st }, ACCESS_SECONDS),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: sign("refresh", { g, u, c, s, st, j: randomUUID() }, REFRESH_SECONDS),
    scope: s === "write" ? "read write" : "read",
  };
};

export async function exchangeCode(input: { code: string; clientId: string; redirectUri: string; verifier: string }) {
  const code = verify<Code>("code", input.code);
  if (!code || code.c !== clientKey(input.clientId) || code.r !== input.redirectUri || !verifierMatches(input.verifier, code.cc)) return null;
  if (!(await firstUse("mcp.code_used", code.j, code.u)) || !(await alive(code))) return null;
  return tokens(code);
}

/** A refresh token works once. Showing a used one again means it leaked, so the connection ends. */
export async function refresh(input: { token: string; clientId: string }) {
  const old = verify<Refresh>("refresh", input.token);
  if (!old || old.c !== clientKey(input.clientId) || !(await alive(old))) return null;
  if (!(await firstUse("mcp.refresh_used", old.j, old.u))) {
    await revoke(old.g, old.u);
    return null;
  }
  return tokens(old);
}

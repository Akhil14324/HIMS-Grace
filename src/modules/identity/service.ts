import "server-only";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { countAudit, lastAuditAt, recordAudit } from "@/modules/audit/service";
import { settingOf } from "@/modules/settings/service";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { getAuthEnv } from "@/server/env";
import { agentUser } from "@/server/mcp/context";

import {
  isSessionExpired, LOCKOUT_MS, MAX_PASSWORD_ATTEMPTS, MAX_SOURCE_FAILURES, mfaEnforced, newPasswordProblem,
  passkeyPending, passwordExpired, requiredStep, SESSION_TOUCH_MS,
} from "./policy";

export interface CurrentUser {
  id: string;
  sessionId: string;
  name: string;
  employeeId: string;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  hasPasskey: boolean;
  passkeyVerified: boolean;
  roleCodes: string[];
}

export type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const LOCKED = "Too many attempts. Wait 15 minutes, or ask an administrator.";
const SOURCE_BLOCKED = "Too many attempts from this connection. Wait 15 minutes and try again.";

export const secondFactorRequired = () =>
  mfaEnforced(getAuthEnv().BETTER_AUTH_URL, process.env.NODE_ENV, process.env.HIMS_SECOND_FACTOR);

/**
 * The signed-in user, or null. Also applies the idle limit. Cached for one request.
 * A valid session is not enough to use the application: see `requireUser`.
 */
export const getCurrentUser = cache(() => readSession(true));

/** The same, without counting as activity: a screen asking for news by itself must not keep someone signed in. */
export const peekCurrentUser = cache(() => readSession(false));

async function readSession(touch: boolean): Promise<CurrentUser | null> {
  // A tool call from a connected AI app, already checked against its token (server/mcp/oauth.ts).
  const agent = agentUser();
  if (agent) return agent;
  // Read the request first: that marks the page as per-request, so a build never needs the
  // sign-in settings.
  const requestHeaders = await headers();
  const found = await getAuth().api.getSession({ headers: requestHeaders });
  if (!found) return null;

  const db = getDb();
  const now = new Date();
  const [session, idleMinutes, passwordDays] = await Promise.all([
    db.session.findUnique({
      where: { id: found.session.id },
      include: { user: { include: {
        _count: { select: { passkeys: true } },
        // Nothing but a password change writes this row, so its last update is when the password was set.
        accounts: { where: { providerId: "credential" }, select: { updatedAt: true } },
      } } },
    }),
    settingOf("security.idleMinutes", {}), settingOf("security.passwordDays", {}),
  ]);
  if (!session) return null;
  if (isSessionExpired(session, now, idleMinutes * 60_000) || session.user.status !== "ACTIVE") {
    await db.session.deleteMany({ where: { id: session.id } });
    await recordAudit({ action: "auth.session_ended", outcome: "DENIED", entityType: "session", entityId: session.id, actorId: session.userId });
    return null;
  }
  if (touch && now.getTime() - session.updatedAt.getTime() > SESSION_TOUCH_MS) {
    await db.session.updateMany({ where: { id: session.id }, data: { updatedAt: now } });
  }

  const roles = await db.userRole.findMany({
    where: {
      userId: session.userId,
      revokedAt: null,
      pendingApproval: false,
      validFrom: { lte: now },
      OR: [{ validTo: null }, { validTo: { gt: now } }],
      role: { isActive: true },
    },
    select: { role: { select: { code: true } } },
  });
  return {
    id: session.userId,
    sessionId: session.id,
    name: session.user.name,
    employeeId: session.user.employeeId,
    twoFactorEnabled: session.user.twoFactorEnabled,
    mustChangePassword: session.user.mustChangePassword || passwordExpired(session.user.accounts.at(0)?.updatedAt, now, passwordDays),
    hasPasskey: session.user._count.passkeys > 0,
    passkeyVerified: session.passkeyVerifiedAt !== null,
    roleCodes: roles.map((r) => r.role.code),
  };
}

/**
 * The guard for every page, action and service that needs a signed-in user. It redirects when
 * there is no session or a required step is unfinished. It does not check permissions (step 2d).
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  const step = requiredStep(user, secondFactorRequired());
  if (step) redirect(step);
  return user;
}

/**
 * Records a password attempt and says whether it may proceed. The attempt is written before the
 * password is checked, so parallel guesses cannot slip past the limit.
 */
export async function allowPasswordAttempt(subject: string): Promise<boolean> {
  const windowStart = new Date(Date.now() - LOCKOUT_MS);
  const success = await lastAuditAt("auth.password_accepted", subject);
  const since = success && success > windowStart ? success : windowStart;
  if ((await countAudit("auth.password_attempt", "account", subject, since)) >= MAX_PASSWORD_ATTEMPTS) return false;
  await recordAudit({ action: "auth.password_attempt", outcome: "SUCCESS", entityType: "account", entityId: subject });
  return (await countAudit("auth.password_attempt", "account", subject, since)) <= MAX_PASSWORD_ATTEMPTS;
}

/**
 * The caller's address as the host's proxy reports it (X-Real-IP on Railway and Vercel), or null.
 * X-Forwarded-For is not read: the caller can write it. Without a proxy there is no limit by address.
 */
export async function sourceAddress(): Promise<string | null> {
  const value = (await headers()).get("x-real-ip")?.trim();
  return value && isIP(value) ? value : null;
}

/**
 * Like `allowPasswordAttempt`, for one address across all accounts. Only failures count: each
 * accepted password cancels its own attempt, so signing in does not buy more guesses.
 */
async function allowSource(source: string): Promise<boolean> {
  const since = new Date(Date.now() - LOCKOUT_MS);
  const failures = async () =>
    (await countAudit("auth.source_attempt", "source", source, since))
      - (await countAudit("auth.source_accepted", "source", source, since));
  if ((await failures()) >= MAX_SOURCE_FAILURES) return false;
  await recordAudit({ action: "auth.source_attempt", outcome: "SUCCESS", entityType: "source", entityId: source });
  return (await failures()) <= MAX_SOURCE_FAILURES;
}

/** A stable key for a typed employee ID, so what was typed is never stored. */
export const subjectFor = (employeeId: string) =>
  createHmac("sha256", getAuthEnv().BETTER_AUTH_SECRET).update(employeeId.toLowerCase()).digest("hex");

export const passwordAccepted = (subject: string, actorId?: string) =>
  recordAudit({ action: "auth.password_accepted", outcome: "SUCCESS", entityType: "account", entityId: subject, actorId });

export async function completeSignIn(userId: string) {
  await getDb().user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  await recordAudit({
    action: "auth.sign_in", outcome: "SUCCESS", entityType: "user", entityId: userId, actorId: userId,
    ipAddress: await sourceAddress(),
  });
}

export async function signIn(employeeId: string, password: string): Promise<Result & { needsCode?: boolean; needsPasskey?: boolean }> {
  const wrong = fail("Employee ID or password is incorrect.");
  if (!employeeId || !password) return wrong;
  const subject = subjectFor(employeeId);
  const ipAddress = await sourceAddress();
  // Employee IDs cannot contain a colon, so this never matches an account's key.
  const source = ipAddress ? subjectFor(`source:${ipAddress}`) : null;
  const refused = (outcome: "DENIED" | "FAILED", reason?: string) => recordAudit({
    action: "auth.sign_in", outcome, entityType: "account", entityId: subject, ipAddress,
    metadata: reason ? { reason } : undefined,
  });
  // Before the account's own count, so that a blocked address cannot go on locking accounts.
  if (source && !(await allowSource(source))) {
    await refused("DENIED", "source");
    return fail(SOURCE_BLOCKED);
  }
  if (!(await allowPasswordAttempt(subject))) {
    await refused("DENIED", "locked");
    return fail(LOCKED);
  }
  const accepted = async (actorId?: string) => {
    await passwordAccepted(subject, actorId);
    if (source) await recordAudit({ action: "auth.source_accepted", outcome: "SUCCESS", entityType: "source", entityId: source });
  };
  try {
    const response = await getAuth().api.signInUsername({
      body: { username: employeeId, password },
      headers: await headers(),
    });
    if ("twoFactorRedirect" in response) {
      await accepted();
      return { ok: true, needsCode: true };
    }
    await accepted(response.user.id);
    const account = await getDb().user.findUniqueOrThrow({
      where: { id: response.user.id },
      select: { twoFactorEnabled: true, _count: { select: { passkeys: true } } },
    });
    // The sign-in is complete, and recorded, only once the passkey has been checked.
    if (secondFactorRequired() && !account.twoFactorEnabled && account._count.passkeys > 0) {
      return { ok: true, needsPasskey: true };
    }
    await completeSignIn(response.user.id);
    return { ok: true };
  } catch (error) {
    if (!isAPIError(error)) throw error;
    await refused("FAILED");
    return wrong;
  }
}

/** The second step of signing in: a code from the authenticator app, or a backup code. */
export async function verifySignInCode(code: string): Promise<Result> {
  const value = code.trim();
  const api = getAuth().api;
  try {
    const request = { body: { code: value }, headers: await headers() };
    const response = /^\d{6}$/.test(value) ? await api.verifyTOTP(request) : await api.verifyBackupCode(request);
    if (!response.user) return fail("That code was not accepted.");
    await completeSignIn(response.user.id);
    return { ok: true };
  } catch (error) {
    if (!isAPIError(error)) throw error;
    await recordAudit({ action: "auth.code_rejected", outcome: "FAILED", entityType: "session", ipAddress: await sourceAddress() });
    return fail("That code was not accepted. If this keeps happening, start again from sign-in.");
  }
}

export async function changePassword(current: string, next: string, confirmation: string): Promise<Result> {
  const user = await verifiedUser();
  const problem = newPasswordProblem(current, next, confirmation);
  if (problem) return fail(problem);
  const subject = subjectFor(user.employeeId);
  if (!(await allowPasswordAttempt(subject))) return fail(LOCKED);
  try {
    await getAuth().api.changePassword({
      body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
      headers: await headers(),
    });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return fail("The current password is incorrect.");
  }
  await passwordAccepted(subject, user.id);
  await getDb().user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
  await recordAudit({ action: "auth.password_changed", outcome: "SUCCESS", entityType: "user", entityId: user.id, actorId: user.id });
  return { ok: true };
}

/** The signed-in user, who may not yet have passed the passkey check. */
export async function sessionUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  return user;
}

/** For changes to the account itself: the second factor, where one is due, has been given. */
export async function verifiedUser(): Promise<CurrentUser> {
  const user = await sessionUser();
  if (passkeyPending(user, secondFactorRequired())) redirect("/verify-passkey");
  return user;
}

/** Creates the authenticator secret. It takes effect only once a code from it is confirmed. */
export async function startMfaSetup(password: string): Promise<Result & { uri?: string; backupCodes?: string[] }> {
  const user = await verifiedUser();
  if (user.mustChangePassword) redirect("/change-password");
  const subject = subjectFor(user.employeeId);
  if (!(await allowPasswordAttempt(subject))) return fail(LOCKED);
  try {
    const response = await getAuth().api.enableTwoFactor({ body: { password }, headers: await headers() });
    if (!("totpURI" in response)) return fail("Two-step verification could not be started.");
    await passwordAccepted(subject, user.id);
    return { ok: true, uri: response.totpURI, backupCodes: response.backupCodes };
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return fail("The password is incorrect.");
  }
}

export async function confirmMfaSetup(code: string): Promise<Result> {
  const user = await verifiedUser();
  if (user.mustChangePassword) redirect("/change-password");
  try {
    await getAuth().api.verifyTOTP({ body: { code: code.trim() }, headers: await headers() });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return fail("That code was not accepted. Check the time on your phone and try the next code.");
  }
  // Sessions that started without a code must not outlive this. The library has just replaced
  // the current one, so keep only the newest.
  const db = getDb();
  const newest = await db.session.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "desc" } });
  await db.session.deleteMany({ where: { userId: user.id, id: { not: newest?.id } } });
  await recordAudit({ action: "auth.mfa_enabled", outcome: "SUCCESS", entityType: "user", entityId: user.id, actorId: user.id });
  return { ok: true };
}

export async function signOut(): Promise<void> {
  const user = await getCurrentUser();
  if (user) {
    await getAuth().api.signOut({ headers: await headers() });
    await recordAudit({ action: "auth.sign_out", outcome: "SUCCESS", entityType: "user", entityId: user.id, actorId: user.id });
  }
}

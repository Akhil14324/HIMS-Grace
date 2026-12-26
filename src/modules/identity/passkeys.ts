/**
 * Passkeys (WebAuthn) as the second step of signing in: Windows Hello, a phone's screen lock or
 * a security key. The device keeps the private key; the database holds only the public key.
 * The device must verify its owner (PIN or biometric), so a found security key is not enough.
 */
import "server-only";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse,
  verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { recordAudit } from "@/modules/audit/service";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { getAuthEnv } from "@/server/env";

import {
  allowPasswordAttempt, completeSignIn, passwordAccepted, secondFactorRequired, sessionUser,
  sourceAddress, subjectFor, verifiedUser, type Result,
} from "./service";

const CHALLENGE_MS = 5 * 60_000;
const RETRY = "That passkey was not accepted. Try again, or sign out and start over.";
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function site() {
  const url = new URL(getAuthEnv().BETTER_AUTH_URL);
  return { rpID: url.hostname, origin: url.origin };
}

const issue = (sessionId: string, challenge: string) =>
  getDb().session.update({ where: { id: sessionId }, data: { webauthnChallenge: challenge, webauthnIssuedAt: new Date() } });

/** The outstanding challenge, taken so that it cannot be used twice. */
async function takeChallenge(sessionId: string): Promise<string | null> {
  const db = getDb();
  const session = await db.session.findUnique({ where: { id: sessionId } });
  if (!session?.webauthnChallenge || !session.webauthnIssuedAt) return null;
  const taken = await db.session.updateMany({
    where: { id: sessionId, webauthnChallenge: session.webauthnChallenge },
    data: { webauthnChallenge: null, webauthnIssuedAt: null },
  });
  const fresh = Date.now() - session.webauthnIssuedAt.getTime() <= CHALLENGE_MS;
  return taken.count === 1 && fresh ? session.webauthnChallenge : null;
}

export async function startPasskeyRegistration(password: string) {
  const user = await verifiedUser();
  if (user.mustChangePassword) redirect("/change-password");
  if (!secondFactorRequired()) return fail("Two-step verification is switched off on this copy.");
  const subject = subjectFor(user.employeeId);
  if (!(await allowPasswordAttempt(subject))) return fail("Too many attempts. Wait 15 minutes, or ask an administrator.");
  try {
    await getAuth().api.verifyPassword({ body: { password }, headers: await headers() });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return fail("The password is incorrect.");
  }
  await passwordAccepted(subject, user.id);
  const existing = await getDb().passkey.findMany({ where: { userId: user.id } });
  const options = await generateRegistrationOptions({
    rpName: "HIMS",
    rpID: site().rpID,
    userName: user.employeeId,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  await issue(user.sessionId, options.challenge);
  return { ok: true as const, options };
}

export async function finishPasskeyRegistration(response: RegistrationResponseJSON): Promise<Result> {
  const user = await verifiedUser();
  if (user.mustChangePassword) redirect("/change-password");
  const challenge = await takeChallenge(user.sessionId);
  if (!challenge) return fail("That took too long. Start again.");
  const { rpID, origin } = site();
  let checked;
  try {
    checked = await verifyRegistrationResponse({
      response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    });
  } catch {
    return fail("The passkey could not be added.");
  }
  if (!checked.verified) return fail("The passkey could not be added.");
  const { credential } = checked.registrationInfo;
  const db = getDb();
  const audit = { outcome: "SUCCESS" as const, entityType: "user", entityId: user.id, actorId: user.id };
  await db.$transaction(async (tx) => {
    await tx.passkey.create({
      data: {
        userId: user.id, credentialId: credential.id, publicKey: credential.publicKey,
        counter: BigInt(credential.counter), transports: credential.transports ?? [],
      },
    });
    await tx.session.update({ where: { id: user.sessionId }, data: { passkeyVerifiedAt: new Date() } });
    // Sessions that started without a second factor must not outlive this.
    await tx.session.deleteMany({ where: { userId: user.id, id: { not: user.sessionId } } });
    await recordAudit({ action: "auth.passkey_added", ...audit }, tx);
    // A passkey replaces the authenticator app. In one transaction, so the account always has one of them.
    if (user.twoFactorEnabled) {
      await tx.twoFactor.deleteMany({ where: { userId: user.id } });
      await tx.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false } });
      await recordAudit({ action: "auth.authenticator_removed", ...audit }, tx);
    }
  });
  return { ok: true };
}

export async function startPasskeyCheck() {
  const user = await sessionUser();
  const existing = await getDb().passkey.findMany({ where: { userId: user.id } });
  if (!existing.length) return fail("This account has no passkey.");
  const options = await generateAuthenticationOptions({
    rpID: site().rpID,
    allowCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    userVerification: "required",
  });
  await issue(user.sessionId, options.challenge);
  return { ok: true as const, options };
}

export async function finishPasskeyCheck(response: AuthenticationResponseJSON): Promise<Result> {
  const user = await sessionUser();
  const db = getDb();
  const rejected = async () => {
    await recordAudit({
      action: "auth.passkey_rejected", outcome: "FAILED", entityType: "user", entityId: user.id, actorId: user.id,
      ipAddress: await sourceAddress(),
    });
    return fail(RETRY);
  };
  const challenge = await takeChallenge(user.sessionId);
  // Looked up within this account: somebody else's passkey opens nothing.
  const passkey = await db.passkey.findFirst({ where: { userId: user.id, credentialId: String(response?.id) } });
  if (!challenge || !passkey) return rejected();
  const { rpID, origin } = site();
  let checked;
  try {
    checked = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: passkey.credentialId, publicKey: new Uint8Array(passkey.publicKey), counter: Number(passkey.counter) },
    });
  } catch {
    return rejected();
  }
  if (!checked.verified) return rejected();
  const now = new Date();
  await db.passkey.update({ where: { id: passkey.id }, data: { counter: BigInt(checked.authenticationInfo.newCounter), lastUsedAt: now } });
  await db.session.update({ where: { id: user.sessionId }, data: { passkeyVerifiedAt: now } });
  await completeSignIn(user.id);
  return { ok: true };
}

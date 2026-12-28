import { ADMIN_ROLES, CLINICAL_ROLES } from "@/modules/access/catalogue";

/** Sign-in and session rules. Pure values and functions, so they can be tested directly. */

/** Unless the security.idleMinutes setting says otherwise. */
export const SESSION_IDLE_MS = 15 * 60_000;
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60_000;
/** Activity is written at most this often. */
export const SESSION_TOUCH_MS = 60_000;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const MAX_PASSWORD_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60_000;
/** Failed sign-ins allowed from one address in that time. High, because a hospital shares one. */
export const MAX_SOURCE_FAILURES = 30;

/** Holders of these roles must use two-step verification: administrators and clinicians. */
export const MFA_REQUIRED_ROLES = [...ADMIN_ROLES, ...CLINICAL_ROLES];

export function isSessionExpired(session: { createdAt: Date; updatedAt: Date }, now: Date, idleMs = SESSION_IDLE_MS): boolean {
  return (
    now.getTime() - session.updatedAt.getTime() > idleMs ||
    now.getTime() - session.createdAt.getTime() > SESSION_ABSOLUTE_MS
  );
}

/** Whether a password set at that moment has to be renewed. `days` is the security.passwordDays setting; 0 means never. */
export const passwordExpired = (setAt: Date | undefined, now: Date, days: number): boolean =>
  days > 0 && !!setAt && now.getTime() - setAt.getTime() > days * 86_400_000;

/** The only value of HIMS_SECOND_FACTOR that turns two-step verification off. */
export const DEMO_PASSWORD_ONLY = "off-demo-only";

/**
 * Two-step verification is required unless this is the development server (`npm run dev`) on this
 * computer, or a demonstration copy that says so with exactly HIMS_SECOND_FACTOR=off-demo-only.
 * Anything else, including a missing or misspelt value, keeps it on.
 */
export function mfaEnforced(baseUrl: string, nodeEnv: string | undefined, setting?: string): boolean {
  if (setting === DEMO_PASSWORD_ONLY) return false;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname);
  return !(nodeEnv === "development" && local);
}

export interface AccountState {
  mustChangePassword: boolean;
  /** An authenticator app is set up; its code was asked for before the session began. */
  twoFactorEnabled: boolean;
  hasPasskey?: boolean;
  passkeyVerified?: boolean;
  roleCodes: string[];
  /** A staff login opened by a Super Admin, who has finished their own steps. */
  openedBy?: { id: string; name: string };
}

/** A passkey-only account whose session has had the password but not the passkey. */
export const passkeyPending = (account: AccountState, enforced: boolean): boolean =>
  enforced && !!account.hasPasskey && !account.twoFactorEnabled && !account.passkeyVerified;

/** What a signed-in user must finish before using the application, if anything. */
export function requiredStep(
  account: AccountState, enforced = true,
): "/verify-passkey" | "/change-password" | "/set-up-mfa" | null {
  if (account.openedBy) return null;
  // First, so a password alone cannot change the password or add another second factor.
  if (passkeyPending(account, enforced)) return "/verify-passkey";
  if (account.mustChangePassword) return "/change-password";
  if (enforced && !account.twoFactorEnabled && !account.hasPasskey
    && account.roleCodes.some((c) => MFA_REQUIRED_ROLES.includes(c))) {
    return "/set-up-mfa";
  }
  return null;
}

export function newPasswordProblem(current: string, next: string, confirmation: string): string | null {
  if (next.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (next.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (next !== confirmation) return "The two new passwords do not match.";
  if (next === current) return "Choose a password different from the current one.";
  return null;
}

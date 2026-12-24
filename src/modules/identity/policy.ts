import { ADMIN_ROLES, CLINICAL_ROLES } from "@/modules/access/catalogue";

/** Sign-in and session rules. Pure values and functions, so they can be tested directly. */

export const SESSION_IDLE_MS = 15 * 60_000;
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60_000;
/** Activity is written at most this often. */
export const SESSION_TOUCH_MS = 60_000;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const MAX_PASSWORD_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60_000;

/** Holders of these roles must use two-step verification: administrators and clinicians. */
export const MFA_REQUIRED_ROLES = [...ADMIN_ROLES, ...CLINICAL_ROLES];

export function isSessionExpired(session: { createdAt: Date; updatedAt: Date }, now: Date): boolean {
  return (
    now.getTime() - session.updatedAt.getTime() > SESSION_IDLE_MS ||
    now.getTime() - session.createdAt.getTime() > SESSION_ABSOLUTE_MS
  );
}

export interface AccountState {
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  roleCodes: string[];
}

/** What a signed-in user must finish before using the application, if anything. */
export function requiredStep(account: AccountState): "/change-password" | "/set-up-mfa" | null {
  if (account.mustChangePassword) return "/change-password";
  if (!account.twoFactorEnabled && account.roleCodes.some((c) => MFA_REQUIRED_ROLES.includes(c))) {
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

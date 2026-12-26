import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor, username } from "better-auth/plugins";

import { mfaEnforced, PASSWORD_MAX, PASSWORD_MIN, SESSION_ABSOLUTE_MS } from "@/modules/identity/policy";
import { getDb } from "@/server/db/client";
import { getAuthEnv } from "@/server/env";

/**
 * The sign-in library. Its HTTP routes are deliberately not mounted: the application calls it
 * only from its own server code, so there is no public endpoint that could change a user,
 * switch two-step verification off, or skip the lockout in the identity service.
 */
function createAuth() {
  const env = getAuthEnv();
  const db = getDb();
  const codes = twoFactor({ issuer: "HIMS" });
  return betterAuth({
    appName: "HIMS",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: prismaAdapter(db, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    session: {
      // The hard limit. The shorter idle limit is enforced by the identity service.
      expiresIn: SESSION_ABSOLUTE_MS / 1000,
      disableSessionRefresh: true,
      additionalFields: { absoluteExpiresAt: { type: "date", required: false, input: false } },
    },
    databaseHooks: {
      session: {
        create: {
          // Covers every way a session can start, including after a verification code.
          before: async (session) => {
            const user = await db.user.findUnique({ where: { id: session.userId }, select: { status: true } });
            if (user?.status !== "ACTIVE") return false;
            return { data: { ...session, absoluteExpiresAt: new Date(Date.now() + SESSION_ABSOLUTE_MS) } };
          },
        },
      },
    },
    advanced: {
      cookiePrefix: "hims",
      useSecureCookies: env.BETTER_AUTH_URL.startsWith("https://"),
      database: { generateId: false },
    },
    plugins: [
      username({ maxUsernameLength: 40, usernameValidator: (value) => /^[A-Za-z0-9._-]+$/.test(value) }),
      // The hooks are what ask for a code after the password.
      mfaEnforced(env.BETTER_AUTH_URL, process.env.NODE_ENV, process.env.HIMS_SECOND_FACTOR) ? codes : { ...codes, hooks: { after: [] } },
      nextCookies(), // Must stay last.
    ],
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  instance ??= createAuth();
  return instance;
}

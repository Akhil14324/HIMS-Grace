import "server-only";
import { z } from "zod";

const databaseEnv = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

const authEnv = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
});

export function getAuthEnv() {
  const result = authEnv.safeParse(process.env);
  if (!result.success) {
    throw new Error("BETTER_AUTH_SECRET or BETTER_AUTH_URL is missing or invalid. Run npm run auth:env.");
  }
  return result.data;
}

/** Validated lazily so building the app needs no database. */
export function getDatabaseEnv() {
  const result = databaseEnv.safeParse(process.env);
  if (!result.success) {
    throw new Error("DATABASE_URL is missing or is not a PostgreSQL URL.");
  }
  return result.data;
}

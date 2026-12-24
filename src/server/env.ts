import "server-only";
import { z } from "zod";

const databaseEnv = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

/** Validated lazily so the app runs without a database until one is needed. */
export function getDatabaseEnv() {
  const result = databaseEnv.safeParse(process.env);
  if (!result.success) {
    throw new Error("DATABASE_URL is missing or is not a PostgreSQL URL.");
  }
  return result.data;
}

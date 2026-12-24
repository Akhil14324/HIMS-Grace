import "dotenv/config";
import { execFileSync } from "node:child_process";

import { assertLocalDatabase } from "../../prisma/local-only";

/** Migrates and seeds hims_test. An empty database must reach the current schema this way. */
export default function setup() {
  const url = assertLocalDatabase(process.env.TEST_DATABASE_URL);
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL must be a _test database.");

  const env = { ...process.env, MIGRATION_DATABASE_URL: url };
  const run = (...args: string[]) => execFileSync(process.execPath, args, { env, stdio: "pipe" });
  // Replays every migration on the empty shadow database, and fails if the result differs
  // from schema.prisma. `prisma migrate dev` needs this to work.
  run("node_modules/prisma/build/index.js", "migrate", "diff", "--from-migrations", "prisma/migrations",
    "--to-schema", "prisma/schema.prisma", "--exit-code");
  run("node_modules/prisma/build/index.js", "migrate", "deploy");
  // Twice: the seed must be safe to repeat.
  run("node_modules/tsx/dist/cli.mjs", "prisma/seed.ts");
  run("node_modules/tsx/dist/cli.mjs", "prisma/seed.ts");
}

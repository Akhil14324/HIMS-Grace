import "dotenv/config";
import { execFileSync } from "node:child_process";

import { assertLocalDatabase } from "../../prisma/local-only";

/**
 * Prepares hims_test and hands throwaway accounts to the tests through this process's
 * environment. Nothing is written to a file. The accounts are made in a separate process
 * because Playwright cannot load the generated Prisma client.
 */
export default function setup() {
  const url = assertLocalDatabase(process.env.TEST_DATABASE_URL);
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL must be a _test database.");
  const env = { ...process.env, MIGRATION_DATABASE_URL: url };
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env, stdio: "pipe" });
  // Fictional reference data and roles, which the emergency access test needs.
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"], { env, stdio: "pipe" });
  const output = execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/e2e/create-accounts.ts"], {
    env, encoding: "utf8",
  });
  Object.assign(process.env, JSON.parse(output));
}

/**
 * Adds any missing demonstration services and department routing: npm run db:demo-routing. It uses
 * the application's own login (DATABASE_URL) and refuses a database that is not a demonstration.
 */
import "dotenv/config";

import { getDb } from "../src/server/db/client";
import { describeTarget } from "./lib/bootstrap";
import { assertDemoOnly } from "./lib/demo";
import { addRouting } from "./lib/demo-routing";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const { host, database } = describeTarget(url);
  console.log(`Database: ${database} on ${host}`);
  try {
    await assertDemoOnly();
    const added = await getDb().$transaction(addRouting, { timeout: 120_000 });
    console.log(`Added ${added.links} department links and ${added.rules} routing rules.`);
  } finally {
    await getDb().$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

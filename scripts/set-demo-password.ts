/**
 * Sets one password for all fictional demonstration staff: npm run db:demo-password, in an
 * interactive terminal, with DATABASE_URL set to the demonstration database. It refuses a database
 * holding any other hospital. The password is typed hidden; only its hash is stored.
 */
import "dotenv/config";

import { getDb } from "../src/server/db/client";
import { describeTarget } from "./lib/bootstrap";
import { assertDemoOnly } from "./lib/demo";
import { setDemoPassword } from "./lib/demo-password";
import { openTerminal } from "./lib/terminal";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const terminal = openTerminal();
  try {
    const { host, database } = describeTarget(url);
    console.log(`Database: ${database} on ${host}`);
    await assertDemoOnly();
    console.log("Every active DEMO1-, DEMO2- and DEMO3- account gets the password you type. No other account changes.");
    console.log("Anyone who learns it can sign in as any of them. Use one you use nowhere else.");
    const password = await terminal.askHidden("New demo password (at least 12 characters): ");
    if ((await terminal.askHidden("Type it again: ")) !== password) throw new Error("The passwords differ. Nothing was changed.");
    console.log(`Done: ${await setDemoPassword(getDb(), password)} accounts.`);
  } finally {
    terminal.close();
    await getDb().$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

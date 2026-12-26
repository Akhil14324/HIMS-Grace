/**
 * Loads a large FICTIONAL data set into a demonstration database: npm run db:demo, in an
 * interactive terminal. It uses the application's own login (DATABASE_URL), never the owner's.
 * It refuses a database holding anything else. See docs/BACKEND_SETUP.md, "Demo data".
 * Where there is no terminal, `--confirm "LOAD FICTIONAL DATA"` replaces the question. No password is
 * printed then, because the output goes to a log: an administrator resets the ones they need.
 */
import "dotenv/config";

import { getDb } from "../src/server/db/client";
import { describeTarget } from "./lib/bootstrap";
import { assertDemoOnly, loadDemo } from "./lib/demo";
import { openTerminal } from "./lib/terminal";

const PHRASE = "LOAD FICTIONAL DATA";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const option = process.argv.indexOf("--confirm");
  const terminal = option < 0 ? openTerminal() : null;
  try {
    const { host, database } = describeTarget(url);
    console.log(`Database: ${database} on ${host}`);
    await assertDemoOnly();
    console.log("This adds fictional hospitals, staff, patients and visits. Records cannot be deleted afterwards:");
    console.log("this database must stay a demonstration database. Never put real patients in it.");
    const answer = terminal ? await terminal.ask(`Type ${PHRASE} to continue: `) : process.argv[option + 1];
    if (answer !== PHRASE) throw new Error("Nothing was changed.");
    await loadDemo({ showPasswords: !!terminal });
  } finally {
    terminal?.close();
    await getDb().$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

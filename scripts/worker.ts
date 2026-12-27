/**
 * Background work that nobody presses a button for: charging bed days. Run it beside the
 * application, with the application's own login:
 *   tsx --conditions=react-server scripts/worker.ts          every few minutes, until stopped
 *   tsx --conditions=react-server scripts/worker.ts --once   once, for a scheduler
 * Several may run: a database lock lets one work at a time. A missed run is made up by the next.
 */
import "dotenv/config";

import { chargeAllBedDays } from "../src/modules/inpatient/service";
import { getDb } from "../src/server/db/client";

const EVERY_MS = 5 * 60_000;

/** Runs the work while holding the lock, or does nothing when another worker holds it. */
async function round() {
  return getDb().$transaction(async (tx) => {
    const [{ got }] = await tx.$queryRaw<{ got: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('worker:bed-days')) AS got`;
    return got ? chargeAllBedDays() : null;
  }, { timeout: 30 * 60_000 });
}

async function main() {
  const once = process.argv.includes("--once");
  let stopping = false;
  let wake = () => {};
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { stopping = true; wake(); });
  do {
    try {
      const done = await round();
      if (done?.posted || done?.failed.length) console.log(`${new Date().toISOString()} bed days: ${done.posted} charges for ${done.admissions} admissions${done.failed.length ? `, failed: ${done.failed.join(", ")}` : ""}`);
      if (once && done?.failed.length) process.exitCode = 1;
    } catch (error) {
      // The database may be away for a moment; the next round makes up for it.
      console.error(`${new Date().toISOString()} bed days: ${error instanceof Error ? error.name : "failed"}`);
      if (once) process.exitCode = 1;
    }
    if (!once && !stopping) await new Promise<void>((resolve) => { const timer = setTimeout(resolve, EVERY_MS); wake = () => { clearTimeout(timer); resolve(); }; });
  } while (!once && !stopping);
  await getDb().$disconnect();
}

void main();

/**
 * Creates the first Super Admin. Run in your own terminal: npm run auth:create-admin
 * The password is typed here, hidden, and only its hash is stored.
 */
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { PrismaClient } from "../src/generated/prisma/client";
import { PASSWORD_MAX, PASSWORD_MIN } from "../src/modules/identity/policy";
import { assertLocalDatabase } from "../prisma/local-only";
import { createAdapter } from "../src/server/db/adapter";
import { createUser } from "./lib/create-user";

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});

async function main() {
  if (!process.stdin.isTTY) throw new Error("Run this in an interactive terminal.");
  const db = new PrismaClient({
    adapter: createAdapter(assertLocalDatabase(process.env.DATABASE_URL)),
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  const ask = async (question: string) => (await terminal.question(question)).trim();
  const askHidden = async (question: string) => {
    process.stdout.write(question);
    hidden = true;
    const answer = await terminal.question("");
    hidden = false;
    process.stdout.write("\n");
    return answer;
  };

  try {
    const existing = await db.userRole.count({
      where: { revokedAt: null, role: { code: "SUPER_ADMIN" }, user: { status: "ACTIVE" } },
    });
    if (existing) throw new Error("A Super Admin already exists. This script only creates the first one.");

    const employeeId = await ask("Employee ID (letters, digits, . _ -): ");
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(employeeId)) throw new Error("Use 3 to 40 of those characters.");
    const name = await ask("Full name: ");
    if (!name) throw new Error("A name is required.");
    const email = await ask("Email (optional): ");

    const password = await askHidden(`Password (at least ${PASSWORD_MIN} characters): `);
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      throw new Error(`Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
    }
    if ((await askHidden("Repeat password: ")) !== password) throw new Error("The passwords do not match.");

    await createUser(db, {
      employeeId, name, email, password,
      mustChangePassword: false, // Chosen by the person themselves, just now.
      role: { code: "SUPER_ADMIN", name: "Super Admin" },
    });
    console.log(`Created. Sign in as ${employeeId}; you will be asked to set up two-step verification.`);
  } finally {
    terminal.close();
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

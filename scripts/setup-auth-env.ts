/** Adds the sign-in settings to .env if they are missing. Never prints or replaces a value. */
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const file = ".env";
if (!existsSync(file)) throw new Error(".env is missing. Run scripts/setup-local-db.sh (Mac, Linux) or .ps1 (Windows) first.");
const current = readFileSync(file, "utf8");

const wanted = {
  BETTER_AUTH_SECRET: () => randomBytes(32).toString("base64url"),
  BETTER_AUTH_URL: () => "http://localhost:3000",
};
const added = Object.entries(wanted).filter(([name]) => !new RegExp(`^${name}=.+`, "m").test(current));
if (added.length) {
  const gap = current.endsWith("\n") ? "" : "\n";
  appendFileSync(file, gap + added.map(([name, value]) => `${name}=${value()}\n`).join(""));
}
console.log(added.length ? `Added to .env: ${added.map(([n]) => n).join(", ")}` : ".env already has the sign-in settings.");

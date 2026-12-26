/**
 * Opens pages of the local development site as someone with a role, reports errors and saves
 * pictures. For developers: the server must be running (npm run dev), on the local database.
 *   npx tsx scripts/check-pages.ts CASHIER /billing /billing/counter
 * PORT is the server's port (3000). BROWSER_PATH points at a Chromium when Edge or Chrome is absent.
 * It keeps one account for each role, DEV-<ROLE>, with a new password each time.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";

import { assertLocalDatabase } from "../prisma/local-only";
import { PrismaClient } from "../src/generated/prisma/client";
import { ROLES } from "../src/modules/access/catalogue";
import { createAdapter } from "../src/server/db/adapter";
import { createUser } from "./lib/create-user";

const DEPARTMENT: Record<string, string> = {
  DOCTOR: "GENMED", NURSE: "GENMED", LAB_TECHNICIAN: "LAB", PATHOLOGIST: "LAB", RADIOLOGIST: "RAD", RADIOLOGY_TECHNICIAN: "RAD", PHARMACIST: "PHARM", DEPARTMENT_MANAGER: "LAB",
  SURGEON: "GENSURG", ANAESTHETIST: "ANAES",
};
/** Two more people for theatre work; both are doctors. */
const AS: Record<string, string> = { SURGEON: "DOCTOR", ANAESTHETIST: "DOCTOR" };

async function main() {
  const [who, ...paths] = process.argv.slice(2);
  const role = ROLES.find((r) => r.code === (AS[who] ?? who));
  if (!role || !paths.length) throw new Error("Usage: check-pages.ts <ROLE> /path [/path ...]");
  const db = new PrismaClient({ adapter: createAdapter(assertLocalDatabase(process.env.MIGRATION_DATABASE_URL)) });
  const password = randomBytes(18).toString("base64url");
  const employeeId = `DEV-${who.replaceAll("_", "-")}`;
  const existing = await db.user.findUnique({ where: { employeeId } });
  if (existing) {
    await db.account.updateMany({ where: { userId: existing.id, providerId: "credential" }, data: { password: await hashPassword(password) } });
  } else {
    const branch = await db.branch.findFirstOrThrow({ where: { hospital: { code: { not: { startsWith: "T-" } } } }, orderBy: { code: "asc" } });
    const department = DEPARTMENT[who] ? await db.department.findUniqueOrThrow({ where: { branchId_code: { branchId: branch.id, code: DEPARTMENT[who] } } }) : null;
    const place = role.scope === "INSTALLATION" ? {} : role.scope === "HOSPITAL" ? { hospitalId: branch.hospitalId } : { branchId: branch.id, departmentId: department?.id };
    await createUser(db, { employeeId, name: `Dev ${who.toLowerCase().replaceAll("_", " ")}`, password, mustChangePassword: false, role: { code: role.code, name: role.name, ...place } });
  }
  await db.$disconnect();

  const base = `http://localhost:${process.env.PORT ?? 3000}`;
  const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge" });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`error: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.getByLabel("Employee ID").fill(employeeId);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/dashboard/, { timeout: 120_000 });
  mkdirSync("test-results/pages", { recursive: true });
  let failed = false;
  for (const path of paths) {
    problems.length = 0;
    const response = await page.goto(base + path, { waitUntil: "load", timeout: 120_000 });
    await page.waitForTimeout(700);
    const file = `test-results/pages/${who}${path.replace(/[^a-z0-9]+/gi, "_")}.png`;
    await page.screenshot({ path: file, fullPage: true });
    const heading = await page.locator("h1").first().textContent({ timeout: 5_000 }).catch(() => "no heading");
    failed ||= response!.status() >= 400 || problems.length > 0;
    console.log(`${response!.status()} ${path} · ${heading} · ${file}${problems.length ? `\n  ${problems.join("\n  ")}` : ""}`);
  }
  await browser.close();
  if (failed) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

export const account = (key: string) => process.env[`E2E_${key}`]!;
export const password = () => process.env.E2E_PASSWORD!;

export async function submitSignIn(page: Page, employeeId: string, secret = password()) {
  await page.goto("/sign-in");
  await page.getByLabel("Employee ID").fill(employeeId);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signIn(page: Page, key: string) {
  await submitSignIn(page, account(key));
  // Password hashing is deliberately slow, and slower with tests running in parallel.
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

/** For accounts that must use two-step verification, on their first sign-in. */
export async function signInAndEnrol(page: Page, employeeId: string, secret = password()) {
  await submitSignIn(page, employeeId, secret);
  await expect(page).toHaveURL(/\/set-up-mfa$/, { timeout: 15_000 });
  await enrol(page, secret);
}

export async function enrol(page: Page, secret = password()) {
  await page.getByLabel("Your password").fill(secret);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Code from the app").fill(totp(await page.getByTestId("totp-secret").innerText()));
  await page.getByRole("button", { name: "Turn on two-step verification" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

/** The six-digit code an authenticator app would show (RFC 6238). */
export function totp(base32: string, at = Date.now()): string {
  const bits = [...base32.replace(/=+$/, "")]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

import "dotenv/config";
import { expect, test } from "@playwright/test";
import { Client } from "pg";

import { account, password, signIn, signInAndEnrol, submitSignIn, totp } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const alert = (page: import("@playwright/test").Page) => page.getByRole("main").getByRole("alert");

async function sql(query: string, values: unknown[]) {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(query, values)).rows;
  } finally {
    await client.end();
  }
}

test("signed out, no page shows anything", async ({ page, request }) => {
  for (const path of ["/", "/dashboard", "/patients", "/settings", "/change-password", "/set-up-mfa"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/sign-in$/);
  }
  // Also as a client-side navigation request, which skips re-running layouts.
  const response = await request.get("/dashboard", { headers: { RSC: "1" }, maxRedirects: 0 });
  expect(await response.text()).not.toContain("Registered patients");
  // The library's HTTP routes are not mounted.
  expect((await request.post("/api/auth/sign-up/email", { data: {} })).status()).toBe(404);
});

test("a wrong password and an unknown employee ID look the same", async ({ page }) => {
  await submitSignIn(page, account("STAFF"), "not-the-password-1");
  await expect(alert(page)).toHaveText("Employee ID or password is incorrect.");
  await submitSignIn(page, `E2E-NOBODY-${Date.now()}`, "not-the-password-1"); // New each run, so never locked.
  await expect(alert(page)).toHaveText("Employee ID or password is incorrect.");
});

test("five wrong passwords lock the account, even for the right one", async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await submitSignIn(page, account("LOCKME"), "not-the-password-1");
    await expect(alert(page)).toHaveText("Employee ID or password is incorrect.");
  }
  await submitSignIn(page, account("LOCKME"), password());
  await expect(alert(page)).toContainText("Too many attempts");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("an address that keeps failing is refused, and other addresses are not", async ({ page }) => {
  test.slow(); // Thirty-odd password checks.
  const byte = () => 1 + Math.floor(Math.random() * 250);
  const noisy = `10.${byte()}.${byte()}.${byte()}`; // New each run, so never already blocked.
  await page.setExtraHTTPHeaders({ "x-real-ip": noisy });
  for (let i = 0; i < 30; i++) {
    // A different ID each time, so that no account lock gets there first.
    await submitSignIn(page, `E2E-NOBODY-${Date.now()}-${i}`, "not-the-password-1");
    await expect(alert(page)).toHaveText("Employee ID or password is incorrect.");
  }
  await submitSignIn(page, account("STAFF"), password());
  await expect(alert(page)).toContainText("from this connection");
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.setExtraHTTPHeaders({ "x-real-ip": "198.51.100.7" });
  await submitSignIn(page, account("STAFF"), password());
  await expect(page).toHaveURL(/\/dashboard$/);

  const recorded = await sql(
    `SELECT outcome::text || ' ' || coalesce(metadata->>'reason', '-') AS kind, count(*)::int AS n FROM audit_log
     WHERE action = 'auth.sign_in' AND "ipAddress" = $1 GROUP BY 1 ORDER BY 1`,
    [noisy],
  );
  expect(recorded).toEqual([{ kind: "DENIED source", n: 1 }, { kind: "FAILED -", n: 30 }]);
});

test("the first administrator must change the password and set up two-step verification", async ({ page }) => {
  const changed = `${password()}-new`;
  await submitSignIn(page, account("NEWADMIN"));
  await expect(page).toHaveURL(/\/change-password$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/change-password$/);

  await page.getByLabel("Current password").fill(password());
  await page.getByLabel(/^New password/).fill(changed);
  await page.getByLabel("Repeat new password").fill(changed);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page).toHaveURL(/\/set-up-mfa$/);
  await page.goto("/patients");
  await expect(page).toHaveURL(/\/set-up-mfa$/);

  await page.getByLabel("Your password").fill(changed);
  await page.getByRole("button", { name: "Continue" }).click();
  const secret = await page.getByTestId("totp-secret").innerText();
  const backupCode = await page.getByRole("list", { name: "Backup codes" }).getByRole("listitem").first().innerText();
  await page.getByLabel("Code from the app").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on two-step verification" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const signOut = async () => {
    await page.getByRole("button", { name: "User profile" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  };

  // The password alone is no longer enough.
  await signOut();
  await submitSignIn(page, account("NEWADMIN"), changed);
  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);
  await submitSignIn(page, account("NEWADMIN"), changed);
  await page.getByLabel("Verification code").fill("000000");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(alert(page)).toContainText("not accepted");
  await page.getByLabel("Verification code").fill(totp(secret));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // A backup code works in place of the app.
  await signOut();
  await submitSignIn(page, account("NEWADMIN"), changed);
  await page.getByLabel("Verification code").fill(backupCode);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a passkey replaces the authenticator app, and a password alone is not enough", async ({ page, context }) => {
  // A software security key inside the browser, which "verifies its owner" without asking.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    },
  });
  const signOut = async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  };

  await submitSignIn(page, account("KEYADMIN"));
  await expect(page).toHaveURL(/\/set-up-mfa$/);
  await page.getByLabel("Password to add a passkey").fill(password());
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await submitSignIn(page, account("KEYADMIN"));
  await expect(page).toHaveURL(/\/verify-passkey$/);
  // Nothing opens, and the account cannot be changed, until the passkey is given.
  for (const path of ["/dashboard", "/patients", "/change-password", "/set-up-mfa"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/verify-passkey$/);
  }

  // A device that cannot verify its owner is refused.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await page.getByRole("button", { name: "Use your passkey" }).click();
  await expect(alert(page)).toBeVisible();
  await expect(page).toHaveURL(/\/verify-passkey$/);
  await signOut();

  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await submitSignIn(page, account("KEYADMIN"));
  await page.getByRole("button", { name: "Use your passkey" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("an authenticator account switches to a passkey and is not asked for a code again", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    },
  });
  await signInAndEnrol(page, account("SWITCHADMIN"));

  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Switch to a passkey" }).click();
  await page.getByLabel("Password to add a passkey").fill(password());
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await submitSignIn(page, account("SWITCHADMIN"));
  await expect(page).toHaveURL(/\/verify-passkey$/);
  await page.getByRole("button", { name: "Use your passkey" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const [left] = await sql(
    `SELECT u."twoFactorEnabled" AS on, (SELECT count(*)::int FROM two_factor t WHERE t."userId" = u.id) AS secrets
     FROM "user" u WHERE u."employeeId" = $1`,
    [account("SWITCHADMIN")],
  );
  expect(left).toEqual({ on: false, secrets: 0 });
});

test("signing out ends the session on the server", async ({ page, context }) => {
  await signIn(page, "LEAVER");
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === "hims.session_token")!;
  expect(session.httpOnly).toBe(true);
  expect(session.sameSite).toBe("Lax");

  await page.getByRole("button", { name: "User profile" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  // Putting the old cookie back does not bring the session back.
  await context.addCookies(cookies);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("an idle session and a deactivated account are refused", async ({ page }) => {
  await signIn(page, "IDLE");
  await sql(
    `UPDATE session SET "updatedAt" = now() - interval '16 minutes' WHERE "userId" = (SELECT id FROM "user" WHERE "employeeId" = $1)`,
    [account("IDLE")],
  );
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, "IDLE");
  await sql(`UPDATE "user" SET status = 'DEACTIVATED' WHERE "employeeId" = $1`, [account("IDLE")]);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);
  await submitSignIn(page, account("IDLE"));
  await expect(alert(page)).toHaveText("Employee ID or password is incorrect.");
});

test("sign-ins are audited without storing what was typed", async () => {
  const rows = await sql(
    `SELECT action, outcome FROM audit_log WHERE "occurredAt" > now() - interval '5 minutes' AND action LIKE 'auth.%' GROUP BY 1, 2`,
    [],
  );
  const seen = rows.map((r) => `${r.action} ${r.outcome}`);
  expect(seen).toEqual(expect.arrayContaining(["auth.sign_in SUCCESS", "auth.sign_in FAILED", "auth.sign_in DENIED"]));
  // Match the test employee IDs by name: record IDs are random and can contain "e2e-".
  const [leak] = await sql(
    `SELECT count(*)::int AS n FROM audit_log WHERE coalesce("entityId", '') || coalesce(metadata::text, '') ~* 'e2e-(staff|leaver|lockme|idle|newadmin|doctor|hadmin|nobody)'`,
    [],
  );
  expect(leak.n).toBe(0);
});

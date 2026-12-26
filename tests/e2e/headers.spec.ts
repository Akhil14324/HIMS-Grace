import { expect, test } from "@playwright/test";

test("pages send the security headers, with a new script nonce each time", async ({ request }) => {
  const first = (await request.get("/sign-in")).headers();
  const second = (await request.get("/sign-in")).headers();
  expect(first["strict-transport-security"]).toBe("max-age=31536000");
  expect(first["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(first["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  expect(first["content-security-policy"]).not.toBe(second["content-security-policy"]);
});

test("the health check answers without signing in, and says only up or down", async ({ browser, baseURL }) => {
  const signedOut = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const response = await signedOut.request.get(`${baseURL}/api/health`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "up" });
  await signedOut.close();
});

test("screens run without breaking the content policy", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });
  // A page that does not exist is included: it too must have its scripts allowed.
  for (const path of ["/dashboard", "/patients", "/appointments", "/queue", "/sign-in", "/no-such-page"]) {
    await page.goto(path, { waitUntil: "networkidle" });
  }
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "User profile" }).click(); // Proves the page's scripts ran.
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  expect(blocked).toEqual([]);
});

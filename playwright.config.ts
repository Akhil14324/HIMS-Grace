import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

const port = 3100; // Not 3000, so a running dev server is left alone.
// A passkey needs a host name; WebAuthn refuses an IP address.
const baseURL = `http://localhost:${port}`;
// Uses the Edge already installed on Windows, so no browser download is needed.
// Set E2E_BROWSER_CHANNEL=chrome (or another channel) to override.
const browser = { ...devices["Desktop Chrome"], channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
  // The server listens on IPv4 only; trying ::1 first made pages time out.
  launchOptions: { args: ["--host-resolver-rules=MAP localhost 127.0.0.1"] },
};

/** Needs the local PostgreSQL: the application under test runs against hims_test. */
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  forbidOnly: !!process.env.CI,
  // Several tests sign in more than once; 30 s was too little on a busy machine.
  timeout: 90_000,
  reporter: "list",
  // Server actions can take several seconds while parallel tests are hashing passwords.
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    // No traces: they would record the passwords typed during tests.
    trace: "off",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: browser },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: { ...browser, storageState: "test-results/.auth/staff.json" },
    },
  ],
  webServer: {
    command: `npm run build && npm run start -- -H 127.0.0.1 -p ${port}`,
    url: `${baseURL}/sign-in`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      DATABASE_URL: process.env.TEST_APP_DATABASE_URL ?? "",
      BETTER_AUTH_URL: baseURL,
    },
  },
});

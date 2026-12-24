import { defineConfig, devices } from "@playwright/test";

const port = 3100; // Not 3000, so a running dev server is left alone.

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  // Uses the Edge already installed on Windows, so no browser download is needed.
  // Set E2E_BROWSER_CHANNEL=chrome (or another channel) to override.
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge" },
    },
  ],
  webServer: {
    command: `npm run build && npm run start -- -H 127.0.0.1 -p ${port}`,
    url: `http://127.0.0.1:${port}/dashboard`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

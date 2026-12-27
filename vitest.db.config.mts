import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Needs the local PostgreSQL; see docs/PHASE_2B_SETUP.md. Kept out of `npm run check`. */
export default defineConfig({
  resolve: { alias: { "@": path("./src"), "server-only": path("./tests/stubs/server-only.ts") } },
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globalSetup: ["tests/db/global-setup.ts"],
    fileParallelism: false,
    // Whole journeys, on machines that may be busy.
    testTimeout: 20_000,
  },
});

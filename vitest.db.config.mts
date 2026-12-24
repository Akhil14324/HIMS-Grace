import { defineConfig } from "vitest/config";

/** Needs the local PostgreSQL; see docs/PHASE_2B_SETUP.md. Kept out of `npm run check`. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globalSetup: ["tests/db/global-setup.ts"],
    fileParallelism: false,
  },
});

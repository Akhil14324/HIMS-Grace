import "dotenv/config";
import { defineConfig } from "prisma/config";

// Migrations run as the schema owner; the application connects with DATABASE_URL, which may not
// change the schema. Both are optional so `generate` and `validate` work without a database.
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  ...(url
    ? { datasource: { url, shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } }
    : {}),
});

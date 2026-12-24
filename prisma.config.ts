import "dotenv/config";
import { defineConfig } from "prisma/config";

// DATABASE_URL is optional so `prisma generate` and `prisma validate` work
// before a database exists. Migration commands require it.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  ...(process.env.DATABASE_URL
    ? { datasource: { url: process.env.DATABASE_URL } }
    : {}),
});

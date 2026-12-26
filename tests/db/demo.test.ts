/** The demo loader must never touch a database that holds anything but the demonstration. */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { getDb } from "@/server/db/client";

import { loadDemo } from "../../scripts/lib/demo";

process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL;

it("refuses a database with a hospital of its own, changing nothing", async () => {
  const db = getDb();
  await db.hospital.create({ data: { code: `T-${randomUUID().slice(0, 8)}`, name: "Test hospital (fictional)" } });
  const before = await db.user.count();
  await expect(loadDemo({ say: () => {} })).rejects.toThrow(/not a demonstration/);
  expect(await db.user.count()).toBe(before);
});

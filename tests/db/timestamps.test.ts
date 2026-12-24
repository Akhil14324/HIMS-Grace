import "dotenv/config";
import { describe, expect, it } from "vitest";

import { PrismaClient } from "../../src/generated/prisma/client";
import { createAdapter } from "../../src/server/db/adapter";

describe("times written by the application", () => {
  it("are the true moment, whatever time zone the server is set to", async () => {
    const db = new PrismaClient({ adapter: createAdapter(process.env.TEST_APP_DATABASE_URL!) });
    try {
      const written = new Date();
      const { id } = await db.outboxEvent.create({ data: { name: "test.clock", payload: {}, occurredAt: written } });
      // The database turns the stored value into seconds itself, without the adapter's help.
      const [row] = await db.$queryRaw<{ seconds: number }[]>`
        SELECT extract(epoch FROM "occurredAt")::float8 AS seconds FROM outbox_event WHERE id = ${id}::uuid`;
      expect(row.seconds).toBeCloseTo(written.getTime() / 1000, 1);
      await db.outboxEvent.update({ where: { id }, data: { processedAt: new Date() } });
    } finally {
      await db.$disconnect();
    }
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({
  getDb: () => ({ $queryRaw: () => Promise.reject(new Error("password authentication failed for user secret")) }),
}));

describe("health check", () => {
  it("says only that it is down when the database cannot be reached", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"status":"down"}');
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
    log.mockRestore();
  });
});

import { getDb } from "@/server/db/client";

/**
 * For the host's health check: up when the application can reach its database. Open to anyone,
 * so it says nothing else: no version, names or error text.
 */
export async function GET() {
  let up = true;
  try {
    await getDb().$queryRaw`SELECT 1`;
  } catch (error) {
    up = false;
    console.error("Health check failed:", error instanceof Error ? error.name : "unknown error");
  }
  return Response.json({ status: up ? "up" : "down" }, { status: up ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}

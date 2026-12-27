import { requireActor } from "@/modules/access/current";
import { AccessDenied } from "@/modules/access/service";
import { exportAudit } from "@/modules/audit/review";

export async function GET(request: Request) {
  const actor = await requireActor();
  const query = new URL(request.url).searchParams;
  const filter = Object.fromEntries(["from", "to", "person", "action", "outcome"].map((n) => [n, query.get(n) ?? ""]));
  try {
    return new Response(await exportAudit(actor, filter), { headers: {
      "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"audit-log.csv\"", "Cache-Control": "no-store",
    } });
  } catch (error) {
    if (error instanceof AccessDenied) return new Response("Not allowed", { status: 403 });
    throw error;
  }
}

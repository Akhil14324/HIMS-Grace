/** An example file with the headings and one row. It holds no data of the hospital. */
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { importKind, importTemplate } from "@/modules/pricing/import";

export async function GET(request: Request) {
  if (!permits(await requireActor(), "price", "update")) return new Response("Not allowed", { status: 403 });
  const kind = importKind(new URL(request.url).searchParams.get("kind") ?? "");
  if (!kind) return new Response("No such file", { status: 404 });
  return new Response(importTemplate(kind), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind}.csv"` } });
}

/** One picture. Logos and signatures are on papers anyone at work may print; a scan needs the order or its signed report. */
import { requireActor } from "@/modules/access/current";
import { AccessDenied } from "@/modules/access/service";
import { Invalid } from "@/modules/access/errors";
import { mayOpenScan } from "@/modules/radiology/service";
import { getDb } from "@/server/db/client";

export async function GET(_: Request, { params }: RouteContext<"/api/images/[id]">) {
  const actor = await requireActor();
  const { id } = await params;
  const missing = () => new Response("No such picture", { status: 404 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return missing();
  const image = await getDb().storedImage.findUnique({ where: { id }, select: { serviceRequestId: true, withdrawnAt: true } });
  if (!image) return missing();
  if (image.serviceRequestId) {
    try {
      if (image.withdrawnAt || !(await mayOpenScan(actor, image.serviceRequestId))) return missing();
    } catch (error) {
      if (error instanceof AccessDenied || error instanceof Invalid) return missing();
      throw error;
    }
  } else if (!actor.grants.length) return missing();
  const { bytes, contentType } = await getDb().storedImage.findUniqueOrThrow({ where: { id }, select: { bytes: true, contentType: true } });
  return new Response(bytes, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'", "Content-Disposition": "inline" } });
}

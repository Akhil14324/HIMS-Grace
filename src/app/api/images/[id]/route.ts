/** One picture. Logos and signatures are on papers anyone at work may print; a scan needs the order or its signed report, and a patient's own paper needs the clinical history. */
import { AccessDenied, loadActor, type Actor } from "@/modules/access/service";
import { Invalid } from "@/modules/access/errors";
import { pictureViewers } from "@/modules/identity/service";
import { mayOpenDocument } from "@/modules/patients/documents";
import { mayOpenScan } from "@/modules/radiology/service";
import { getDb } from "@/server/db/client";

async function mayOpen(actor: Actor, id: string, image: { kind: string; serviceRequestId: string | null; withdrawnAt: Date | null }): Promise<boolean> {
  if (image.kind === "DOCUMENT") return !image.withdrawnAt && !!(await mayOpenDocument(actor, id));
  if (!image.serviceRequestId) return actor.grants.length > 0;
  try {
    return !image.withdrawnAt && !!(await mayOpenScan(actor, image.serviceRequestId));
  } catch (error) {
    if (error instanceof AccessDenied || error instanceof Invalid) return false;
    throw error;
  }
}

export async function GET(_: Request, { params }: RouteContext<"/api/images/[id]">) {
  const viewers = await pictureViewers();
  const { id } = await params;
  const missing = () => new Response("No such picture", { status: 404 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return missing();
  const image = await getDb().storedImage.findUnique({ where: { id }, select: { kind: true, serviceRequestId: true, withdrawnAt: true } });
  if (!image) return missing();
  let allowed = false;
  for (const viewer of viewers) allowed ||= await mayOpen(await loadActor(viewer.id, viewer.sessionId), id, image);
  if (!allowed) return missing();
  const { bytes, contentType } = await getDb().storedImage.findUniqueOrThrow({ where: { id }, select: { bytes: true, contentType: true } });
  return new Response(bytes, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'", // A PDF from outside may hold scripts, so it is never opened inside this site.
    "Content-Disposition": contentType === "application/pdf" ? 'attachment; filename="patient-paper.pdf"' : "inline" } });
}

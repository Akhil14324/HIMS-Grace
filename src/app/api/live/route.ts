/** The newest change among some topics, so that an open screen knows when to refresh. No details. */
import { loadActor } from "@/modules/access/service";
import { peekCurrentUser, secondFactorRequired } from "@/modules/identity/service";
import { requiredStep } from "@/modules/identity/policy";
import { TOPICS } from "@/modules/events/service";
import { myBranches } from "@/modules/organization/service";
import { getDb } from "@/server/db/client";

export async function GET(request: Request) {
  const user = await peekCurrentUser();
  if (!user || requiredStep(user, secondFactorRequired())) return Response.json({ error: "Signed out" }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const topics = (query.get("topics") ?? "").split(",").filter((t) => (TOPICS as readonly string[]).includes(t));
  const branch = (await myBranches(await loadActor(user.id, user.sessionId))).find((b) => b.id === query.get("branch"));
  if (!topics.length || !branch) return Response.json({ last: null });
  const row = await getDb().outboxEvent.findFirst({
    where: { branchId: branch.id, name: { in: topics } }, orderBy: { occurredAt: "desc" }, select: { id: true },
  });
  return Response.json({ last: row?.id ?? null }, { headers: { "Cache-Control": "no-store" } });
}

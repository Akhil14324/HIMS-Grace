/** What waits for the person at a branch, for the bell. Asking does not keep an idle session alive. */
import { loadActor } from "@/modules/access/service";
import { requiredStep } from "@/modules/identity/policy";
import { peekCurrentUser, secondFactorRequired } from "@/modules/identity/service";
import { noticesFor } from "@/modules/notifications/service";
import { myBranches } from "@/modules/organization/service";

export async function GET(request: Request) {
  const user = await peekCurrentUser();
  if (!user || requiredStep(user, secondFactorRequired())) return Response.json({ error: "Signed out" }, { status: 401 });
  const actor = await loadActor(user.id, user.sessionId);
  const branch = (await myBranches(actor)).find((b) => b.id === new URL(request.url).searchParams.get("branch"));
  const notices = branch ? await noticesFor(actor, { id: branch.id, hospitalId: branch.hospital.id }) : [];
  return Response.json({ notices }, { headers: { "Cache-Control": "no-store" } });
}

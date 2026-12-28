import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";

import { requireUser } from "@/modules/identity/service";
import { BRANCH_COOKIE } from "@/modules/organization/policy";

import { loadActor } from "./service";

/** The signed-in user with their permissions, for pages and server actions. */
export const requireActor = cache(async () => {
  const user = await requireUser();
  const actor = await loadActor(user.id, user.sessionId);
  // Someone who works in several branches works in the one the header shows, where they hold it. This only
  // changes which of their own grants is looked at first; it gives nothing.
  const shown = (await cookies()).get(BRANCH_COOKIE)?.value;
  const rank = (branchId: string | null) => (branchId === null ? 0 : branchId === shown ? 1 : 2);
  return { ...actor, grants: actor.grants.toSorted((a, b) => rank(a.branchId) - rank(b.branchId)) };
});

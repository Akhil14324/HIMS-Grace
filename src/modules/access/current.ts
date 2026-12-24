import "server-only";
import { cache } from "react";

import { requireUser } from "@/modules/identity/service";

import { loadActor } from "./service";

/** The signed-in user with their permissions, for pages and server actions. */
export const requireActor = cache(async () => {
  const user = await requireUser();
  return loadActor(user.id, user.sessionId);
});

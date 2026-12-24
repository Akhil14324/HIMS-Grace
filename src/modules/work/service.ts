import "server-only";

import { authorize, type Actor } from "@/modules/access/service";

import { workItemsScoped } from "./repository";

export async function listWorkItems(actor: Actor) {
  return workItemsScoped(await authorize(actor, "work-item", "read"));
}

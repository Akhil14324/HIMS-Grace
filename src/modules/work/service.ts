import "server-only";

import { authorize, type Actor } from "@/modules/access/service";

import { countUnfinished, workItemsScoped } from "./repository";

/** Returns no task data. */
export const hasUnfinishedTask = async (patientId: string) => (await countUnfinished(patientId)) > 0;

export async function listWorkItems(actor: Actor) {
  return workItemsScoped(await authorize(actor, "work-item", "read"));
}

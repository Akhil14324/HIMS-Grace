/** Tells open screens that something changed. IDs only, never patient details. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/** Screens listen to topics. A module adds its own here. */
export const TOPICS = ["queue", "order", "result", "billing", "approval", "pharmacy", "stock", "bed", "ward", "theatre", "blood"] as const;
export type Topic = (typeof TOPICS)[number];

/** Call inside the transaction that makes the change, so nothing is announced that was not saved. */
export async function announce(tx: Prisma.TransactionClient, topic: Topic, branchId: string, entityId: string): Promise<void> {
  await tx.outboxEvent.create({ data: { name: topic, branchId, payload: { id: entityId } } });
}

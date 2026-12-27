/** Which ward requests wait for whom. Pure. */
import type { RequestStatus } from "@/generated/prisma/client";

export const medicineRequestStates: Record<"toIssue" | "toReceive", RequestStatus[]> = { toIssue: ["REQUESTED", "PART_ISSUED"], toReceive: ["ISSUED"] };

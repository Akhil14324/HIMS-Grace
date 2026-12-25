/** Queue states and the steps between them. Pure. */
import type { Priority, QueueStatus } from "@/generated/prisma/client";

export const QUEUE_LABEL: Record<QueueStatus, string> = {
  WAITING: "Waiting", CALLED: "Called", IN_SERVICE: "In consultation", ON_HOLD: "On hold", DONE: "Completed",
  CANCELLED: "Cancelled", SKIPPED: "Skipped", LEFT: "Left",
};
export const PRIORITY_LABEL: Record<Priority, string> = { ROUTINE: "Routine", URGENT: "Urgent", EMERGENCY: "Emergency" };

/** Still in the queue. */
export const ACTIVE: QueueStatus[] = ["WAITING", "CALLED", "IN_SERVICE", "ON_HOLD"];

export type QueueAction = "call" | "recall" | "hold" | "resume" | "cancel";

/** Starting and completing a consultation are not here: they belong to the encounter. */
const STEPS: Record<QueueAction, { from: QueueStatus[]; to: QueueStatus; label: string }> = {
  call: { from: ["WAITING"], to: "CALLED", label: "Call" },
  recall: { from: ["CALLED"], to: "CALLED", label: "Recall" },
  hold: { from: ["WAITING", "CALLED"], to: "ON_HOLD", label: "Hold" },
  resume: { from: ["ON_HOLD", "CALLED"], to: "WAITING", label: "Back to waiting" },
  cancel: { from: ["WAITING", "CALLED", "ON_HOLD"], to: "CANCELLED", label: "Cancel" },
};

export const actionsFor = (status: QueueStatus) =>
  (Object.keys(STEPS) as QueueAction[]).filter((a) => STEPS[a].from.includes(status));

export const step = (action: string) => STEPS[action as QueueAction] as (typeof STEPS)[QueueAction] | undefined;

export const token = (entry: { tokenPrefix: string; tokenNumber: number }) =>
  `${entry.tokenPrefix}-${String(entry.tokenNumber).padStart(3, "0")}`;

export const waitedMinutes = (from: Date, until: Date) => Math.max(0, Math.floor((until.getTime() - from.getTime()) / 60_000));

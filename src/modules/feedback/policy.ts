/** Names of the feedback module. Pure. */
import type { ConcernKind, ConcernStatus } from "@/generated/prisma/client";

export const KIND_LABEL: Record<ConcernKind, string> = { COMPLAINT: "Complaint", SUGGESTION: "Suggestion", PRAISE: "Praise" };
export const STATUS_LABEL: Record<ConcernStatus, string> = { OPEN: "New", IN_PROGRESS: "Being looked at", RESOLVED: "Answered", CLOSED: "Closed" };
export const EVENT_LABEL: Record<string, string> = { received: "Received", assigned: "Given to", note: "Note", resolved: "Answered", reopened: "Opened again", closed: "Closed" };
export const OPEN_STATES: ConcernStatus[] = ["OPEN", "IN_PROGRESS"];

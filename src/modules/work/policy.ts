/** Routing choices and task status rules. Pure, so they can be tested directly. */
import type { Priority, ServiceRequestStatus, VisitType, WorkItemStatus } from "@/generated/prisma/client";

export const TASK_LABEL: Record<WorkItemStatus, string> = {
  BLOCKED: "Waiting on another task", PENDING: "Waiting", ACCEPTED: "Accepted", IN_PROGRESS: "In progress",
  ON_HOLD: "On hold", COMPLETED: "Completed", REJECTED: "Refused", CANCELLED: "Cancelled",
};
export const REQUEST_LABEL: Record<ServiceRequestStatus, string> = {
  ROUTED: "Under way", UNROUTED: "Not routed", COMPLETED: "Completed", CANCELLED: "Cancelled",
};
export const PRIORITIES: Priority[] = ["ROUTINE", "URGENT", "EMERGENCY"];
export const UNFINISHED: WorkItemStatus[] = ["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD"];

/** How the order form groups services. Anything not listed is under Other. */
export const ORDER_GROUPS = {
  LAB: { label: "Laboratory", categories: ["LAB_TEST"] },
  SCAN: { label: "Scans", categories: ["IMAGING", "ULTRASOUND_PREGNANCY"] },
  WARD: { label: "Ward services", categories: ["WARD_SERVICE"] },
  PROCEDURE: { label: "Procedures", categories: ["PROCEDURE"] },
  OTHER: { label: "Other", categories: [] as string[] },
};
export type OrderGroup = keyof typeof ORDER_GROUPS;
/** Arranged elsewhere: at the desk, on the ward, by the theatre, or as a prescription. */
export const NOT_ORDERED = ["ADMIN", "BED_DAY", "THEATRE", "SURGERY", "ASSESSMENT", "MEDICINE", "BLOOD"];
export const groupOf = (category: string): OrderGroup =>
  (Object.keys(ORDER_GROUPS) as OrderGroup[]).find((g) => ORDER_GROUPS[g].categories.includes(category)) ?? "OTHER";

/** Who or what a task is waiting for, in words. */
export function pendingOnLabel(
  task: { pendingOn: string; destinationDepartment: { name: string }; assignedUser: { name: string } | null },
): string {
  if (task.pendingOn === "DEPENDENCY") return "an earlier task";
  if (task.pendingOn === "USER") return task.assignedUser?.name ?? task.destinationDepartment.name;
  return task.pendingOn === "NONE" ? "no one" : task.destinationDepartment.name;
}

export const QUEUE_STATES = {
  open: { label: "Open", statuses: UNFINISHED },
  completed: { label: "Completed", statuses: ["COMPLETED"] as WorkItemStatus[] },
  stopped: { label: "Refused or cancelled", statuses: ["REJECTED", "CANCELLED"] as WorkItemStatus[] },
};
export type QueueState = keyof typeof QUEUE_STATES;

export type Step = "accept" | "reject" | "start" | "hold" | "resume" | "complete" | "cancel";

/** What each step does, and from which states. BLOCKED becomes PENDING only by itself. */
export const STEPS: Record<Step, { from: WorkItemStatus[]; to: WorkItemStatus }> = {
  accept: { from: ["PENDING"], to: "ACCEPTED" },
  reject: { from: ["PENDING"], to: "REJECTED" },
  start: { from: ["ACCEPTED"], to: "IN_PROGRESS" },
  hold: { from: ["IN_PROGRESS"], to: "ON_HOLD" },
  resume: { from: ["ON_HOLD"], to: "IN_PROGRESS" },
  complete: { from: ["IN_PROGRESS"], to: "COMPLETED" },
  cancel: { from: UNFINISHED, to: "CANCELLED" },
};
export const BEFORE_WORK: WorkItemStatus[] = ["BLOCKED", "PENDING", "ACCEPTED"];

/** How the person stands to one task. */
export interface Standing {
  /** Holds the update permission in the department that performs it. */
  performs: boolean;
  /** Holds the approve permission there (Department Manager). */
  manages: boolean;
  /** Raised it, or works in the department that did, and holds the update permission. */
  requests: boolean;
}

export function mayTake(step: Step, status: WorkItemStatus, who: Standing): boolean {
  if (!STEPS[step].from.includes(status)) return false;
  if (step !== "cancel") return who.performs;
  return who.manages || (who.requests && BEFORE_WORK.includes(status));
}

/** Laboratory tests with a setup and radiology services end with a signed report, not with a tick. A report needs a visit. */
export function ownScreen(task: { visitId: string | null; service: { labTestSetup: { id: string } | null; module: { code: string } } }): "laboratory" | "radiology" | null {
  if (!task.visitId) return null;
  return task.service.labTestSetup ? "laboratory" : task.service.module.code === "radiology" ? "radiology" : null;
}

export function requestStatus(tasks: { status: WorkItemStatus; isMandatory: boolean }[]): ServiceRequestStatus {
  // With every task refused or cancelled, nobody is left to do it.
  if (tasks.every((t) => t.status === "CANCELLED" || t.status === "REJECTED")) return "CANCELLED";
  const needed = tasks.filter((t) => t.isMandatory);
  return (needed.length ? needed : tasks).every((t) => t.status === "COMPLETED") ? "COMPLETED" : "ROUTED";
}

interface Matchable { visitType: VisitType | null; priority: Priority | null }

/** The rows that apply, most specific first; `then` settles equals. */
export function mostSpecific<T extends Matchable>(
  rows: T[], wanted: { visitType: VisitType | null; priority: Priority }, then: (a: T, b: T) => number,
): T[] {
  const weight = (row: T) => (row.visitType ? 2 : 0) + (row.priority ? 1 : 0);
  return rows
    .filter((r) => (!r.visitType || r.visitType === wanted.visitType) && (!r.priority || r.priority === wanted.priority))
    .sort((a, b) => weight(b) - weight(a) || then(a, b));
}

/** Whether steps wait on each other in a circle, or on a step that does not exist. */
export function brokenDependencies(steps: { stepKey: string; dependsOnStepKeys: string[] }[]): boolean {
  const waiting = new Map(steps.map((s) => [s.stepKey, s.dependsOnStepKeys]));
  const done = new Set<string>();
  const visit = (key: string, path: Set<string>): boolean => {
    if (path.has(key) || !waiting.has(key)) return true;
    if (done.has(key)) return false;
    path.add(key);
    const broken = waiting.get(key)!.some((next) => visit(next, path));
    path.delete(key);
    done.add(key);
    return broken;
  };
  return steps.some((s) => visit(s.stepKey, new Set()));
}

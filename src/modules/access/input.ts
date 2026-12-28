/** Reading what a form sends, and the audit entry of a change. Shared by the modules under Operations. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import type { Action, Resource } from "./catalogue";
import { Invalid } from "./errors";
import { grantsFor } from "./policy";
import type { Actor } from "./service";

export type Tx = Prisma.TransactionClient;
export const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
export const optional = (value: string | undefined, max = 300) => value?.trim().slice(0, max) || null;
export const STALE = "Someone else changed this. Reload the page and try again.";

export function oneOf<T extends string>(labels: Record<T, string>, value: string, problem: string): T {
  if (!Object.hasOwn(labels, value)) throw new Invalid(problem);
  return value as T;
}
/** A value of a list that an administrator keeps under Settings. */
export function listed(list: string[], value: string, problem: string) {
  if (!list.includes(value)) throw new Invalid(problem);
  return value;
}
export function whole(value: string | number, label: string, min: number, max: number) {
  const n = typeof value === "string" && !value.trim() ? NaN : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Invalid(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}
/** A calendar day, kept as midnight UTC like every date column. */
export function day(value: string, label: string): Date {
  if (!isDate(value)) throw new Invalid(`${label}: choose a date.`);
  return new Date(`${value}T00:00:00Z`);
}
export const optionalDay = (value: string | undefined, label: string) => (value?.trim() ? day(value.trim(), label) : null);
export const dayOf = (at: Date | null | undefined) => at?.toISOString().slice(0, 10) ?? "";
/** "2026-12-27T14:05" at the branch. */
export function moment(value: string, timeZone: string, label: string): Date {
  const [date, clock] = value.split("T");
  const minute = parseClock((clock ?? "").slice(0, 5));
  if (!isDate(date) || minute === null) throw new Invalid(`${label}: enter a date and time.`);
  return zonedTime(date, minute, timeZone);
}
export const todayAt = (timeZone: string) => localParts(new Date(), timeZone).date;

export function audit(tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, about: { branchId?: string | null; patientId?: string | null } = {}, metadata?: Prisma.InputJsonValue) {
  return recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType, entityId, branchId: about.branchId, patientId: about.patientId, metadata }, tx);
}

/** Saves once for a form's key, so that a double press returns the first result. */
export async function saveOnce<T>(requestKey: string, find: (tx: Tx) => Promise<T | null>, save: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isId(requestKey)) throw new Invalid("Reload the page and try again.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `once:${requestKey}`);
    return await find(tx) ?? save(tx);
  });
}

export async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter(isId))];
  return new Map(wanted.length ? (await getDb().user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]) : []);
}

/** Whether a permission is held anywhere in a branch, whatever the scope of the role there. */
export const holdsAt = (actor: Actor, resource: Resource, action: Action, branch: { id: string; hospitalId: string }) =>
  grantsFor(actor.grants, resource, action).some((g) => g.scope === "INSTALLATION" || g.branchId === branch.id || (!g.branchId && g.hospitalId === branch.hospitalId));

/** Departments a permission is limited to in a branch, or null when it covers the whole branch. */
export function departmentsHeld(actor: Actor, resource: Resource, action: Action, branch: { id: string; hospitalId: string }): string[] | null {
  const grants = grantsFor(actor.grants, resource, action).filter((g) => g.scope === "INSTALLATION" || g.branchId === branch.id || (!g.branchId && g.hospitalId === branch.hospitalId));
  return grants.some((g) => !g.departmentId) ? null : grants.map((g) => g.departmentId!);
}

/**
 * Which stores a person works in. A Store Keeper has the branch, a Hospital Admin the hospital, a
 * pharmacist the pharmacy stores of their department, and a nurse reads their department's store.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { Action } from "@/modules/access/catalogue";
import { Invalid } from "@/modules/access/errors";
import { everywhere, grantsFor, type Grant } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { D, type Amount, type Numeric } from "@/modules/billing/money";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

export type Tx = Prisma.TransactionClient;
export const isId = (value: string | undefined | null): value is string => !!value && /^[0-9a-f-]{36}$/i.test(value);

/** "ask": may request items for the store and send them back, which a nurse may do for their department. */
export type StoreAction = Extract<Action, "read" | "create" | "update" | "approve"> | "ask";

const reach = (grant: Grant): Prisma.StoreWhereInput => {
  switch (grant.scope) {
    case "INSTALLATION": return {};
    case "HOSPITAL": return { branch: { hospitalId: grant.hospitalId! } };
    case "BRANCH": return { branchId: grant.branchId! };
    case "DEPARTMENT": return { branchId: grant.branchId!, kind: "PHARMACY", OR: [{ departmentId: null }, { departmentId: grant.departmentId! }] };
    default: return grant.departmentId ? { branchId: grant.branchId!, departmentId: grant.departmentId } : { id: { in: [] } };
  }
};

export function storeWhere(actor: Actor, action: StoreAction): Prisma.StoreWhereInput {
  const grants = action === "ask"
    ? [...grantsFor(actor.grants, "stock", "create"), ...grantsFor(actor.grants, "stock", "read").filter((g) => g.scope === "ASSIGNED")]
    : grantsFor(actor.grants, "stock", action);
  if (everywhere(grants)) return {};
  // Said outright: Prisma drops an empty OR inside an AND, which would open every store.
  return grants.length ? { OR: grants.map(reach) } : { id: { in: [] } };
}

const STORE = {
  id: true, code: true, name: true, kind: true, branchId: true, departmentId: true,
  branch: { select: { name: true, hospitalId: true, timezone: true } },
} satisfies Prisma.StoreSelect;
export type StoreRow = Prisma.StoreGetPayload<{ select: typeof STORE }>;

export async function storesFor(actor: Actor, action: StoreAction, branchId?: string): Promise<StoreRow[]> {
  await authorize(actor, "stock", action === "ask" ? "read" : action);
  return getDb().store.findMany({ where: { AND: [storeWhere(actor, action), { isActive: true, branchId }] }, select: STORE, orderBy: [{ kind: "asc" }, { name: "asc" }] });
}

export async function requireStore(actor: Actor, storeId: string, action: StoreAction): Promise<StoreRow> {
  const store = isId(storeId) ? await getDb().store.findFirst({ where: { AND: [storeWhere(actor, action), { id: storeId }] }, select: STORE }) : null;
  if (!store) {
    await auditDenied(actor, "stock", action === "ask" ? "read" : action);
    throw new AccessDenied();
  }
  if (!(await getDb().store.findFirst({ where: { id: storeId, isActive: true }, select: { id: true } }))) throw new Invalid("That store is switched off.");
  return store;
}

/** Any store of the branch by its place, for the other end of a transfer. */
export const storeAt = (branchId: string, id: string) =>
  isId(id) ? getDb().store.findFirst({ where: { id, branchId, isActive: true }, select: STORE }) : Promise.resolve(null);

/** Stores that others may ask, or send items back to: their names only. */
export async function givingStores(actor: Actor, branchId: string) {
  if (!(await storesFor(actor, "read", branchId)).length) return [];
  return getDb().store.findMany({ where: { branchId, isActive: true, kind: { in: ["CENTRAL", "PHARMACY"] } }, select: { id: true, name: true, kind: true }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
}

/** Every store of a branch by name, for sending stock to. */
export async function branchStores(actor: Actor, branchId: string) {
  if (!(await storesFor(actor, "update", branchId)).length) return [];
  return getDb().store.findMany({ where: { branchId, isActive: true }, select: { id: true, name: true, kind: true }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
}

/** The shared lists of items and vendors are kept by the Store Keeper and by administrators. */
export const mayKeepLists = (actor: Actor) =>
  permits(actor, "catalogue", "update") || grantsFor(actor.grants, "stock", "update").some((g) => g.scope === "BRANCH");

export async function requireLists(actor: Actor) {
  if (mayKeepLists(actor)) return;
  await requirePermission(actor, "catalogue", "update", {}); // Records the refusal.
  throw new AccessDenied();
}

/** What goods cost is shown to those who buy or approve, not on wards. */
export const seesCost = (actor: Actor) => permits(actor, "stock", "create") || permits(actor, "stock", "approve");

export function quantityOf(value: Numeric, label = "Quantity", allowZero = false): Amount {
  let q: Amount;
  try { q = D(typeof value === "string" ? value.trim() || 0 : value); } catch { throw new Invalid(`${label} must be a number.`); }
  if (!q.isFinite() || q.lt(0) || (!allowZero && q.eq(0)) || q.gt(10_000_000) || q.decimalPlaces() > 3) throw new Invalid(`${label} must be a number more than nothing.`);
  return q;
}

export const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, about: { branchId?: string; patientId?: string | null; metadata?: Prisma.InputJsonValue } = {}) =>
  recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action, outcome: "SUCCESS", entityType, entityId, ...about }, tx);

/** A second press waits for the first and is told what it made. */
export async function once<T>(tx: Tx, requestKey: string, find: () => Promise<T | null>): Promise<T | null> {
  if (!isId(requestKey)) throw new Invalid("Reload the page and try again.");
  await lock(tx, `request:${requestKey}`);
  return find();
}

/** Long receipts and sales write many rows. */
export const saving = <T>(work: (tx: Tx) => Promise<T>) => getDb().$transaction(work, { timeout: 30_000, maxWait: 10_000 });
export const PAGE = 30;
export const pageOf = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 && n < 10_000 ? n : 1; };

/** Orders, invoices and prices are for those who buy or approve. */
export const requireBuying = (actor: Actor) => authorize(actor, "stock", permits(actor, "stock", "approve") ? "approve" : "create");

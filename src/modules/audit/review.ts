/** Reading the audit log, limited to what the reader's role reaches. Nothing here changes it. */
import "server-only";

import type { AuditOutcome, Prisma } from "@/generated/prisma/client";
import { toCsv } from "@/lib/csv";
import { authorize, type Actor } from "@/modules/access/service";
import { isDate, addDays, zonedTime } from "@/modules/appointments/policy";
import { getDb } from "@/server/db/client";

import { recordAudit } from "./service";

/** Which entries the reader may see. Null means all. */
async function reachable(actor: Actor): Promise<Prisma.AuditLogWhereInput | null> {
  const { grants } = await authorize(actor, "audit-log", "read");
  if (grants.some((g) => g.scope === "INSTALLATION")) return null;
  const db = getDb();
  const any: Prisma.AuditLogWhereInput[] = [];
  for (const grant of grants) {
    if (grant.scope === "HOSPITAL") {
      const branches = await db.branch.findMany({ where: { hospitalId: grant.hospitalId! }, select: { id: true } });
      const branchIds = branches.map((b) => b.id);
      const staff = await db.userRole.findMany({
        where: { OR: [{ hospitalId: grant.hospitalId }, { branchId: { in: branchIds } }] },
        select: { userId: true }, distinct: ["userId"],
      });
      // Entries at its branches, plus branchless ones (such as sign-ins) by its staff.
      any.push({ branchId: { in: branchIds } }, { branchId: null, actorId: { in: staff.map((s) => s.userId) } });
    } else if (grant.scope === "BRANCH") {
      any.push({ branchId: grant.branchId! });
    } else if (grant.scope === "DEPARTMENT") {
      const items = await db.workItem.findMany({ where: { destinationDepartmentId: grant.departmentId! }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 5000 });
      any.push({ entityType: "work_item", entityId: { in: items.map((i) => i.id) } });
    }
  }
  // Prisma drops an empty OR inside an AND, which would then show every entry.
  return any.length ? { OR: any } : { id: { in: [] } };
}

export async function listAudit(actor: Actor, limit = 100) {
  const where = await reachable(actor);
  return getDb().auditLog.findMany({ where: where ?? {}, orderBy: { occurredAt: "desc" }, take: Math.min(limit, 500) });
}

export interface AuditFilter {
  /** Calendar days in the hospital's time zone, both included. */
  from?: string;
  to?: string;
  /** Employee ID of the person who did it. */
  person?: string;
  /** The start of an action's name, such as "price" or "auth.sign_in". */
  action?: string;
  outcome?: string;
  /** The last entry of the page before. */
  after?: string;
}

export const AUDIT_PAGE = 50;
export const EXPORT_LIMIT = 10_000;
export const AUDIT_OUTCOMES: AuditOutcome[] = ["SUCCESS", "DENIED", "FAILED"];

/** The smallest ID an entry made at that moment can have. IDs begin with the time, so they need no other index. */
export const firstIdAt = (at: Date) => {
  const hex = Math.max(0, at.getTime()).toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
};

async function find(actor: Actor, filter: AuditFilter, take: number, timezone: string) {
  const reach = await reachable(actor);
  const uuid = (value?: string) => !!value && /^[0-9a-f-]{36}$/i.test(value);
  const person = filter.person?.trim();
  const who = person ? await getDb().user.findFirst({ where: { employeeId: { equals: person, mode: "insensitive" } }, select: { id: true } }) : null;
  const action = filter.action?.trim().slice(0, 60);
  const rows = person && !who ? [] : await getDb().auditLog.findMany({
    where: { AND: [
      reach ?? {},
      who ? { actorId: who.id } : {},
      action ? { action: { startsWith: action } } : {},
      AUDIT_OUTCOMES.some((o) => o === filter.outcome) ? { outcome: filter.outcome as AuditOutcome } : {},
      filter.from && isDate(filter.from) ? { id: { gte: firstIdAt(zonedTime(filter.from, 0, timezone)) } } : {},
      filter.to && isDate(filter.to) ? { id: { lt: firstIdAt(zonedTime(addDays(filter.to, 1), 0, timezone)) } } : {},
      uuid(filter.after) ? { id: { lt: filter.after } } : {},
    ] },
    orderBy: { id: "desc" }, take,
  });
  const people = new Map((await getDb().user.findMany({
    where: { id: { in: [...new Set(rows.flatMap((r) => [r.actorId ?? [], r.openedById ?? []].flat()))] } }, select: { id: true, name: true, employeeId: true },
  })).map((u) => [u.id, u]));
  return rows.map((r) => ({ ...r, actor: r.actorId ? people.get(r.actorId) ?? null : null, openedBy: r.openedById ? people.get(r.openedById) ?? null : null }));
}

/** One page, newest first. There is no total: counting years of entries would be slow. */
export async function browseAudit(actor: Actor, filter: AuditFilter, timezone = "Asia/Kolkata") {
  const rows = await find(actor, filter, AUDIT_PAGE + 1, timezone);
  return { rows: rows.slice(0, AUDIT_PAGE), next: rows.length > AUDIT_PAGE ? rows[AUDIT_PAGE - 1].id : null };
}

/** The same entries as a file. Taking a copy of the log is itself recorded. */
export async function exportAudit(actor: Actor, filter: AuditFilter, timezone = "Asia/Kolkata"): Promise<string> {
  const rows = await find(actor, filter, EXPORT_LIMIT, timezone);
  await recordAudit({
    action: "audit.exported", outcome: "SUCCESS", entityType: "audit_log", actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, metadata: { rows: rows.length },
  });
  return toCsv([
    ["When (UTC)", "Employee ID", "Name", "Login opened by", "Action", "Outcome", "Record kind", "Record", "Patient record", "Branch", "Address", "Details"],
    ...rows.map((r) => [r.occurredAt.toISOString(), r.actor?.employeeId, r.actor?.name, r.openedBy?.employeeId, r.action, r.outcome, r.entityType, r.entityId, r.patientId, r.branchId, r.ipAddress, r.metadata ? JSON.stringify(r.metadata) : ""]),
  ]);
}

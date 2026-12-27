/**
 * What each role may do. The catalogue gives the starting permissions; a Super Admin may change
 * them here, at once for everyone who holds the role. `npm run db:seed` and the bootstrap leave a
 * changed role alone: they look for the last of the two audit entries written below.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { ACTION_LETTERS, RESOURCES, ROLES, scopeFor, type RoleDefinition } from "./catalogue";
import { changedRoleIds, ROLE_CHANGED, ROLE_RESET } from "./role-changes";
import { Invalid } from "./errors";
import { requirePermission, type Actor } from "./service";

const LETTERS = Object.keys(ACTION_LETTERS);
/** The Super Admin's own role cannot be changed, so it can neither lock itself out nor reach patients. */
export const editableRoles = ROLES.filter((r) => r.code !== "SUPER_ADMIN" && r.isActive !== false);

export async function roleMatrix(actor: Actor) {
  await requirePermission(actor, "user", "update", {});
  const [rows, changed] = await Promise.all([
    getDb().role.findMany({
      where: { code: { in: ROLES.map((r) => r.code) }, isActive: true },
      select: { id: true, code: true, name: true, version: true, rolePermissions: { select: { permission: { select: { resource: true, action: true } } } }, _count: { select: { userRoles: { where: { revokedAt: null } } } } },
    }),
    changedRoleIds(getDb()),
  ]);
  return ROLES.flatMap((definition) => {
    const row = rows.find((r) => r.code === definition.code);
    if (!row) return [];
    const held = new Set(row.rolePermissions.map((p) => `${p.permission.resource}:${p.permission.action}`));
    return [{
      id: row.id, code: row.code, name: row.name, version: row.version, people: row._count.userRoles, changed: changed.has(row.id), editable: definition.code !== "SUPER_ADMIN",
      cells: Object.fromEntries(RESOURCES.map((r) => [r, LETTERS.filter((l) => held.has(`${r}:${ACTION_LETTERS[l]}`)).join("")])) as Record<string, string>,
    }];
  });
}

/** Cells as "resource:letter". The place each reaches follows the role and cannot be widened here. */
export const setRolePermissions = (actor: Actor, code: string, cells: string[], version: number) =>
  save(actor, code, version, ROLE_CHANGED, () => {
    const wanted = new Set<string>();
    for (const cell of cells) {
      const [resource, letter] = cell.split(":");
      if (!RESOURCES.some((r) => r === resource) || !ACTION_LETTERS[letter]) throw new Invalid("That permission does not exist.");
      wanted.add(`${resource}:${ACTION_LETTERS[letter]}`);
    }
    return wanted;
  });

/** Back to the permissions the system starts with. Later versions of the system update them again. */
export const resetRolePermissions = (actor: Actor, code: string, version: number) =>
  save(actor, code, version, ROLE_RESET, (role) =>
    new Set(RESOURCES.flatMap((r) => [...(role.permissions[r] ?? "")].map((l) => `${r}:${ACTION_LETTERS[l]}`))));

async function save(actor: Actor, code: string, version: number, action: string, wantedFor: (role: RoleDefinition) => Set<string>) {
  await requirePermission(actor, "user", "update", {});
  const role = editableRoles.find((r) => r.code === code);
  if (!role) throw new Invalid("That role cannot be changed.");
  const wanted = wantedFor(role);
  await getDb().$transaction(async (tx: Prisma.TransactionClient) => {
    await lock(tx, `role:${code}`);
    const { count } = await tx.role.updateMany({ where: { code, version }, data: { version: { increment: 1 } } });
    if (!count) throw new Invalid("Someone else changed this role. Reload and try again.");
    const row = await tx.role.findUniqueOrThrow({ where: { code }, include: { rolePermissions: { include: { permission: true } } } });
    const permissions = await tx.permission.findMany();
    const name = (p: { resource: string; action: string }) => `${p.resource}:${p.action}`;
    const held = new Set(row.rolePermissions.map((p) => name(p.permission)));
    const removed = row.rolePermissions.filter((p) => !wanted.has(name(p.permission)));
    const added = permissions.filter((p) => wanted.has(name(p)) && !held.has(name(p)));
    if (!removed.length && !added.length && action === ROLE_CHANGED) throw new Invalid("Nothing was changed.");
    if (removed.length) await tx.rolePermission.deleteMany({ where: { id: { in: removed.map((p) => p.id) } } });
    if (added.length) await tx.rolePermission.createMany({ data: added.map((p) => ({ roleId: row.id, permissionId: p.id, scope: scopeFor(role, p.resource as (typeof RESOURCES)[number]) })) });
    await recordAudit({
      action, outcome: "SUCCESS", entityType: "role", entityId: row.id, actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId,
      metadata: { role: code, added: added.map(name), removed: removed.map((p) => name(p.permission)) },
    }, tx);
  });
}

/**
 * Copies the role catalogue into the database. Safe to run again. Needs the owner login. The
 * permissions of a role an administrator has changed on the Roles screen are left as they are.
 */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { changedRoleIds } from "../../src/modules/access/role-changes";
import { ACTION_LETTERS, RESOURCES, ROLES, scopeFor, type RoleDefinition } from "../../src/modules/access/catalogue";

const details = (role: RoleDefinition) => ({ name: role.name, isSystem: true, isActive: role.isActive ?? true });

/**
 * One transaction, so the database holds either the old permissions or the new ones, never a
 * mixture. It reads once and writes in batches: a statement per row does not finish in time when
 * the database is far away.
 */
export async function syncRoles(db: PrismaClient): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.permission.createMany({
      data: RESOURCES.flatMap((resource) => Object.values(ACTION_LETTERS).map((action) => ({ resource, action }))),
      skipDuplicates: true,
    });
    const permissionIds = new Map((await tx.permission.findMany()).map((p) => [`${p.resource}:${p.action}`, p.id]));

    await tx.role.createMany({ data: ROLES.map((role) => ({ code: role.code, ...details(role) })), skipDuplicates: true });
    const rows = await tx.role.findMany({ where: { code: { in: ROLES.map((role) => role.code) } } });
    const changed = await changedRoleIds(tx);
    const wanted = new Map<string, { roleId: string; permissionId: string; scope: ReturnType<typeof scopeFor> }>();
    for (const role of ROLES) {
      const row = rows.find((r) => r.code === role.code)!;
      const data = details(role);
      if (row.name !== data.name || row.isSystem !== data.isSystem || row.isActive !== data.isActive) {
        await tx.role.update({ where: { id: row.id }, data });
      }
      if (changed.has(row.id)) continue;
      for (const resource of RESOURCES) {
        for (const letter of role.permissions[resource] ?? "") {
          const permissionId = permissionIds.get(`${resource}:${ACTION_LETTERS[letter]}`)!;
          wanted.set(`${row.id}:${permissionId}`, { roleId: row.id, permissionId, scope: scopeFor(role, resource) });
        }
      }
    }

    // Only the catalogue's roles are touched.
    const held = await tx.rolePermission.findMany({ where: { roleId: { in: rows.map((r) => r.id).filter((id) => !changed.has(id)) } } });
    const stale: string[] = [];
    const rescope = new Map<ReturnType<typeof scopeFor>, string[]>();
    for (const grant of held) {
      const key = `${grant.roleId}:${grant.permissionId}`;
      const target = wanted.get(key);
      if (!target) stale.push(grant.id);
      else if (target.scope !== grant.scope) rescope.set(target.scope, [...(rescope.get(target.scope) ?? []), grant.id]);
      wanted.delete(key);
    }
    if (stale.length) await tx.rolePermission.deleteMany({ where: { id: { in: stale } } });
    for (const [scope, ids] of rescope) await tx.rolePermission.updateMany({ where: { id: { in: ids } }, data: { scope } });
    if (wanted.size) await tx.rolePermission.createMany({ data: [...wanted.values()] });
  }, { maxWait: 15_000, timeout: 60_000 });
}

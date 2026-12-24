/** Copies the role catalogue into the database. Safe to run again. Needs the owner login. */
import type { PrismaClient } from "../../src/generated/prisma/client";
import { ACTION_LETTERS, RESOURCES, ROLES, scopeFor } from "../../src/modules/access/catalogue";

export async function syncRoles(db: PrismaClient): Promise<void> {
  const permissionIds = new Map<string, string>();
  for (const resource of RESOURCES) {
    for (const action of Object.values(ACTION_LETTERS)) {
      const key = { resource, action };
      const row = await db.permission.upsert({ where: { resource_action: key }, update: {}, create: key });
      permissionIds.set(`${resource}:${action}`, row.id);
    }
  }
  for (const role of ROLES) {
    const data = { name: role.name, isSystem: true, isActive: role.isActive ?? true };
    const { id: roleId } = await db.role.upsert({ where: { code: role.code }, update: data, create: { code: role.code, ...data } });
    const wanted = RESOURCES.flatMap((resource) =>
      [...(role.permissions[resource] ?? "")].map((letter) => ({
        permissionId: permissionIds.get(`${resource}:${ACTION_LETTERS[letter]}`)!,
        scope: scopeFor(role, resource),
      })),
    );
    await db.$transaction([
      db.rolePermission.deleteMany({ where: { roleId, permissionId: { notIn: wanted.map((w) => w.permissionId) } } }),
      ...wanted.map((w) => db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: w.permissionId } },
        update: { scope: w.scope },
        create: { roleId, ...w },
      })),
    ]);
  }
}

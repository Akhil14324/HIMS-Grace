import type { BranchId, UserId } from "./identifiers";

/** Contract for role-based access control (implemented differently in src/modules/access). */
export type PermissionAction = "read" | "create" | "update" | "delete" | "approve";
export type Permission = `${string}:${PermissionAction}`;

export interface Actor {
  userId: UserId;
  branchId: BranchId;
  permissions: ReadonlySet<Permission>;
}

export interface AccessPolicy {
  can(actor: Actor, permission: Permission): boolean;
}

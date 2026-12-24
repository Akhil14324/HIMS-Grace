/** Who may manage whom, and which roles they may give. Pure. */
import { ADMIN_ROLES, ROLES } from "@/modules/access/catalogue";
import type { Reach } from "@/modules/access/reach";

export interface HeldRole {
  roleCode: string;
  /** Null for roles that apply to the whole installation. */
  hospitalId: string | null;
}

/**
 * Nobody manages their own account. A hospital administrator manages only people whose every role
 * is inside their hospital, and no administrators: otherwise resetting a password would be a way
 * to become someone with more access, or to approve their own requests.
 */
export function canManage(actorId: string, reach: Reach, user: { id: string; roles: HeldRole[] }): boolean {
  if (user.id === actorId) return false;
  if (reach.all) return true;
  return reach.hospitalIds.length > 0 && user.roles.every(
    (r) => !ADMIN_ROLES.includes(r.roleCode) && !!r.hospitalId && reach.hospitalIds.includes(r.hospitalId),
  );
}

export function canGrant(reach: Reach, roleCode: string, hospitalId: string | null): boolean {
  const role = ROLES.find((r) => r.code === roleCode);
  if (!role || role.isActive === false) return false;
  if (role.scope !== "INSTALLATION" && !hospitalId) return false;
  if (reach.all) return true;
  return !ADMIN_ROLES.includes(roleCode) && reach.hospitalIds.includes(hospitalId!);
}

/** Which branches a user's header selector offers. Pure. */
import type { Prisma } from "@/generated/prisma/client";
import { isUsable, type Grant } from "@/modules/access/policy";

/** A display preference only. It grants no access and must never be used to authorise. */
export const BRANCH_COOKIE = "hims_branch";

/** Open branches where the user's roles apply. No usable grant means no branch. */
export function ownBranches(grants: Grant[]): Prisma.BranchWhereInput {
  const open: Prisma.BranchWhereInput = { isActive: true, hospital: { isActive: true } };
  const usable = grants.filter(isUsable);
  if (usable.some((g) => g.scope === "INSTALLATION")) return open;
  const hospitalIds = usable.flatMap((g) => (g.scope === "HOSPITAL" ? [g.hospitalId!] : []));
  const branchIds = usable.flatMap((g) => (g.scope !== "HOSPITAL" && g.branchId ? [g.branchId] : []));
  return { ...open, OR: [{ hospitalId: { in: [...new Set(hospitalIds)] } }, { id: { in: [...new Set(branchIds)] } }] };
}

/** The saved choice if the user still has it, otherwise their first branch. */
export function pickBranch<T extends { id: string }>(branches: T[], saved: string | undefined): T | undefined {
  return branches.find((b) => b.id === saved) ?? branches[0];
}

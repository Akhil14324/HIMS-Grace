/** Where an administrator's grants apply. Pure. */
import type { Prisma } from "@/generated/prisma/client";

import type { Grant } from "./policy";

export interface Reach {
  all: boolean;
  hospitalIds: string[];
}

export const reachOf = (grants: Grant[]): Reach => ({
  all: grants.some((g) => g.scope === "INSTALLATION"),
  hospitalIds: grants.filter((g) => g.scope === "HOSPITAL" && g.hospitalId).map((g) => g.hospitalId!),
});

export const branchesIn = (reach: Reach): Prisma.BranchWhereInput =>
  reach.all ? {} : { hospitalId: { in: reach.hospitalIds } };

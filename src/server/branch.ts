import "server-only";
import { cookies } from "next/headers";

import { BRANCH_COOKIE, resolveBranchId } from "@/modules/organization/demo-data";

export async function getSelectedBranchId() {
  return resolveBranchId((await cookies()).get(BRANCH_COOKIE)?.value);
}

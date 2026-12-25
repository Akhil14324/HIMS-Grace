import "server-only";
import { cookies } from "next/headers";

import { BRANCH_COOKIE, pickBranch } from "./policy";

/** The branch a screen shows: the one in the address, else the header's choice. Display only. */
export async function shownBranch<T extends { id: string }>(branches: T[], asked?: string): Promise<T | undefined> {
  return branches.find((b) => b.id === asked) ?? pickBranch(branches, (await cookies()).get(BRANCH_COOKIE)?.value);
}

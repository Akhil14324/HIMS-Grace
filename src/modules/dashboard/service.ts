import "server-only";

import type { DemoBranchId } from "@/modules/organization/demo-data";
import { demoActivity, demoDashboards } from "./demo-data";

/** Returns demo data. Replace with repository queries once a database exists. */
export async function getDashboard(branchId: DemoBranchId) {
  const data = demoDashboards[branchId];
  return {
    ...data,
    pendingWork: data.departments.reduce((sum, d) => sum + d.pending, 0),
    recentActivity: demoActivity,
  };
}

/** FICTIONAL demonstration data. */
export const demoHospitals = [
  {
    name: "Sunrise Demo Hospital",
    branches: [
      { id: "sunrise-main", name: "Main Campus" },
      { id: "sunrise-north", name: "North Clinic" },
    ],
  },
  {
    name: "Lakeview Demo Hospital",
    branches: [{ id: "lakeview-city", name: "City Centre" }],
  },
] as const;

export type DemoBranchId = (typeof demoHospitals)[number]["branches"][number]["id"];

/** A display preference only. It grants no access and must never be used to authorise. */
export const BRANCH_COOKIE = "hims_branch";

export function resolveBranchId(value: string | undefined): DemoBranchId {
  const ids: DemoBranchId[] = demoHospitals.flatMap((h) => h.branches.map((b) => b.id));
  return ids.find((id) => id === value) ?? "sunrise-main";
}

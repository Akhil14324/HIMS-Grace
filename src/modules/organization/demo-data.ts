/** FICTIONAL demonstration data, loaded by the local seed only. */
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

import type { DemoBranchId } from "@/modules/organization/demo-data";
import type { DashboardData } from "./types";

/** FICTIONAL demonstration figures, one set per demo branch. */
export const demoDashboards: Record<DemoBranchId, DashboardData> = {
  "sunrise-main": {
    metrics: { registeredPatients: 12480, todaysAppointments: 186, opdPatients: 142, admittedPatients: 213, availableBeds: 47, totalBeds: 260, emergencyCases: 11 },
    departments: [
      { name: "General Medicine", pending: 14, completed: 52 },
      { name: "Laboratory", pending: 23, completed: 88 },
      { name: "Radiology", pending: 9, completed: 31 },
      { name: "Pharmacy", pending: 17, completed: 104 },
      { name: "Cardiology", pending: 6, completed: 19 },
    ],
  },
  "sunrise-north": {
    metrics: { registeredPatients: 3215, todaysAppointments: 64, opdPatients: 51, admittedPatients: 28, availableBeds: 12, totalBeds: 40, emergencyCases: 3 },
    departments: [
      { name: "General Medicine", pending: 5, completed: 26 },
      { name: "Laboratory", pending: 7, completed: 30 },
      { name: "Pharmacy", pending: 4, completed: 41 },
    ],
  },
  "lakeview-city": {
    metrics: { registeredPatients: 6890, todaysAppointments: 97, opdPatients: 73, admittedPatients: 89, availableBeds: 31, totalBeds: 120, emergencyCases: 6 },
    departments: [
      { name: "General Medicine", pending: 8, completed: 33 },
      { name: "Orthopaedics", pending: 11, completed: 15 },
      { name: "Laboratory", pending: 12, completed: 47 },
      { name: "Pharmacy", pending: 9, completed: 58 },
    ],
  },
};

export const demoActivity = [
  { uhid: "DEMO-000104", patient: "Joseph Placeholder", event: "Triaged in Emergency", status: "In progress", time: "09:52" },
  { uhid: "DEMO-000102", patient: "Ravi Example", event: "Admitted to Cardiology", status: "Completed", time: "09:31" },
  { uhid: "DEMO-000105", patient: "Farah Fictional", event: "Lab sample collected", status: "Pending", time: "09:14" },
  { uhid: "DEMO-000101", patient: "Asha Sample", event: "OPD consultation", status: "Completed", time: "08:47" },
  { uhid: "DEMO-000106", patient: "Kiran Mockford", event: "X-ray ordered", status: "Pending", time: "08:20" },
];

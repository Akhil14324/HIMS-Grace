/**
 * Registry of the 45 functional modules. The list is PROPOSED and awaits
 * confirmation by the product team. Keep docs/MODULE_REGISTRY.md in step.
 */
export type ModuleStatus = "planned" | "scaffolded" | "in-progress" | "complete";

export interface ModuleDefinition {
  id: number;
  name: string;
  /** Sidebar slug from src/config/navigation.ts. */
  section: string;
  phase: number;
  status: ModuleStatus;
}

type Row = [name: string, section: string, phase: number, status?: ModuleStatus];

const rows: Row[] = [
  ["Dashboard", "dashboard", 1, "scaffolded"],
  ["Task & Work Queues", "my-work", 3],
  ["Patient Registration", "patients", 2],
  ["Medical Records (MRD)", "patients", 4],
  ["Appointment Scheduling", "appointments", 3],
  ["Queue & Token Management", "appointments", 3],
  ["OPD Consultation", "opd", 4],
  ["Admission, Discharge & Transfer", "ipd", 5],
  ["Bed Management", "ipd", 5],
  ["Nursing Station", "ipd", 5],
  ["Emergency & Triage", "emergency", 5],
  ["Ambulance Services", "emergency", 8],
  ["Electronic Medical Record", "clinical", 4],
  ["Clinical Orders (CPOE)", "clinical", 4],
  ["e-Prescription", "clinical", 4],
  ["Clinical Decision Support", "clinical", 9],
  ["OT Scheduling", "operation-theatre", 8],
  ["Anaesthesia Records", "operation-theatre", 8],
  ["ICU Monitoring", "icu", 8],
  ["Laboratory Information", "laboratory", 6],
  ["Blood Bank", "laboratory", 8],
  ["Radiology Information", "radiology", 6],
  ["PACS Integration", "radiology", 9],
  ["Pharmacy Dispensing", "pharmacy", 6],
  ["Pharmacy Stock", "pharmacy", 6],
  ["Billing & Invoicing", "billing", 7],
  ["Payments & Cashiering", "billing", 7],
  ["Tariffs & Packages", "billing", 7],
  ["Insurance & TPA Claims", "insurance", 7],
  ["Procurement", "operations", 9],
  ["Inventory & Stores", "operations", 9],
  ["Assets & Biomedical Equipment", "operations", 9],
  ["Housekeeping", "operations", 9],
  ["Laundry & Linen", "operations", 9],
  ["Dietary & Kitchen", "operations", 9],
  ["Sterile Supply (CSSD)", "operations", 9],
  ["Mortuary", "operations", 9],
  ["HR & Staff Rostering", "operations", 9],
  ["Department Master", "departments", 2],
  ["Smart Department Routing Engine", "departments", 3],
  ["Interdepartment Communication", "departments", 3],
  ["Reports & Analytics", "reports", 10],
  ["Users & Access Control", "administration", 2],
  ["Audit Logs", "administration", 2],
  ["Hospital & Branch Configuration", "settings", 2],
];

export const moduleRegistry: ModuleDefinition[] = rows.map(
  ([name, section, phase, status = "planned"], index) => ({
    id: index + 1,
    name,
    section,
    phase,
    status,
  }),
);

/**
 * The 45 functional modules of the original handoff (HIMS_ChatGPT_Handoff.md, section 6),
 * plus shared platform capabilities that are not counted among them.
 * Keep docs/MODULE_REGISTRY.md in step.
 */
export type ModuleStatus = "planned" | "scaffolded" | "in-progress" | "complete";

export interface ModuleDefinition {
  /** Stable key, safe to store. Never rename or reuse. */
  code: string;
  name: string;
  /** Sidebar slug from src/config/navigation.ts. */
  section: string;
  /** Roadmap phase, see docs/DEVELOPMENT_ROADMAP.md. */
  phase: number;
  status: ModuleStatus;
  /** Smaller parts that belong to this module. */
  features: string[];
}

type Row = [code: string, name: string, section: string, phase: number, features?: string[]];

/** In handoff order: the position is the handoff's module number. */
const moduleRows: Row[] = [
  ["patient-registration", "Patient Registration", "patients", 2],
  ["appointments", "Appointment Management", "appointments", 2],
  ["opd", "OPD Management", "opd", 4],
  ["ipd", "IPD Management", "ipd", 5, ["Admission", "Bed management"]],
  ["emergency", "Emergency / Casualty", "emergency", 5],
  ["discharge-transfer", "Patient Discharge & Transfer", "ipd", 5],
  ["emr", "EMR / EHR", "clinical", 4, ["Clinical orders", "e-Prescription"]],
  ["doctor-management", "Doctor Management", "departments", 3],
  ["nursing", "Nursing Management", "ipd", 5],
  ["icu", "ICU / Critical Care", "icu", 8],
  ["operation-theatre", "Operation Theatre", "operation-theatre", 8, ["Scheduling", "Anaesthesia"]],
  ["laboratory", "Laboratory Information System", "laboratory", 6],
  ["radiology", "Radiology Information System / PACS", "radiology", 6, ["PACS"]],
  ["blood-bank", "Blood Bank", "laboratory", 8],
  ["dialysis", "Dialysis", "clinical", 8],
  ["rehabilitation", "Rehabilitation / Physiotherapy", "clinical", 8],
  ["billing", "Hospital Billing", "billing", 7, ["Payments", "Tariffs and packages"]],
  ["insurance", "Insurance / TPA", "insurance", 7],
  ["accounts-finance", "Accounts & Finance", "billing", 7],
  ["revenue-cycle", "Revenue Cycle", "billing", 7],
  ["pharmacy", "Pharmacy", "pharmacy", 6, ["Dispensing", "Pharmacy stock"]],
  ["inventory", "Inventory & Stores", "operations", 9],
  ["procurement", "Purchase & Procurement", "operations", 9],
  ["housekeeping-laundry", "Housekeeping, Laundry & Linen", "operations", 9],
  ["diet-kitchen", "Diet & Kitchen", "operations", 9],
  ["ambulance-transport", "Ambulance & Transport", "emergency", 8],
  ["human-resources", "Human Resources", "operations", 9],
  ["medical-records", "Medical Records Department (MRD)", "patients", 4],
  ["quality-infection-control", "Quality & Infection Control", "operations", 9],
  ["facility-administration", "Hospital Administration & Facility", "administration", 9],
  ["patient-portal", "Patient Portal", "patients", 11],
  ["telemedicine", "Telemedicine", "appointments", 11],
  ["patient-relationship", "CRM / Patient Relationship", "patients", 11],
  ["feedback-complaints", "Feedback & Complaints", "patients", 11],
  ["queue-token", "Queue & Token", "appointments", 2],
  ["equipment-integration", "Medical Equipment Integration", "operations", 11],
  ["biomedical-engineering", "Biomedical Engineering", "operations", 9],
  ["cssd", "Sterile Supply (CSSD)", "operations", 9],
  ["clinical-research", "Clinical Research", "operations", 11],
  ["medical-education", "Medical Education", "operations", 11],
  ["mortuary", "Mortuary", "operations", 9],
  ["medico-legal", "Legal & Medico-Legal Cases", "administration", 9],
  ["corporate-health", "Corporate Health", "insurance", 11],
  ["home-healthcare", "Home Healthcare", "clinical", 11],
  ["clinical-intelligence", "AI & Clinical Intelligence", "clinical", 11, ["Decision support"]],
];

/** Always-on foundations used by the modules. */
const capabilityRows: Row[] = [
  ["dashboard", "Dashboard", "dashboard", 1],
  ["work-queues", "Task & Work Queues", "my-work", 3],
  ["department-master", "Department & Service Masters", "departments", 2],
  ["routing", "Smart Department Routing Engine", "departments", 2],
  ["interdepartment-communication", "Interdepartment Communication", "departments", 3],
  ["reports", "Reports & Analytics", "reports", 10],
  ["users-access", "Users & Access Control", "administration", 2],
  ["audit-logs", "Audit Logs", "administration", 2],
  ["hospital-configuration", "Hospital, Branch & Location Configuration", "settings", 2],
];

/** Partly built: working screens exist, but not the whole module. */
const started = ["patient-registration", "appointments", "opd", "users-access", "department-master", "hospital-configuration", "work-queues", "routing",
  "ipd", "emergency", "emr", "icu", "laboratory", "radiology", "billing", "insurance", "pharmacy", "inventory", "procurement",
  "nursing", "discharge-transfer", "operation-theatre", "audit-logs", "doctor-management", "reports",
  "blood-bank", "human-resources", "quality-infection-control", "accounts-finance", "feedback-complaints"];

function define([code, name, section, phase, features = []]: Row): ModuleDefinition {
  const status: ModuleStatus = code === "dashboard" ? "scaffolded" : started.includes(code) ? "in-progress" : "planned";
  return { code, name, section, phase, status, features };
}

export const moduleRegistry: ModuleDefinition[] = moduleRows.map(define);
export const platformCapabilities: ModuleDefinition[] = capabilityRows.map(define);

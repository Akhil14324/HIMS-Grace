/**
 * The role and permission matrix from docs/PHASE_2_PLAN.md section 3. Approved by the project
 * owner; hospital management has not yet confirmed it (decision D5). The seed copies it into the database, which is what
 * the guard reads. tests/db checks it against the document. No "server-only": the seed uses it.
 */
export type Action = "read" | "create" | "update" | "approve";
export type Scope = "INSTALLATION" | "HOSPITAL" | "BRANCH" | "DEPARTMENT" | "ASSIGNED" | "SELF";

export const RESOURCES = [
  "user", "organisation", "catalogue", "patient", "patient-merge", "audit-log",
  "clinical-history", "coverage", "emergency-access",
  "appointment", "visit", "queue", "encounter", "order", "result", "dispensing", "billing", "insurance",
  "work-item",
] as const;
export type Resource = (typeof RESOURCES)[number];

export const ACTION_LETTERS: Record<string, Action> = { R: "read", C: "create", U: "update", A: "approve" };

/** Roles that reach clinical records. They need two-step verification. */
export const CLINICAL_ROLES = ["DOCTOR", "NURSE", "LAB_TECHNICIAN", "RADIOLOGIST", "PHARMACIST", "CLINICAL_REVIEWER"];
/** Roles that manage accounts. Only the Super Admin may give them or manage their holders. */
export const ADMIN_ROLES = ["SUPER_ADMIN", "HOSPITAL_ADMIN"];
/** Roles that grant nothing until a second administrator approves them. */
export const APPROVAL_ROLES = [...CLINICAL_ROLES, ...ADMIN_ROLES];

export interface RoleDefinition {
  code: string;
  name: string;
  scope: Scope;
  isActive?: boolean;
  permissions: Partial<Record<Resource, string>>;
}

const setup = { organisation: "R", catalogue: "R" };

export const ROLES: RoleDefinition[] = [
  { code: "SUPER_ADMIN", name: "Super Admin", scope: "INSTALLATION", permissions: {
    user: "RCU", organisation: "RCU", catalogue: "RCU", "audit-log": "R" } },
  { code: "HOSPITAL_ADMIN", name: "Hospital Admin", scope: "HOSPITAL", permissions: {
    user: "RCU", organisation: "RCU", catalogue: "RCU", patient: "R", "patient-merge": "RA", "audit-log": "R",
    coverage: "R", "emergency-access": "RA", appointment: "R", visit: "R", billing: "R", insurance: "R", "work-item": "R" } },
  { code: "RECEPTIONIST", name: "Receptionist", scope: "BRANCH", permissions: {
    ...setup, patient: "RCU", "patient-merge": "C", "clinical-history": "C", coverage: "RCU",
    appointment: "RCU", visit: "RC", queue: "U", billing: "R", insurance: "R", "work-item": "RC" } },
  { code: "DOCTOR", name: "Doctor", scope: "ASSIGNED", permissions: {
    ...setup, patient: "R", "patient-merge": "C", "clinical-history": "RCUA", coverage: "R", "emergency-access": "C",
    appointment: "R", visit: "RCU", queue: "U", encounter: "RCUA", order: "RCU", result: "R", dispensing: "R", "work-item": "RCU" } },
  { code: "NURSE", name: "Nurse", scope: "ASSIGNED", permissions: {
    ...setup, patient: "RU", "clinical-history": "RCUA", "emergency-access": "C",
    appointment: "R", visit: "RU", queue: "U", encounter: "RCU", order: "R", result: "R", dispensing: "R", "work-item": "RCU" } },
  { code: "LAB_TECHNICIAN", name: "Laboratory Technician", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", order: "R", result: "RCU", "work-item": "RU" } },
  { code: "RADIOLOGIST", name: "Radiologist", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", encounter: "R", order: "R", result: "RCUA", "work-item": "RU" } },
  { code: "PHARMACIST", name: "Pharmacist", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", "clinical-history": "R", visit: "R", order: "R", result: "R", dispensing: "RCU",
    billing: "R", "work-item": "RU" } },
  { code: "BILLING_EXECUTIVE", name: "Billing Executive", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "R", appointment: "R", visit: "R", order: "R", dispensing: "R",
    billing: "RCU", insurance: "R", "work-item": "RU" } },
  { code: "INSURANCE_EXECUTIVE", name: "Insurance Executive", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "RCU", visit: "R", billing: "R",
    insurance: "RCU", "work-item": "RCU" } },
  { code: "DEPARTMENT_MANAGER", name: "Department Manager", scope: "DEPARTMENT", permissions: {
    ...setup, user: "R", patient: "R", "audit-log": "R", appointment: "R", visit: "R", order: "R", "work-item": "RCUA" } },
  // A clinician who checks emergency access, alongside the Hospital Admin (D17). Nothing else.
  { code: "CLINICAL_REVIEWER", name: "Clinical Reviewer", scope: "HOSPITAL", permissions: { ...setup, "emergency-access": "RA" } },
  // The patient portal is not built, so the role grants nothing.
  { code: "PATIENT", name: "Patient", scope: "SELF", isActive: false, permissions: {} },
];

/** Reading setup lists and invoking emergency access apply to the user's whole branch. */
export function scopeFor(role: RoleDefinition, resource: Resource): Scope {
  const branchWide = resource === "organisation" || resource === "catalogue" || resource === "emergency-access";
  return branchWide && (role.scope === "ASSIGNED" || role.scope === "DEPARTMENT") ? "BRANCH" : role.scope;
}

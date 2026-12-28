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
  "work-item", "price", "payment", "approval", "stock", "admission", "setting",
  "blood", "staff", "quality", "finance", "feedback",
] as const;
export type Resource = (typeof RESOURCES)[number];

export const ACTION_LETTERS: Record<string, Action> = { R: "read", C: "create", U: "update", A: "approve" };

/** Roles that reach clinical records. They need two-step verification. */
export const CLINICAL_ROLES = ["DOCTOR", "NURSE", "LAB_TECHNICIAN", "PATHOLOGIST", "RADIOLOGIST", "RADIOLOGY_TECHNICIAN", "PHARMACIST", "CLINICAL_REVIEWER", "QUALITY_OFFICER"];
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
  // Everything, everywhere (decided by the owner on 2026-12-28), but nobody can change the audit log. `loadActor` also makes them a member of every department.
  { code: "SUPER_ADMIN", name: "Super Admin", scope: "INSTALLATION", permissions: {
    ...Object.fromEntries(RESOURCES.map((r) => [r, "RCUA"])), "audit-log": "R" } },
  { code: "HOSPITAL_ADMIN", name: "Hospital Admin", scope: "HOSPITAL", permissions: {
    user: "RCU", organisation: "RCU", catalogue: "RCU", patient: "R", "patient-merge": "RA", "audit-log": "R",
    coverage: "R", "emergency-access": "RA", appointment: "R", visit: "R", billing: "R", insurance: "R", "work-item": "R",
    price: "RCU", payment: "R", approval: "RCA", stock: "RA", admission: "RA", setting: "RCU",
    blood: "R", staff: "RCUA", quality: "RCUA", finance: "RA", feedback: "RCUA" } },
  { code: "RECEPTIONIST", name: "Receptionist", scope: "BRANCH", permissions: {
    ...setup, patient: "RCU", "patient-merge": "C", "clinical-history": "C", coverage: "RCU",
    appointment: "RCU", visit: "RC", queue: "U", billing: "RC", insurance: "R", "work-item": "RC",
    price: "R", payment: "RC", approval: "RC", admission: "RC", feedback: "RC" } },
  { code: "DOCTOR", name: "Doctor", scope: "ASSIGNED", permissions: {
    ...setup, patient: "R", "patient-merge": "C", "clinical-history": "RCUA", coverage: "R", "emergency-access": "C",
    appointment: "R", visit: "RCU", queue: "U", encounter: "RCUA", order: "RCU", result: "R", dispensing: "R", "work-item": "RCU",
    price: "R", admission: "RCU", blood: "RC", quality: "RC" } },
  { code: "NURSE", name: "Nurse", scope: "ASSIGNED", permissions: {
    ...setup, patient: "RU", "clinical-history": "RCUA", "emergency-access": "C",
    appointment: "R", visit: "RU", queue: "U", encounter: "RCU", order: "R", result: "R", dispensing: "R", "work-item": "RCU",
    stock: "R", admission: "RU", blood: "R", quality: "RC", feedback: "RC" } },
  { code: "LAB_TECHNICIAN", name: "Laboratory Technician", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", order: "R", result: "RCU", "work-item": "RU", blood: "RU" } },
  // Signs laboratory reports.
  { code: "PATHOLOGIST", name: "Pathologist", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", order: "R", result: "RCUA", "work-item": "RU", blood: "RUA", quality: "RC" } },
  { code: "RADIOLOGY_TECHNICIAN", name: "Radiology Technician", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", order: "R", result: "RCU", "work-item": "RU" } },
  { code: "RADIOLOGIST", name: "Radiologist", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", visit: "R", encounter: "R", order: "R", result: "RCUA", "work-item": "RU" } },
  { code: "PHARMACIST", name: "Pharmacist", scope: "DEPARTMENT", permissions: {
    ...setup, patient: "R", "clinical-history": "R", visit: "R", order: "R", result: "R", dispensing: "RCU",
    billing: "RC", "work-item": "RU",
    price: "R", payment: "RC", approval: "RC", stock: "RCU", admission: "R" } },
  { code: "BILLING_EXECUTIVE", name: "Billing Executive", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "R", appointment: "R", visit: "R", order: "R", dispensing: "R",
    billing: "RCU", insurance: "R", "work-item": "RU",
    price: "R", payment: "RC", approval: "RC", admission: "R" } },
  { code: "BILLING_HEAD", name: "Billing Head", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "R", appointment: "R", visit: "R", order: "R", dispensing: "R",
    billing: "RCUA", insurance: "R", "work-item": "RU",
    price: "RCU", payment: "RCUA", approval: "RCA", admission: "R", finance: "RA" } },
  { code: "CASHIER", name: "Cashier", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "R", appointment: "R", visit: "R", billing: "RC", insurance: "R",
    price: "R", payment: "RC", approval: "RC", admission: "R" } },
  { code: "STORE_KEEPER", name: "Store Keeper", scope: "BRANCH", permissions: { ...setup, stock: "RCU" } },
  { code: "INSURANCE_EXECUTIVE", name: "Insurance Executive", scope: "BRANCH", permissions: {
    ...setup, patient: "R", coverage: "RCU", visit: "R", billing: "R",
    insurance: "RCU", "work-item": "RCU", price: "R", admission: "R" } },
  { code: "DEPARTMENT_MANAGER", name: "Department Manager", scope: "DEPARTMENT", permissions: {
    ...setup, user: "R", patient: "R", "audit-log": "R", appointment: "R", visit: "R", order: "R", "work-item": "RCUA",
    staff: "RCUA", quality: "R", feedback: "RU" } },
  // A clinician who checks emergency access, alongside the Hospital Admin (D17). Nothing else.
  { code: "CLINICAL_REVIEWER", name: "Clinical Reviewer", scope: "HOSPITAL", permissions: { ...setup, "emergency-access": "RA" } },
  // Infection control, audits, complaints. Reads infection cases of the whole branch, so it counts as clinical.
  { code: "QUALITY_OFFICER", name: "Quality Officer", scope: "BRANCH", permissions: {
    ...setup, patient: "R", quality: "RCUA", feedback: "RCUA" } },
  { code: "HR_EXECUTIVE", name: "HR Executive", scope: "BRANCH", permissions: { ...setup, staff: "RCUA" } },
  // Enters what the hospital owes and pays. Somebody else approves each payment.
  { code: "ACCOUNTANT", name: "Accountant", scope: "BRANCH", permissions: { ...setup, stock: "R", finance: "RCU" } },
  // The patient portal is not built, so the role grants nothing.
  { code: "PATIENT", name: "Patient", scope: "SELF", isActive: false, permissions: {} },
];

/** Reading setup lists and invoking emergency access apply to the user's whole branch. */
export function scopeFor(role: RoleDefinition, resource: Resource): Scope {
  const branchWide = resource === "organisation" || resource === "catalogue" || resource === "emergency-access";
  return branchWide && (role.scope === "ASSIGNED" || role.scope === "DEPARTMENT") ? "BRANCH" : role.scope;
}

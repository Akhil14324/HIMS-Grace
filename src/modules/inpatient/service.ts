/** Admission, beds and what an in-patient is charged for. Other modules import from here. */
import "server-only";

export * from "./admissions";
export * from "./beds";
export * from "./charges";
export * from "./emergency";
export { addEvent, admissionInReach, admissionWhere, lockAdmission, touchAdmission, writableAdmission } from "./reach";

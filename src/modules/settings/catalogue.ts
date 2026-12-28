import { DOCTOR_DECLARATION, FORM_F_INDICATIONS, PATIENT_DECLARATION } from "@/modules/radiology/form-f-words";
import { ALLERGY_GROUPS } from "@/modules/prescribing/allergy-groups";

/**
 * Every rule a hospital may want different: its type, limits and starting value. The value in force
 * is the newest row of the `setting` table, a branch's before its hospital's. Pure. Where each
 * starting value comes from: docs/MODULE_DATA_SPEC.md, Part A. No hospital has confirmed them.
 */
export type SettingType = "boolean" | "integer" | "decimal" | "text" | "choice" | "list";

export interface SettingDefinition {
  group: string;
  label: string;
  help?: string;
  type: SettingType;
  default: boolean | number | string | string[];
  min?: number;
  max?: number;
  choices?: string[];
  /** For a list: the only entries that mean something. */
  allowed?: string[];
  /** For a text: what it must look like, said in `help`. */
  pattern?: RegExp;
  /** Where it may be set. Installation-wide ones belong to the Super Admin. */
  scope: "installation" | "hospital" | "branch";
}

const define = <T extends Record<string, SettingDefinition>>(settings: T) => settings;

export const SETTINGS = define({
  "registration.titles": { group: "Registration", label: "Titles", type: "list", default: ["Mr", "Mrs", "Ms", "Master", "Baby", "Dr"], scope: "hospital" },
  "registration.origins": { group: "Registration", label: "How patients come", type: "list", default: ["Walk-in", "Referral", "Health camp", "Website", "Mobile app", "Call centre"], scope: "hospital" },
  "registration.languages": { group: "Registration", label: "Preferred languages", type: "list", default: ["English", "Hindi", "Telugu", "Tamil", "Kannada", "Urdu"], scope: "hospital" },
  "registration.required": { group: "Registration", label: "Extra required fields", help: "Name, sex, age and mobile are always asked.", type: "list", allowed: ["familyName", "addressLine", "city", "mandal", "district", "state", "postalCode", "email"], default: [], scope: "hospital" },
  "registration.idPrefix": { group: "Registration", label: "Patient ID prefix", help: "Up to 10 capital letters or digits. Used for new patients only.", type: "text", pattern: /^[A-Z0-9]{1,10}$/, default: "HSP", scope: "installation" },

  "billing.payBeforeConsultation": { group: "Billing", label: "Self-paying out-patients pay before the consultation", type: "boolean", default: true, scope: "branch" },
  "billing.payBeforeTests": { group: "Billing", label: "Self-paying out-patients pay before a sample or scan", type: "boolean", default: true, scope: "branch" },
  "billing.followUpDays": { group: "Billing", label: "Free follow-up: days", type: "integer", default: 7, min: 0, max: 365, scope: "branch" },
  "billing.followUpVisits": { group: "Billing", label: "Free follow-up: visits", type: "integer", default: 1, min: 0, max: 20, scope: "branch" },
  "billing.followUpSameDoctor": { group: "Billing", label: "Free follow-up only with the same doctor", help: "When off, any doctor of the same department.", type: "boolean", default: true, scope: "branch" },
  "billing.dischargeFollowUpDays": { group: "Billing", label: "Free check-up after discharge: days", help: "Counted from the day the patient left. 0 means none.", type: "integer", default: 7, min: 0, max: 365, scope: "branch" },
  "billing.dischargeFollowUpVisits": { group: "Billing", label: "Free check-up after discharge: visits", type: "integer", default: 1, min: 0, max: 20, scope: "branch" },
  "billing.cashLimit": { group: "Billing", label: "Refuse cash of this amount or more from one person in a day", type: "decimal", default: 200000, min: 0, max: 100000000, scope: "hospital" },
  "billing.maxDuplicates": { group: "Billing", label: "Duplicate prints allowed", type: "integer", default: 2, min: 0, max: 20, scope: "hospital" },
  "billing.cashCategories": { group: "Billing", label: "Other money: categories", type: "list", default: ["On-call doctor", "Ambulance", "Refreshments", "Repairs", "Miscellaneous"], scope: "hospital" },

  "beds.dayRule": { group: "Beds", label: "How a bed day is counted", type: "choice", choices: ["24_HOURS", "FIXED_TIME"], default: "24_HOURS", help: "24 hours from admission, or from a fixed time of day.", scope: "branch" },
  "beds.dayStartsAt": { group: "Beds", label: "Fixed time a bed day starts", help: "Hours and minutes, for example 11:00.", type: "text", pattern: /^([01]\d|2[0-3]):[0-5]\d$/, default: "00:00", scope: "branch" },
  "beds.revokeSameDayOnly": { group: "Beds", label: "Undo a discharge on the same day only", type: "boolean", default: true, scope: "hospital" },
  "beds.dischargeNeedsSettledBill": { group: "Beds", label: "Discharge needs a settled bill or an approved due", type: "boolean", default: true, scope: "hospital" },

  "beds.leaveWithPendingReports": { group: "Beds", label: "A patient may go home before a report is ready", help: "Only when the sample is taken or the scan is done. The summary names the reports still to come.", type: "boolean", default: true, scope: "hospital" },

  "clinical.completeNeeds": { group: "Clinical", label: "Needed to complete a consultation", type: "list", allowed: ["complaint", "diagnosis"], default: ["complaint", "diagnosis"], scope: "hospital" },
  "clinical.medicineWarnings": { group: "Clinical", label: "Warn about allergies and interactions", help: "A senior doctor must check the interaction list before real use.", type: "boolean", default: true, scope: "hospital" },
  "clinical.allergyGroups": { group: "Clinical", label: "Medicines that share an allergy", help: "One family a line, for example penicillin: amoxicillin; ampicillin. A senior doctor must check this list before real use.", type: "list", default: ALLERGY_GROUPS, scope: "hospital" },
  "clinical.doctorsSeePrices": { group: "Clinical", label: "Doctors see prices", type: "boolean", default: true, scope: "hospital" },
  "clinical.scanNeedsReason": { group: "Clinical", label: "A scan needs a reason", type: "boolean", default: true, scope: "hospital" },
  "clinical.routes": { group: "Clinical", label: "Medicine routes", type: "list", default: ["Oral", "Intravenous", "Intramuscular", "Subcutaneous", "Inhalation", "Topical", "Eye drops", "Ear drops", "Nasal", "Rectal", "Sublingual"], scope: "hospital" },
  "clinical.doseUnits": { group: "Clinical", label: "Dose units", type: "list", default: ["tablet", "capsule", "ml", "mg", "g", "mcg", "unit", "drop", "puff", "sachet", "application"], scope: "hospital" },

  "nursing.assessmentHours": { group: "Nursing", label: "First medical assessment within (hours)", type: "integer", default: 24, min: 1, max: 72, scope: "hospital" },
  "nursing.showAmounts": { group: "Nursing", label: "Nurses see amounts on the running bill", type: "boolean", default: false, scope: "hospital" },
  "nursing.vitalsHours": { group: "Nursing", label: "Vital signs due every (hours)", type: "integer", default: 6, min: 1, max: 24, scope: "hospital" },
  "nursing.criticalVitalsHours": { group: "Nursing", label: "Vital signs due every (hours), intensive care", type: "integer", default: 1, min: 1, max: 24, scope: "hospital" },
  "theatre.safetySignIn": { group: "Theatre", label: "Checklist before anaesthesia", type: "list", default: ["Patient identity confirmed", "Site and procedure confirmed", "Consent signed", "Known allergies checked", "Blood thinners checked", "Anaesthesia equipment checked"], scope: "hospital" },
  "theatre.safetyTimeOut": { group: "Theatre", label: "Checklist before the first cut", type: "list", default: ["Team introduced", "Patient, site and procedure confirmed aloud", "Antibiotic given if needed", "Images available if needed"], scope: "hospital" },
  "theatre.safetySignOut": { group: "Theatre", label: "Checklist before leaving", type: "list", default: ["Procedure recorded", "Instrument and swab count correct", "Specimen labelled", "Recovery concerns told to the ward"], scope: "hospital" },
  "radiology.safetyQuestions": { group: "Radiology", label: "Questions before a scan", type: "list", default: ["Could the patient be pregnant?", "Any reaction to contrast before?", "Any metal implant or pacemaker?"], scope: "hospital" },

  "radiology.yesNeedsDoctor": { group: "Radiology", label: "After a \"yes\", a doctor approves the scan", help: "The technician writes which doctor approved it. The reason is always needed.", type: "boolean", default: true, scope: "hospital" },

  "radiology.formFIndications": { group: "Radiology", label: "Form F: indications", help: "Check against the form of the appropriate authority before real use.", type: "list", default: FORM_F_INDICATIONS, scope: "hospital" },
  "radiology.formFPatient": { group: "Radiology", label: "Form F: the patient's declaration", help: "Forms already signed keep the words they were signed with.", type: "text", default: PATIENT_DECLARATION, scope: "hospital" },
  "radiology.formFDoctor": { group: "Radiology", label: "Form F: the doctor's declaration", help: "Forms already signed keep the words they were signed with.", type: "text", default: DOCTOR_DECLARATION, scope: "hospital" },

  "pharmacy.returnDays": { group: "Pharmacy and stores", label: "Medicine returns accepted for (days)", type: "integer", default: 30, min: 0, max: 365, scope: "hospital" },
  "pharmacy.highRiskSecondCheck": { group: "Pharmacy and stores", label: "A second person checks high-risk medicines", type: "boolean", default: true, scope: "hospital" },
  "stock.nearExpiryDays": { group: "Pharmacy and stores", label: "Near expiry means within (days)", type: "integer", default: 90, min: 1, max: 730, scope: "hospital" },

  "blood.returnMinutes": { group: "Blood", label: "An unused bag comes back into stock within (minutes)", help: "Later than this it is discarded. A senior doctor must check this before real use.", type: "integer", default: 30, min: 0, max: 240, scope: "hospital" },
  "blood.matchHours": { group: "Blood", label: "A cross-match is good for (hours)", help: "A senior doctor must check this before real use.", type: "integer", default: 72, min: 1, max: 168, scope: "hospital" },
  "blood.nearExpiryDays": { group: "Blood", label: "Near expiry means within (days)", type: "integer", default: 5, min: 1, max: 30, scope: "hospital" },

  "staff.leaveTypes": { group: "Staff", label: "Kinds of leave", type: "list", default: ["Casual leave", "Sick leave", "Earned leave", "Maternity leave", "Unpaid leave"], scope: "hospital" },
  "staff.minRestHours": { group: "Staff", label: "Rest between two shifts (hours)", help: "0 means no rule.", type: "integer", default: 8, min: 0, max: 24, scope: "hospital" },
  "staff.maxDaysInRow": { group: "Staff", label: "Longest run of working days", help: "0 means no rule.", type: "integer", default: 6, min: 0, max: 31, scope: "hospital" },

  "quality.antibioticReviewHours": { group: "Quality", label: "Review an antibiotic after (hours)", help: "In-patients on one for longer are listed.", type: "integer", default: 72, min: 12, max: 336, scope: "hospital" },

  "finance.expenseCategories": { group: "Accounts", label: "Kinds of expense", type: "list", default: ["Electricity", "Water", "Rent", "Repairs", "Cleaning", "Oxygen and gases", "Salaries", "Professional fees", "Telephone and internet", "Printing", "Miscellaneous"], scope: "hospital" },

  "feedback.questions": { group: "Feedback", label: "Questions rated from 1 to 5", type: "list", default: ["Registration and billing", "Waiting time", "Doctors", "Nursing", "Cleanliness", "Would you recommend us?"], scope: "hospital" },
  "feedback.categories": { group: "Feedback", label: "What complaints are about", type: "list", default: ["Waiting time", "Billing", "Staff behaviour", "Treatment", "Cleanliness", "Food", "Building and equipment", "Other"], scope: "hospital" },
  "feedback.channels": { group: "Feedback", label: "How feedback comes", type: "list", default: ["In person", "Phone", "Paper form", "Email", "Website"], scope: "hospital" },
  "feedback.answerHours": { group: "Feedback", label: "Answer a complaint within (hours)", type: "integer", default: 72, min: 1, max: 720, scope: "hospital" },
  "feedback.urgentHours": { group: "Feedback", label: "Answer an urgent complaint within (hours)", type: "integer", default: 24, min: 1, max: 720, scope: "hospital" },

  "security.idleMinutes": { group: "Security", label: "Sign out after this many idle minutes", type: "integer", default: 15, min: 2, max: 120, scope: "installation" },
  "security.openLogins": { group: "Security", label: "A Super Admin may open staff logins without a password", help: "Switch this off before real patients unless the hospital agrees. The audit log names both people.", type: "boolean", default: true, scope: "installation" },
  "security.passwordDays": { group: "Security", label: "Password must be changed after (days)", help: "0 means never.", type: "integer", default: 0, min: 0, max: 365, scope: "installation" },
});

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> =
  (typeof SETTINGS)[K]["type"] extends "boolean" ? boolean
    : (typeof SETTINGS)[K]["type"] extends "integer" | "decimal" ? number
      : (typeof SETTINGS)[K]["type"] extends "list" ? string[] : string;

/** What was typed as a value of the setting's type, or a message saying what is wrong. */
export function parseSetting(key: SettingKey, typed: string): { value: boolean | number | string | string[] } | { problem: string } {
  const d: SettingDefinition = SETTINGS[key];
  const text = typed.trim();
  switch (d.type) {
    case "boolean": return text === "true" || text === "false" ? { value: text === "true" } : { problem: "Choose yes or no." };
    case "integer":
    case "decimal": {
      const n = Number(text);
      if (!text || !Number.isFinite(n) || (d.type === "integer" && !Number.isInteger(n))) return { problem: "Enter a number." };
      if ((d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max)) return { problem: `Enter a number from ${d.min} to ${d.max}.` };
      return { value: n };
    }
    case "choice": return d.choices!.includes(text) ? { value: text } : { problem: "Choose one of the listed values." };
    case "list": {
      const items = [...new Set(typed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
      const unknown = d.allowed && items.find((i) => !d.allowed!.includes(i));
      if (unknown) return { problem: `"${unknown.slice(0, 40)}" is not one of the choices.` };
      return items.length <= 60 && items.every((i) => i.length <= 200) ? { value: items } : { problem: "Up to 60 lines of 200 characters." };
    }
    default:
      if (d.pattern && !d.pattern.test(text)) return { problem: d.help ?? "That does not look right." };
      return text && text.length <= 200 ? { value: text } : { problem: "Enter up to 200 characters." };
  }
}

/** A value in words, for people. */
export function showSetting(key: SettingKey, value: unknown): string {
  const d: SettingDefinition = SETTINGS[key];
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((v) => (d.allowed ? words(String(v)) : v)).join(", ") : "None";
  if (typeof value === "number") return value.toLocaleString("en-IN");
  return d.type === "choice" ? words(String(value)) : String(value);
}

/** "FIXED_TIME" and "postalCode" as "Fixed time" and "Postal code". */
export function words(value: string): string {
  const spaced = value.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Scan states, Form F and report templates. Pure. */
import type { StudyStatus, VersionStatus, WorkItemStatus } from "@/generated/prisma/client";
import { OPEN_TASK } from "@/modules/laboratory/policy";

export const SCAN_STATES = {
  TO_BOOK: "To book", BOOKED: "Booked", UNDER_WAY: "Under way", DONE: "Done", REPORTED: "Reported", SIGNED: "Signed", CLOSED: "Cancelled or closed",
} as const;
export type ScanState = keyof typeof SCAN_STATES;

export function scanStateOf(order: { status: WorkItemStatus; study: StudyStatus | null; versions: VersionStatus[] }): ScanState {
  if (!OPEN_TASK.includes(order.status)) return order.versions.includes("SIGNED") ? "SIGNED" : "CLOSED";
  if (order.study === "DONE") return order.versions.length ? "REPORTED" : "DONE";
  return order.study === "IN_PROGRESS" ? "UNDER_WAY" : order.study === "BOOKED" ? "BOOKED" : "TO_BOOK";
}

/** The category of a service for which the law asks for Form F. */
export const PREGNANCY_SCAN = "ULTRASOUND_PREGNANCY";

/** Words that would tell the sex of a foetus. No text about a pregnancy scan may hold one. */
export const tellsSex = (text: string) => /\b(male|female|boy|girl|son|daughter|gender|sex|masculine|feminine|penis|scrotum|vulva|labia)s?\b/i.test(text);

// ───── Form F ─────

/** From Form F of the PCPNDT Rules. The person responsible for the clinic must check the wording before real use. */
export const FORM_F_PROCEDURES = ["Ultrasound", "Ultrasound with Doppler", "Transvaginal ultrasound", "Foetal echocardiography"];
export { DOCTOR_DECLARATION, FORM_F_INDICATIONS, PATIENT_DECLARATION } from "./form-f-words";

export interface FormF {
  patientName: string;
  age: string;
  relativeName: string;
  address: string;
  livingSons: string;
  livingDaughters: string;
  referredBy: string;
  lastPeriod: string;
  weeks: string;
  procedure: string;
  indication: string;
  resultTo: string;
  patientDeclared: boolean;
  doctorDeclared: boolean;
  /** The day of the procedure, in the branch. */
  date: string;
  /** The words that were declared, kept with the form. */
  patientWords?: string;
  doctorWords?: string;
}

export const FORM_F_LABELS: Record<Exclude<keyof FormF, "patientWords" | "doctorWords">, string> = {
  patientName: "Patient's name", age: "Age", relativeName: "Husband's or father's name", address: "Full address", livingSons: "Living sons", livingDaughters: "Living daughters",
  referredBy: "Referred by", lastPeriod: "First day of last period", weeks: "Weeks of pregnancy", procedure: "Procedure", indication: "Indication", resultTo: "Result to be told to",
  patientDeclared: "Patient's declaration", doctorDeclared: "Doctor's declaration", date: "Date of procedure",
};

/** What still has to be filled in. The law allows no blank. The last period or the weeks is enough. */
export function missingInFormF(form: FormF): string[] {
  const missing = (Object.keys(FORM_F_LABELS) as (keyof typeof FORM_F_LABELS)[]).filter((k) => k !== "lastPeriod" && k !== "weeks" && !form[k]);
  return [...missing.map((k) => FORM_F_LABELS[k]), ...(form.lastPeriod || form.weeks ? [] : ["Last period or weeks of pregnancy"])];
}

// ───── Templates ─────

export interface Template { name: string; technique: string; findings: string; impression: string }

/** Offered when the hospital has none of its own for a scan. Starting text only: a radiologist edits and signs it. */
const STARTERS: { match: RegExp; template: Template }[] = [
  { match: /chest/i, template: { name: "Chest X-ray, normal", technique: "Frontal view of the chest.", findings: "Lung fields are clear.\nBoth costophrenic angles are clear.\nHeart size is within normal limits.\nThe mediastinum and both hila are normal.\nBones and soft tissues are normal.", impression: "No significant abnormality." } },
  { match: /abdomen/i, template: { name: "Ultrasound abdomen, normal", technique: "Transabdominal ultrasound.", findings: "Liver: normal size and echotexture. No focal lesion.\nGall bladder: normal. No calculus.\nPancreas and spleen: normal.\nKidneys: normal size and position. No calculus or hydronephrosis.\nUrinary bladder: normal.\nNo free fluid.", impression: "No significant abnormality." } },
  { match: /pregnan|obstet/i, template: { name: "Ultrasound in pregnancy", technique: "Transabdominal ultrasound.", findings: "Number of foetuses: \nPresentation: \nCardiac activity: \nBiparietal diameter: \nFemur length: \nAbdominal circumference: \nPlacenta: \nLiquor: \nEstimated weight: ", impression: "Gestational age by ultrasound: " } },
  { match: /head|brain/i, template: { name: "CT head, normal", technique: "Plain axial sections of the brain.", findings: "No intracranial haemorrhage.\nGrey and white matter are normal.\nVentricles and cisterns are normal.\nNo midline shift.\nVisualised bones are intact.", impression: "No significant abnormality." } },
];
export const starterTemplates = (service: string): Template[] => [
  ...STARTERS.filter((s) => s.match.test(service)).map((s) => s.template),
  { name: "Blank headings", technique: "", findings: "Findings:\n", impression: "" },
];

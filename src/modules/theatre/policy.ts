/** Names, team roles and what must be done before each step. Pure. */
import type { AnaesthesiaType, BookingStatus, ChecklistStage, ConsentKind, SurgerySide } from "@/generated/prisma/client";

export const STATUS_LABEL: Record<BookingStatus, string> = {
  BOOKED: "Booked", IN_THEATRE: "In theatre", RECOVERY: "Recovery", COMPLETED: "Completed", CANCELLED: "Cancelled",
};
export const ANAESTHESIA_LABEL: Record<AnaesthesiaType, string> = {
  NONE: "None", LOCAL: "Local", REGIONAL: "Regional", SPINAL: "Spinal", GENERAL: "General", SEDATION: "Sedation",
};
export const SIDE_LABEL: Record<SurgerySide, string> = { LEFT: "Left", RIGHT: "Right", BOTH: "Both sides", NOT_APPLICABLE: "Not applicable" };
export const isSide = (value: unknown): value is SurgerySide => typeof value === "string" && Object.hasOwn(SIDE_LABEL, value);
/** "Cataract removal, left side; Hernia repair". */
export const surgeryNames = (rows: { side?: SurgerySide | null; surgery: { service: { name: string } } }[]) => rows.map(({ side, surgery }) =>
  surgery.service.name + (!side || side === "NOT_APPLICABLE" ? "" : side === "BOTH" ? ", both sides" : `, ${side.toLowerCase()} side`)).join("; ");

export interface Implant { name: string; batch: string; serial?: string }
export const implantText = (i: Implant) => `${i.name}, batch ${i.batch}${i.serial ? `, serial number ${i.serial}` : ""}`;

export const TEAM_ROLES = {
  SURGEON: "Surgeon", ASSISTANT: "Assistant surgeon", ANAESTHETIST: "Anaesthetist", SCRUB_NURSE: "Scrub nurse", CIRCULATING_NURSE: "Circulating nurse",
} as const;
export type TeamRole = keyof typeof TEAM_ROLES;
/** Only a doctor may hold these. */
export const DOCTOR_ROLES: TeamRole[] = ["SURGEON", "ASSISTANT", "ANAESTHETIST"];

/** A procedure of its own elsewhere; in theatre these three are asked for. */
export const CONSENTS = { SURGERY: "Surgery", ANAESTHESIA: "Anaesthesia", BLOOD: "Blood transfusion" } as const satisfies Partial<Record<ConsentKind, string>>;
export type TheatreConsent = keyof typeof CONSENTS;
export const CONSENT_BY: Record<TheatreConsent, TeamRole[]> = { SURGERY: ["SURGEON"], ANAESTHESIA: ["ANAESTHETIST"], BLOOD: ["SURGEON", "ANAESTHETIST"] };

export const STAGES: Record<ChecklistStage, { title: string; setting: "theatre.safetySignIn" | "theatre.safetyTimeOut" | "theatre.safetySignOut" }> = {
  SIGN_IN: { title: "Before anaesthesia", setting: "theatre.safetySignIn" },
  TIME_OUT: { title: "Before the first cut", setting: "theatre.safetyTimeOut" },
  SIGN_OUT: { title: "Before leaving theatre", setting: "theatre.safetySignOut" },
};
export interface SafetyAnswer { question: string; answer: "YES" | "NA"; note: string | null }

export const FITNESS = { FIT: "Fit", FIT_WITH_CONDITIONS: "Fit with conditions", NOT_FIT: "Not fit" } as const;
export const AIRWAY = ["Mallampati I", "Mallampati II", "Mallampati III", "Mallampati IV"];
export const RISK_GRADES = ["ASA I", "ASA II", "ASA III", "ASA IV", "ASA V", "ASA VI"];

/** With local anaesthesia, or none, the surgeon works without an anaesthetist. */
export const needsAnaesthetist = (type: AnaesthesiaType) => type !== "NONE" && type !== "LOCAL";

export interface Readiness {
  anaesthesia: AnaesthesiaType;
  /** Outcome of the signed assessment, if there is one. */
  fitness: string | null;
  /** The side of every surgery is written, or that there is none. */
  sides: boolean;
  surgeryConsent: boolean;
  anaesthesiaConsent: boolean;
  stages: ChecklistStage[];
}

/** What still stops the surgery from starting. Only the assessment gives way in an emergency. */
export function startBlockers(b: Readiness, emergency = false): string[] {
  const team = needsAnaesthetist(b.anaesthesia);
  const fit = b.fitness === "FIT" || b.fitness === "FIT_WITH_CONDITIONS";
  return [
    team && !emergency && !fit ? (b.fitness === "NOT_FIT" ? "The anaesthetist found the patient not fit" : "Signed pre-anaesthesia assessment") : "",
    b.sides ? "" : "The side of each surgery: left, right, both or not applicable",
    b.surgeryConsent ? "" : "Consent for the surgery",
    team && !b.anaesthesiaConsent ? "Consent for anaesthesia" : "",
    b.stages.includes("SIGN_IN") ? "" : "Safety checklist: before anaesthesia",
  ].filter(Boolean);
}

/** What still stops the patient from leaving recovery. */
export const leaveBlockers = (b: { anaesthesia: AnaesthesiaType; noteSigned: boolean; recordSigned: boolean }) => [
  b.noteSigned ? "" : "Signed theatre note",
  b.anaesthesia === "NONE" || b.recordSigned ? "" : "Signed anaesthesia record, fit to leave recovery",
].filter(Boolean);

/** When a package covers the patient: so many days from admission, the surgery or the day before it. */
export function packagePeriod(rule: { countFrom: "ADMISSION" | "SURGERY" | "DAY_BEFORE_SURGERY"; days: number | null }, admittedAt: Date, surgeryAt: Date) {
  const day = 86_400_000;
  const startsAt = rule.countFrom === "ADMISSION" ? admittedAt : rule.countFrom === "SURGERY" ? surgeryAt : new Date(surgeryAt.getTime() - day);
  return { startsAt, endsAt: rule.days ? new Date(startsAt.getTime() + rule.days * day) : null };
}

/** A booking as it lies on one day's scale from `from` to `to` minutes, as percentages. */
export function onScale(startMinute: number, endMinute: number, from: number, to: number) {
  const clamp = (m: number) => Math.min(Math.max(m, from), to);
  const left = ((clamp(startMinute) - from) / (to - from)) * 100;
  return { left, width: Math.max(((clamp(endMinute) - from) / (to - from)) * 100 - left, 1.5) };
}

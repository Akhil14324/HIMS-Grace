/** Dose times, ward documents and the words shown for them. Pure. */
import type { CareOrderKind, DoseStatus, IncidentKind, RecordType } from "@/generated/prisma/client";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";

const MINUTE = 60_000;
const DAY = 86_400_000;

// ───── Doses ─────

/** When the doses of a day are given, in minutes after midnight at the branch. */
export const DOSE_CLOCK = { morning: 8 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 21 * 60 } as const;
const TIMES = Object.keys(DOSE_CLOCK) as (keyof typeof DOSE_CLOCK)[];
/** A dose may be recorded this long before it is due, and counts as overdue this long after. */
export const DOSE_MARGIN_MINUTES = 60;
/** A dose older than this can no longer be given late, only recorded as not given. */
export const LATEST_GIVE_HOURS = 24;
/** Doses nobody recorded stay on the chart this long. */
export const CHART_HOURS = 48;

export interface Timing {
  doseQuantity: number;
  doseUnit: string;
  morning: number | null;
  afternoon: number | null;
  evening: number | null;
  night: number | null;
  everyHours: number | null;
  whenNeeded: boolean;
  days: number | null;
  issuedAt: Date;
  /** Stopped, replaced or discharged: nothing is due from here on. */
  endsAt: Date | null;
}

const toMinute = (at: Date) => Math.floor(at.getTime() / MINUTE) * MINUTE;

/**
 * The doses due from one moment up to and including another. "Every 8 hours" counts from the issue;
 * the others follow the clock of the branch. The same line always gives the same moments, which is
 * what makes one record for each dose possible.
 */
export function dosesDue(line: Timing, from: Date, to: Date, timeZone: string): { dueAt: Date; amount: number }[] {
  if (line.whenNeeded) return [];
  const start = toMinute(line.issuedAt);
  const end = Math.min(line.endsAt ? toMinute(line.endsAt) : Infinity, line.days ? start + line.days * DAY : Infinity);
  const wanted = (at: number) => at >= start && at < end && at >= from.getTime() && at <= to.getTime();
  const due: { dueAt: Date; amount: number }[] = [];
  if (line.everyHours) {
    const step = line.everyHours * 60 * MINUTE;
    for (let at = start + Math.max(0, Math.ceil((from.getTime() - start) / step)) * step; at <= to.getTime() && at < end; at += step) {
      due.push({ dueAt: new Date(at), amount: line.doseQuantity });
    }
    return due;
  }
  const last = localParts(to, timeZone).date;
  for (let date = localParts(new Date(Math.max(start, from.getTime())), timeZone).date; date <= last; date = addDays(date, 1)) {
    for (const time of TIMES) {
      const amount = line[time];
      const dueAt = amount ? zonedTime(date, DOSE_CLOCK[time], timeZone) : null;
      if (dueAt && wanted(dueAt.getTime())) due.push({ dueAt, amount: amount! });
    }
  }
  return due;
}

const number = (n: number) => String(Math.round(n * 1000) / 1000);
export const doseText = (amount: number, unit: string) => `${number(amount)} ${unit}`;

/** "1 tablet at 08:00 and 21:00, for 5 days" */
export function timingText(t: Omit<Timing, "issuedAt" | "endsAt">): string {
  const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const dose = doseText(t.doseQuantity, t.doseUnit);
  const how = t.whenNeeded ? `${dose} when needed${t.everyHours ? `, at least ${t.everyHours} hours apart` : ""}`
    : t.everyHours ? `${dose} ${t.everyHours === 168 ? "once a week" : `every ${t.everyHours} hours`}`
      : TIMES.filter((k) => t[k]).map((k) => `${doseText(t[k]!, t.doseUnit)} at ${clock(DOSE_CLOCK[k])}`).join(", ");
  return `${how}${t.days ? `, for ${t.days} ${t.days === 1 ? "day" : "days"}` : ""}`;
}

export type DoseState = "OVERDUE" | "DUE" | "LATER";
export function doseState(dueAt: Date, now: Date): DoseState {
  const minutes = (dueAt.getTime() - now.getTime()) / MINUTE;
  return minutes > DOSE_MARGIN_MINUTES ? "LATER" : minutes < -DOSE_MARGIN_MINUTES ? "OVERDUE" : "DUE";
}
export const DOSE_LABEL: Record<DoseStatus, string> = { GIVEN: "Given", HELD: "Held", REFUSED: "Refused" };

/** A Patient ID as typed or scanned. */
export const cleanId = (value: string) => value.replace(/\s+/g, "").toUpperCase();

// ───── Orders, fluids and incidents ─────

export const ORDER_LABEL: Record<CareOrderKind, string> = { DIET: "Diet", INSTRUCTION: "Instruction", MONITORING: "Monitoring", FLUID: "Fluids" };
export const FLUIDS_IN = ["By mouth", "Drip", "Blood", "Feeding tube", "Other"];
export const FLUIDS_OUT = ["Urine", "Vomit", "Drain", "Stool", "Other"];
export const INCIDENT_LABEL: Record<IncidentKind, string> = {
  FALL: "Fall", MEDICINE_ERROR: "Medicine error", NEAR_MISS: "Near miss", DRUG_REACTION: "Reaction to a medicine", PRESSURE_SORE: "Pressure sore", OTHER: "Other",
};
export const SEVERITIES = ["No harm", "Mild harm", "Serious harm", "Death"];

// ───── Documents of an admission ─────

export interface Field {
  name: string;
  label: string;
  kind: "line" | "area" | "choice" | "tick";
  options?: readonly string[];
  /** Needed to sign, not to save a draft. */
  required?: boolean;
}

/** One of each for an admission. */
export const DOCUMENTS = {
  NURSING_ASSESSMENT: { title: "Nursing assessment", fields: [
    { name: "pain", label: "Pain, 0 to 10", kind: "choice", options: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"], required: true },
    { name: "painWhere", label: "Where and what kind of pain", kind: "line" },
    { name: "fallRisk", label: "Risk of falling", kind: "choice", options: ["Low", "Moderate", "High"], required: true },
    { name: "skin", label: "Skin", kind: "choice", options: ["Intact", "Redness", "Pressure sore", "Wound"], required: true },
    { name: "skinDetails", label: "Where on the skin, and size", kind: "line" },
    { name: "diet", label: "Diet", kind: "choice", options: ["Normal", "Soft", "Liquid", "Diabetic", "Low salt", "Nothing by mouth", "Tube feeding"], required: true },
    { name: "belongings", label: "Belongings brought, and who keeps them", kind: "area", required: true },
    { name: "needs", label: "Special needs, language, aids", kind: "line" },
    { name: "allergiesConfirmed", label: "I asked about allergies, and the record above is right", kind: "tick", required: true },
  ] },
  MEDICAL_ASSESSMENT: { title: "Medical assessment", fields: [
    { name: "complaint", label: "Complaints and since when", kind: "area", required: true },
    { name: "history", label: "History", kind: "area" },
    { name: "examination", label: "Examination", kind: "area", required: true },
    { name: "diagnosis", label: "Provisional diagnosis", kind: "line", required: true },
    { name: "plan", label: "Plan", kind: "area", required: true },
  ] },
  CARE_PLAN: { title: "Care plan", fields: [
    { name: "goals", label: "Goals", kind: "area", required: true },
    { name: "treatment", label: "Treatment and nursing care", kind: "area", required: true },
    { name: "afterDischarge", label: "Needs after discharge", kind: "area" },
  ] },
} as const satisfies Partial<Record<RecordType, { title: string; fields: readonly Field[] }>>;
export type DocumentType = keyof typeof DOCUMENTS;
export const NOTES = { PROGRESS_NOTE: "Doctor's progress note", NURSING_NOTE: "Nursing note" } as const;
export type NoteType = keyof typeof NOTES;

/** The typed fields as content; when signing, also what is missing. */
export function readFields(fields: readonly Field[], get: (name: string) => string, signing: boolean): { content: Record<string, string> } | { problem: string } {
  const content: Record<string, string> = {};
  for (const f of fields) {
    const value = get(f.name).trim();
    if (value.length > 4000) return { problem: `${f.label}: up to 4000 characters.` };
    if (value && f.options && !f.options.includes(value)) return { problem: `${f.label}: choose one of the listed values.` };
    if (signing && f.required && !value) return { problem: f.kind === "tick" ? `Tick "${f.label}".` : `${f.label} is needed before signing.` };
    if (value) content[f.name] = value;
  }
  return { content };
}

/** "2 h 15 min" between two moments. */
export function waited(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.floor((to.getTime() - from.getTime()) / MINUTE));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

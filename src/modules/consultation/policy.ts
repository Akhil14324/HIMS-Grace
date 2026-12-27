/** What a consultation note holds, and the words for it. Pure; also used in the browser. */
import type { ConditionKind, ConsultationKind, DiagnosisKind } from "@/generated/prisma/client";
import { isDate } from "@/modules/appointments/policy";

export const NOTE_FIELDS = {
  complaint: { label: "Chief complaint", max: 1000 },
  illness: { label: "Present illness", max: 4000 },
  generalExam: { label: "General examination", max: 4000 },
  systemicExam: { label: "Systemic examination", max: 4000 },
  plan: { label: "Treatment plan", max: 4000 },
  advice: { label: "Advice to the patient", max: 2000 },
} as const;
export type NoteField = keyof typeof NOTE_FIELDS;
export const NOTE_KEYS = Object.keys(NOTE_FIELDS) as NoteField[];

export interface DiagnosisRow {
  kind: DiagnosisKind;
  description: string;
  /** From the list of codes; empty when typed by hand. */
  code: string;
}
export type Note = Record<NoteField, string> & {
  diagnoses: DiagnosisRow[];
  /** A calendar day, or empty. */
  followUpOn: string;
};

export const DIAGNOSIS_LABEL: Record<DiagnosisKind, string> = { PROVISIONAL: "Provisional", FINAL: "Final" };
export const CONDITION_LABEL: Record<ConditionKind, string> = { PAST: "Past illness", SURGICAL: "Surgery", FAMILY: "Family", SOCIAL: "Social", MEDICINE: "Medicines taken" };
export const CONSULTATION_LABEL: Record<ConsultationKind, string> = { FIRST: "First visit", FOLLOW_UP: "Follow-up", EMERGENCY: "Emergency", INPATIENT: "In-patient", CROSS: "Cross consultation" };
export const MAX_DIAGNOSES = 15;
export const FOLLOW_UP_DAYS = 365;

/** A saved or submitted note, whatever is missing from it. */
export function asNote(content: unknown): Note {
  const from = (content && typeof content === "object" ? content : {}) as Record<string, unknown>;
  const s = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    ...(Object.fromEntries(NOTE_KEYS.map((k) => [k, s(from[k])])) as Record<NoteField, string>),
    followUpOn: s(from.followUpOn),
    diagnoses: Array.isArray(from.diagnoses) ? from.diagnoses.flatMap((d: Record<string, unknown> | null) => (d && typeof d === "object"
      ? [{ kind: d.kind === "FINAL" ? "FINAL" as const : "PROVISIONAL" as const, description: s(d.description), code: s(d.code) }] : [])) : [],
  };
}

/** Trims the note, drops empty diagnoses, or says what is wrong. `today` is the branch's calendar day. */
export function checkNote(typed: Note, today: string, lastDay: string): { note: Note } | { problem: string } {
  const note = { ...typed };
  for (const key of NOTE_KEYS) {
    note[key] = typed[key].trim();
    if (note[key].length > NOTE_FIELDS[key].max) return { problem: `${NOTE_FIELDS[key].label}: up to ${NOTE_FIELDS[key].max} characters.` };
  }
  note.diagnoses = typed.diagnoses.map((d) => ({ ...d, description: d.description.trim(), code: d.code.trim() })).filter((d) => d.description);
  if (note.diagnoses.length > MAX_DIAGNOSES) return { problem: `Up to ${MAX_DIAGNOSES} diagnoses.` };
  if (note.diagnoses.some((d) => d.description.length > 200)) return { problem: "A diagnosis can have up to 200 characters." };
  if (note.followUpOn && (!isDate(note.followUpOn) || note.followUpOn < today || note.followUpOn > lastDay)) {
    return { problem: "The follow-up date must be from today to a year ahead." };
  }
  return { note };
}

/** What the hospital's rule still asks for before a consultation is completed. */
export function missingFrom(note: Note, needs: string[]): string[] {
  return [
    ...(needs.includes("complaint") && !note.complaint.trim() ? ["the chief complaint"] : []),
    ...(needs.includes("diagnosis") && !note.diagnoses.some((d) => d.description.trim()) ? ["at least one diagnosis"] : []),
  ];
}

/** "34 years", "8 months" or "12 days". */
export function ageText(born: Date | null, estimated: boolean, now = new Date()): string {
  if (!born) return "age unknown";
  const days = Math.floor((now.getTime() - born.getTime()) / 86_400_000);
  const months = (now.getUTCFullYear() - born.getUTCFullYear()) * 12 + now.getUTCMonth() - born.getUTCMonth() - (now.getUTCDate() < born.getUTCDate() ? 1 : 0);
  const [n, unit] = months >= 24 ? [Math.floor(months / 12), "year"] : months >= 2 ? [months, "month"] : [Math.max(days, 0), "day"];
  return `${estimated ? "about " : ""}${n} ${unit}${n === 1 ? "" : "s"}`;
}

export const dayText = (day: string | Date) =>
  new Date(typeof day === "string" ? `${day}T00:00:00Z` : day).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

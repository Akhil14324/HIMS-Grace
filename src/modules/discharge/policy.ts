/** Steps, outcomes and the fields of the summary. Pure. */
import type { BillHeading, DischargeOutcome } from "@/generated/prisma/client";
import { zonedTime } from "@/modules/appointments/policy";
import type { Field } from "@/modules/nursing/policy";

export const STEPS = {
  MEDICINES: "Unused medicines returned", TESTS: "Tests and operations finished or cancelled", SUMMARY: "Discharge summary signed", BILL: "Final bill issued and settled", ROOM: "Patient and room ready",
} as const;
export type Step = keyof typeof STEPS;
export const STEP_KEYS = Object.keys(STEPS) as Step[];

export const OUTCOME_LABEL: Record<DischargeOutcome, string> = {
  CURED: "Cured", IMPROVED: "Improved", REFERRED: "Referred to another hospital", AGAINST_ADVICE: "Left against advice", ABSCONDED: "Left without telling anyone", DIED: "Died",
};

/** Always shown on a final bill; the others only when something is under them. */
export const NINE_HEADINGS: BillHeading[] = ["ADMISSION", "BED", "CONSULTATION", "CROSS_CONSULTATION", "INVESTIGATION", "SERVICE", "PHARMACY", "CONSUMABLE", "SURGERY"];

export const URGENT_HELP = "Come to the emergency department at any hour, or call the hospital, for: fever, bleeding, breathlessness, severe pain, fainting, or anything that worries you.";

export const SUMMARY_FIELDS = [
  { name: "reason", label: "Reason for admission", kind: "area", required: true },
  { name: "history", label: "Complaints, history and examination", kind: "area" },
  { name: "findings", label: "Important findings", kind: "area", required: true },
  { name: "diagnosis", label: "Final diagnosis", kind: "line", required: true },
  { name: "icdCode", label: "Diagnosis code", kind: "line" },
  { name: "procedures", label: "Surgery or procedure", kind: "area" },
  { name: "course", label: "Course in hospital", kind: "area", required: true },
  { name: "treatment", label: "Treatment given", kind: "area", required: true },
  { name: "condition", label: "Condition at discharge", kind: "area", required: true },
  { name: "advice", label: "Advice", kind: "area", required: true },
  { name: "diet", label: "Diet", kind: "line" },
  { name: "review", label: "When to come back", kind: "line", required: true },
  { name: "urgentHelp", label: "When and how to get urgent help", kind: "area", required: true },
  { name: "delivery", label: "Delivery: baby, time and weight", kind: "area" },
] as const satisfies readonly Field[];
/** Of no use to a patient who died. */
export const NOT_AFTER_DEATH = ["advice", "review", "urgentHelp"];

export type Decision = "KEEP" | "STOP" | "CHANGE";
export const DECISION_LABEL: Record<Decision, string> = { KEEP: "Keep", STOP: "Stop", CHANGE: "Change" };
export interface EarlierMedicine { name: string; decision: Decision | ""; note: string }

/** "2026-12-27T14:05" at the branch. */
export function localTime(typed: string, timeZone: string): Date {
  const [date, clock] = typed.split("T");
  const [h, m] = clock.split(":").map(Number);
  return zonedTime(date, h * 60 + m, timeZone);
}

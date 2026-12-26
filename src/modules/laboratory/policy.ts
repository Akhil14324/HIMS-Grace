/** Values, normal ranges, flags and the state of an order. Pure. */
import type { ParameterKind, ResultFlag, SampleStatus, Sex, VersionStatus, WorkItemStatus } from "@/generated/prisma/client";

export const LAB_STATES = {
  TO_COLLECT: "To collect", COLLECTED: "Collected", RECEIVED: "Received", ENTERED: "Results entered", SIGNED: "Signed", CLOSED: "Cancelled or closed",
} as const;
export type LabState = keyof typeof LAB_STATES;
export const OPEN_TASK: WorkItemStatus[] = ["BLOCKED", "PENDING", "ACCEPTED", "IN_PROGRESS", "ON_HOLD"];

export function labStateOf(order: { status: WorkItemStatus; samples: SampleStatus[]; versions: VersionStatus[] }): LabState {
  if (!OPEN_TASK.includes(order.status)) return order.versions.includes("SIGNED") ? "SIGNED" : "CLOSED";
  if (order.samples.includes("RECEIVED")) return order.versions.length ? "ENTERED" : "RECEIVED";
  return order.samples.includes("COLLECTED") ? "COLLECTED" : "TO_COLLECT";
}

/** Written in place of a value that could not be measured. */
export const NOT_DONE = "Not done";

export interface Parameter { name: string; kind: ParameterKind; choices: string[] }

/** The value as it is kept, or what is wrong with it. An empty value means "not entered yet". */
export function checkValue(parameter: Parameter, typed: string): { value: string; number: number | null } | { problem: string } {
  const value = typed.trim();
  if (!value) return { value, number: null };
  if (value.toLowerCase() === NOT_DONE.toLowerCase()) return { value: NOT_DONE, number: null };
  switch (parameter.kind) {
    case "NUMBER": return /^-?\d{1,9}(\.\d{1,4})?$/.test(value) ? { value, number: Number(value) } : { problem: `${parameter.name}: enter a number, or write "${NOT_DONE}".` };
    case "CHOICE": return parameter.choices.includes(value) ? { value, number: null } : { problem: `${parameter.name}: choose one of the listed values.` };
    default: return value.length <= 200 ? { value, number: null } : { problem: `${parameter.name}: up to 200 characters.` };
  }
}

export interface Range {
  sex: Sex | null;
  ageFromDays: number;
  ageToDays: number;
  low: number | null;
  high: number | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  textValue: string | null;
}

/** Whole days from birth to a calendar date. Both are dates without a time. */
export const ageInDays = (dateOfBirth: Date, onDate: string) => Math.floor((Date.parse(`${onDate}T00:00:00Z`) - dateOfBirth.getTime()) / 86_400_000);

/** A range for any age covers this many days: 150 years. */
const ANY_AGE = 54_750;

/**
 * The range for this patient: their own sex before one for everybody, then the narrowest age group.
 * With the sex or age unknown, only a range that does not depend on it is used.
 */
export function rangeFor<T extends Range>(ranges: T[], patient: { sex: Sex; ageDays: number | null }): T | null {
  const fits = ranges.filter((r) => (!r.sex || r.sex === patient.sex)
    && (patient.ageDays === null ? r.ageFromDays === 0 && r.ageToDays >= ANY_AGE : r.ageFromDays <= patient.ageDays && patient.ageDays <= r.ageToDays));
  return fits.sort((a, b) => Number(!a.sex) - Number(!b.sex) || (a.ageToDays - a.ageFromDays) - (b.ageToDays - b.ageFromDays))[0] ?? null;
}

/** Null when there is nothing to compare with. A value on a critical limit is critical. */
export function flagOf(checked: { value: string; number: number | null }, range: Range | null): ResultFlag | null {
  if (!checked.value || checked.value === NOT_DONE || !range) return null;
  if (checked.number === null) return range.textValue ? (checked.value.toLowerCase() === range.textValue.toLowerCase() ? "NORMAL" : "ABNORMAL") : null;
  const n = checked.number;
  if (range.criticalLow !== null && n <= range.criticalLow) return "CRITICAL_LOW";
  if (range.criticalHigh !== null && n >= range.criticalHigh) return "CRITICAL_HIGH";
  if (range.low !== null && n < range.low) return "LOW";
  if (range.high !== null && n > range.high) return "HIGH";
  return range.low !== null || range.high !== null ? "NORMAL" : null;
}

export const isCritical = (flag: ResultFlag | null | undefined) => flag === "CRITICAL_LOW" || flag === "CRITICAL_HIGH";

/** The same value in the parameter's second unit, to four significant figures. */
export const inSecondUnit = (n: number | null, factor: number | null) => (n === null || factor === null ? null : String(Number((n * factor).toPrecision(4))));

export const rangeText = (range: { low: number | null; high: number | null; textValue: string | null }) =>
  range.low !== null && range.high !== null ? `${range.low} – ${range.high}`
    : range.low !== null ? `${range.low} or more` : range.high !== null ? `up to ${range.high}` : range.textValue ?? "";

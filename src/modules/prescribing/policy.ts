/** Medicine lines: timings, quantities and the words for them. Pure; also used in the browser. */
import type { FoodTiming } from "@/generated/prisma/client";

/** One row of the medicine form. Numbers stay as typed until the server checks them. */
export interface MedicineLine {
  /** Empty for a medicine typed by hand, which is marked "not stocked". */
  itemId: string;
  medicineName: string;
  genericName: string;
  dose: string;
  doseUnit: string;
  route: string;
  pattern: Pattern;
  /** Amounts in the dose unit, for the patterns that go by time of day. */
  morning: string;
  afternoon: string;
  evening: string;
  night: string;
  /** Between doses; for "when needed", the least time between them. */
  everyHours: string;
  days: string;
  food: FoodTiming;
  instructions: string;
  quantity: string;
  /** The quantity was typed, so it is not worked out again. */
  quantityTyped: boolean;
  /** Why the doctor goes on after a warning. */
  overrideReason: string;
  /** The doctor has checked the dose of a high-risk medicine. */
  acknowledged: boolean;
  /** Copied from an earlier prescription of this date, and not accepted yet. */
  copiedFrom?: string;
  /** For working out the quantity. The server reads them from the item itself. */
  stockUnit?: string;
  strength?: string;
}

type Times = [morning: number, afternoon: number, evening: number, night: number];
export const PATTERNS = {
  MORNING: { label: "Once a day, morning", times: [1, 0, 0, 0] as Times },
  NIGHT: { label: "Once a day, night", times: [0, 0, 0, 1] as Times },
  TWICE: { label: "Twice a day", times: [1, 0, 0, 1] as Times },
  THREE: { label: "Three times a day", times: [1, 1, 0, 1] as Times },
  FOUR: { label: "Four times a day", times: [1, 1, 1, 1] as Times },
  TIMES: { label: "Other amounts by time of day", times: null },
  HOURS: { label: "Every so many hours", times: null },
  WEEKLY: { label: "Once a week", times: null },
  NEEDED: { label: "Only when needed", times: null },
};
export type Pattern = keyof typeof PATTERNS;
export const FOOD_LABEL: Record<FoodTiming, string> = { ANY: "Any time", BEFORE: "Before food", AFTER: "After food", WITH: "With food" };
export const TIMES_OF_DAY = ["morning", "afternoon", "evening", "night"] as const;
const WEEK = 168;

export const emptyLine = (over: Partial<MedicineLine> = {}): MedicineLine => ({
  itemId: "", medicineName: "", genericName: "", dose: "1", doseUnit: "", route: "", pattern: "TWICE", morning: "1", afternoon: "", evening: "", night: "1",
  everyHours: "", days: "5", food: "ANY", instructions: "", quantity: "", quantityTyped: false, overrideReason: "", acknowledged: false, ...over,
});

/**
 * Rows sent by a form as JSON in one field, because their number changes. Null when it is not a list
 * of rows. Only the shape is checked here; the service checks every value.
 */
export function readRows(typed: string): MedicineLine[] | null {
  let rows: unknown;
  try {
    rows = JSON.parse(typed);
  } catch {
    return null;
  }
  if (!Array.isArray(rows) || !rows.every((r) => r && typeof r === "object")) return null;
  const blank = emptyLine();
  return rows.map((row: Record<string, unknown>) => ({
    ...Object.fromEntries(Object.entries(blank).map(([name, value]) => [name, typeof row[name] === typeof value ? row[name] : typeof value === "string" ? "" : false])),
    ...(typeof row.copiedFrom === "string" ? { copiedFrom: row.copiedFrom } : {}),
  }) as MedicineLine);
}

/** The four amounts of a pattern for a dose, for filling the boxes. */
export function timesOf(pattern: Pattern, dose: string) {
  const times = PATTERNS[pattern].times;
  return Object.fromEntries(TIMES_OF_DAY.map((t, i) => [t, times?.[i] ? dose : ""])) as Record<(typeof TIMES_OF_DAY)[number], string>;
}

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
}

/** A positive amount with up to three decimals, or null. */
export const amount = (typed: string | undefined, max = 99_999): number | null => {
  const text = typed?.trim() ?? "";
  if (!/^\d{1,5}(\.\d{1,3})?$/.test(text)) return null;
  const n = Number(text);
  return n > 0 && n <= max ? n : null;
};

/** The typed row as a timing, or what is missing. */
export function readTiming(line: MedicineLine): { timing: Timing } | { problem: string } {
  const name = line.medicineName || "The medicine";
  if (!Object.hasOwn(PATTERNS, line.pattern)) return { problem: `${name}: choose how often.` };
  const doseQuantity = amount(line.dose);
  if (!doseQuantity) return { problem: `${name}: enter the dose as a number.` };
  if (!line.doseUnit.trim()) return { problem: `${name}: choose the dose unit.` };
  if (!line.route.trim()) return { problem: `${name}: choose the route.` };
  const whenNeeded = line.pattern === "NEEDED";
  const days = line.days.trim() ? amount(line.days, 365) : null;
  if ((line.days.trim() || !whenNeeded) && (!days || !Number.isInteger(days))) return { problem: `${name}: enter the number of days, 1 to 365.` };
  const timing: Timing = { doseQuantity, doseUnit: line.doseUnit.trim(), morning: null, afternoon: null, evening: null, night: null, everyHours: null, whenNeeded, days };
  if (line.pattern === "WEEKLY") return { timing: { ...timing, everyHours: WEEK } };
  if (line.pattern === "HOURS" || (whenNeeded && line.everyHours.trim())) {
    const hours = amount(line.everyHours, 720);
    if (!hours || !Number.isInteger(hours)) return { problem: `${name}: enter the hours between doses.` };
    return { timing: { ...timing, everyHours: hours } };
  }
  if (whenNeeded) return { timing };
  const given = line.pattern === "TIMES" ? line : timesOf(line.pattern, line.dose);
  for (const t of TIMES_OF_DAY) {
    if (!given[t].trim() || /^0+(\.0+)?$/.test(given[t].trim())) continue;
    const n = amount(given[t], 9_999);
    if (!n) return { problem: `${name}: the ${t} amount is not a number.` };
    timing[t] = n;
  }
  return TIMES_OF_DAY.some((t) => timing[t]) ? { timing } : { problem: `${name}: say when it is taken.` };
}

export function patternOf(t: Omit<Timing, "doseUnit" | "days">): Pattern {
  if (t.whenNeeded) return "NEEDED";
  if (t.everyHours) return t.everyHours === WEEK ? "WEEKLY" : "HOURS";
  const found = (Object.keys(PATTERNS) as Pattern[]).find((p) => PATTERNS[p].times?.every((on, i) => (t[TIMES_OF_DAY[i]] ?? 0) === (on ? t.doseQuantity : 0)));
  return found ?? "TIMES";
}

const thousandths = (n: number) => Math.round(n * 1000);
/** Units that are handed out one by one. */
const COUNTED = ["tablet", "capsule", "sachet", "patch", "suppository"];
/** Opened for one dose; what is left is thrown away. */
const SINGLE_USE = ["vial", "ampoule"];

/**
 * How many to hand out, in the unit the medicine is kept in. Null when it cannot be worked out, for
 * example drops from a bottle: then the doctor may type it.
 */
export function quantityFor(t: Timing, item?: { unit?: string | null; strength?: string | null }): number | null {
  if (t.whenNeeded || !t.days) return null;
  const doses = t.everyHours
    ? Array.from({ length: Math.ceil((t.days * 24) / t.everyHours) }, () => t.doseQuantity)
    : Array.from({ length: t.days }, () => TIMES_OF_DAY.flatMap((time) => t[time] ?? [])).flat();
  const unit = item?.unit?.toLowerCase();
  const dosedIn = t.doseUnit.toLowerCase();
  const total = doses.reduce((sum, d) => sum + thousandths(d), 0);
  if (unit ? unit === dosedIn : COUNTED.includes(dosedIn)) return Math.ceil(total / 1000);
  // "500 mg" in one tablet and a dose in mg.
  const holds = /^([\d.]+)\s*([a-z]+)$/i.exec(item?.strength?.trim() ?? "");
  if (!unit || !holds || holds[2].toLowerCase() !== dosedIn || !(Number(holds[1]) > 0)) return null;
  const size = thousandths(Number(holds[1]));
  return SINGLE_USE.includes(unit) ? doses.reduce((sum, d) => sum + Math.ceil(thousandths(d) / size), 0) : Math.ceil(total / size);
}

const plain = (n: number) => String(Number(n.toFixed(3)));

export const doseText = (t: Pick<Timing, "doseQuantity" | "doseUnit">) => `${plain(t.doseQuantity)} ${t.doseUnit}`;

/** "twice a day (1-0-0-1)" */
export function timingText(t: Omit<Timing, "days">): string {
  if (t.whenNeeded) return `when needed${t.everyHours ? `, at least ${t.everyHours} hours apart` : ""}`;
  if (t.everyHours) return t.everyHours === WEEK ? "once a week" : `every ${t.everyHours} hours`;
  const pattern = patternOf(t);
  const shown = TIMES_OF_DAY.map((time) => plain(t[time] ?? 0)).join("-");
  return pattern === "TIMES"
    ? TIMES_OF_DAY.flatMap((time) => (t[time] ? [`${time} ${plain(t[time]!)}`] : [])).join(", ")
    : `${PATTERNS[pattern].label.toLowerCase()} (${shown})`;
}

export type WarningKind = "ALLERGY" | "INTERACTION" | "DUPLICATE" | "HIGH_RISK" | "RESTRICTED";
/** BLOCK stops it; REASON needs one; CHECK needs a tick; NOTE is only shown. */
export type WarningWeight = "BLOCK" | "REASON" | "CHECK" | "NOTE";
export interface Warning {
  /** Which row, counted from 0. */
  line: number;
  kind: WarningKind;
  weight: WarningWeight;
  text: string;
}

/** What still stops these rows from being issued. */
export function unanswered(lines: Pick<MedicineLine, "overrideReason" | "acknowledged">[], warnings: Warning[]): Warning[] {
  return warnings.filter((w) => {
    const line = lines[w.line];
    return w.weight === "BLOCK" || (w.weight === "REASON" && !line?.overrideReason.trim()) || (w.weight === "CHECK" && !line?.acknowledged);
  });
}

/** Generic names in one medicine: "amoxicillin + clavulanic acid" holds two. */
export const genericParts = (generic: string) => generic.toLowerCase().split(/\s*(?:\+|\/|,|&|\band\b)\s*/).map((p) => p.trim()).filter(Boolean);

/** Whether an allergy and a medicine name the same substance, whole or as part of the other. */
export function sameSubstance(allergy: string, medicine: string): boolean {
  const [a, m] = [allergy.trim().toLowerCase(), medicine.trim().toLowerCase()];
  if (!a || !m) return false;
  if (a === m) return true;
  // Short words such as "ace" are inside too many names.
  return (a.length > 3 && m.includes(a)) || (m.length > 3 && a.includes(m));
}

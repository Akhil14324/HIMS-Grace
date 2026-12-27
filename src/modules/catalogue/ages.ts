/** Ages in days, as normal ranges store them. Pure. */
export const AGE_UNITS = { years: 365.25, months: 30.4375, days: 1 } as const;
export type AgeUnit = keyof typeof AGE_UNITS;
/** Older than anyone: the end of a range with no upper age. */
export const MAX_AGE_DAYS = 54_750;

/** Null when it is not an age. */
export function ageInDays(value: string, unit: string): number | null {
  const n = Number(value.trim());
  const size = AGE_UNITS[unit as AgeUnit];
  if (!value.trim() || !Number.isFinite(n) || n < 0 || !size) return null;
  return Math.min(Math.round(n * size), MAX_AGE_DAYS);
}

/** "2 years", "6 months" or "10 days", whichever is a whole number. */
export function ageText(days: number): string {
  for (const unit of ["years", "months"] as const) {
    const n = Math.round(days / AGE_UNITS[unit]);
    if (n > 0 && Math.round(n * AGE_UNITS[unit]) === days) return `${n} ${n === 1 ? unit.slice(0, -1) : unit}`;
  }
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** The last day is included, so the next range starts the day after. */
export const rangeText = (from: number, to: number) =>
  from === 0 && to >= MAX_AGE_DAYS ? "all ages" : to >= MAX_AGE_DAYS ? `${ageText(from)} and over` : from === 0 ? `under ${ageText(to + 1)}` : `${ageText(from)} to under ${ageText(to + 1)}`;

/**
 * Prices and fees are periods that may not overlap. Setting one from a moment ends the period in
 * force then, and lasts until the next one already planned. Pure.
 */
export interface Period {
  id: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

/** Ended before it began: withdrawn. The row stays for the history but never applies. */
export const isEmpty = (p: Period) => !!p.effectiveTo && p.effectiveTo <= p.effectiveFrom;

export function planChange<P extends Period>(rows: P[], from: Date): { current: P | null; until: Date | null } {
  const live = rows.filter((r) => !isEmpty(r));
  const current = live.find((r) => r.effectiveFrom <= from && (!r.effectiveTo || r.effectiveTo > from)) ?? null;
  const until = live.filter((r) => r.effectiveFrom > from).map((r) => r.effectiveFrom).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  return { current, until };
}

/** What is in force now, and the first change still to come. */
export function nowAndNext<P extends Period>(rows: P[], at = new Date()): { now: P | null; next: P | null } {
  const { current, until } = planChange(rows, at);
  return { now: current, next: until ? rows.find((r) => !isEmpty(r) && r.effectiveFrom.getTime() === until.getTime()) ?? null : null };
}

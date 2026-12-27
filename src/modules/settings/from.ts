/** When a change of a price or a rule starts. Pure. */
import { Invalid } from "@/modules/access/errors";
import { isDate, localParts, zonedTime } from "@/modules/appointments/policy";

/** The start of a chosen day in the hospital's time zone. Undefined means now: nothing chosen, or today. */
export function startingFrom(date: string, timezone: string, now = new Date()): Date | undefined {
  if (!date) return undefined;
  if (!isDate(date)) throw new Invalid("That date is not valid.");
  const today = localParts(now, timezone).date;
  if (date < today) throw new Invalid("Choose today or a later date.");
  return date === today ? undefined : zonedTime(date, 0, timezone);
}

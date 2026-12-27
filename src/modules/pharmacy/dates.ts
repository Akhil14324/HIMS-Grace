/** The dates of the register, from the address. Pure. */
import { addDays, isDate, localParts, zonedTime } from "@/modules/appointments/policy";

type Asked = Record<string, string | string[] | undefined>;
export function registerDates(asked: Asked, zone: string) {
  const { date } = localParts(new Date(), zone), one = (n: string) => (typeof asked[n] === "string" && isDate(asked[n]) ? asked[n] : null);
  const to = one("to") ?? date, from = one("from") ?? addDays(to, -30), schedule = asked.schedule === "X" ? "X" as const : "H1" as const;
  return { from, to, schedule, range: { schedule, from: zonedTime(from, 0, zone), to: zonedTime(addDays(to, 1), 0, zone) } };
}

/** Names and small rules of the staff module. Pure. */
import type { AttendanceStatus, Employment, LeaveStatus } from "@/generated/prisma/client";
import { addDays, clock } from "@/modules/appointments/policy";

export const EMPLOYMENT_LABEL: Record<Employment, string> = { PERMANENT: "Permanent", CONTRACT: "Contract", VISITING: "Visiting", TRAINEE: "Trainee" };
export const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = { PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent" };
export const LEAVE_LABEL: Record<LeaveStatus, string> = { REQUESTED: "Asked for", APPROVED: "Approved", REFUSED: "Refused", CANCELLED: "Cancelled" };
export const shiftTimes = (s: { startMinute: number; minutes: number }) => `${clock(s.startMinute)} to ${clock((s.startMinute + s.minutes) % 1440)}${s.startMinute + s.minutes > 1440 ? " next day" : ""}`;

/** The longest run of days in a row that holds `day`, among days already worked or planned. */
export function runAround(day: string, days: Set<string>): number {
  let run = 1;
  for (let d = addDays(day, -1); days.has(d); d = addDays(d, -1)) run++;
  for (let d = addDays(day, 1); days.has(d); d = addDays(d, 1)) run++;
  return run;
}

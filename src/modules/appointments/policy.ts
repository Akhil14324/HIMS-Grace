/** Times, free slots and status changes. Pure. */
import type { AppointmentStatus } from "@/generated/prisma/client";

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  BOOKED: "Scheduled", CONFIRMED: "Confirmed", CHECKED_IN: "Checked in", IN_PROGRESS: "In progress",
  COMPLETED: "Completed", CANCELLED: "Cancelled", NO_SHOW: "No-show",
};
/** Statuses that hold a doctor's and a patient's time. */
export const OCCUPYING: AppointmentStatus[] = ["BOOKED", "CONFIRMED", "CHECKED_IN", "IN_PROGRESS"];
/** Not yet arrived: may still be moved, cancelled, checked in or marked as missed. */
export const UPCOMING: AppointmentStatus[] = ["BOOKED", "CONFIRMED"];

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** How far ahead an appointment may be booked. */
export const BOOKING_DAYS_AHEAD = 180;

export const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The Monday on or before the date. */
export const weekStart = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));

/** The calendar date and time of day that a moment shows in a time zone. */
export function localParts(at: Date, timeZone: string): { date: string; minute: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The moment at which a time zone shows that date and time of day. */
export function zonedTime(date: string, minute: number, timeZone: string): Date {
  const wanted = Date.parse(`${date}T00:00:00Z`) + minute * 60_000;
  let at = wanted;
  // Twice, so that a change of offset between the guess and the answer is corrected.
  for (let i = 0; i < 2; i++) {
    const shown = localParts(new Date(at), timeZone);
    at += wanted - (Date.parse(`${shown.date}T00:00:00Z`) + shown.minute * 60_000);
  }
  return new Date(at);
}

export const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** "09:30" as minutes after midnight, or null. */
export function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export const timeIn = (at: Date, timeZone: string) => clock(localParts(at, timeZone).minute);
export const dateTimeIn = (at: Date, timeZone: string) =>
  at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone });

export interface Session {
  startMinute: number;
  endMinute: number;
  breakStartMinute: number | null;
  breakEndMinute: number | null;
  slotMinutes: number;
}

export interface Period {
  startsAt: Date;
  endsAt: Date;
}

export interface Slot {
  /** Time of day in the branch, "09:30". */
  time: string;
  start: Date;
  end: Date;
}

const overlaps = (a: Period, b: Period) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;

/** The times on one date that can still be booked. `busy` holds leave and other appointments. */
export function freeSlots(input: { date: string; timeZone: string; sessions: Session[]; busy: Period[]; now: Date }): Slot[] {
  const slots: Slot[] = [];
  for (const s of input.sessions) {
    for (let minute = s.startMinute; minute + s.slotMinutes <= s.endMinute; minute += s.slotMinutes) {
      const end = minute + s.slotMinutes;
      if (s.breakStartMinute !== null && s.breakEndMinute !== null && minute < s.breakEndMinute && end > s.breakStartMinute) continue;
      const period = { startsAt: zonedTime(input.date, minute, input.timeZone), endsAt: zonedTime(input.date, end, input.timeZone) };
      if (period.startsAt <= input.now || input.busy.some((b) => overlaps(period, b))) continue;
      slots.push({ time: clock(minute), start: period.startsAt, end: period.endsAt });
    }
  }
  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Bed days, bed states and the words shown for them. Pure. */
import type { AdmissionKind, AdmissionStatus, BedState, BillHeading } from "@/generated/prisma/client";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";

export const KIND_LABEL: Record<AdmissionKind, string> = { PLANNED: "Planned", EMERGENCY: "Emergency", DAY_CARE: "Day care" };
export const ADMISSION_LABEL: Record<AdmissionStatus, string> = { ADMITTED: "Admitted", DISCHARGED: "Discharged", CANCELLED: "Cancelled" };
export const RELATIONS = ["Spouse", "Parent", "Son or daughter", "Brother or sister", "Other relative", "Friend", "Other"];
export const HEADING_LABEL: Record<BillHeading, string> = {
  ADMISSION: "Admission", BED: "Bed and nursing", CONSULTATION: "Doctor's visits", CROSS_CONSULTATION: "Visiting specialists", INVESTIGATION: "Tests and scans",
  SERVICE: "Services", PHARMACY: "Medicines", CONSUMABLE: "Consumables", SURGERY: "Surgery", PACKAGE: "Packages", OTHER: "Other",
};

/** What a bed is right now. Only the last three are stored; the others follow from stays and reservations. */
export type Standing = "VACANT" | "OCCUPIED" | "DISCHARGE_PLANNED" | "RESERVED" | "CLEANING" | "OUT_OF_USE";
export const STANDINGS: Standing[] = ["VACANT", "OCCUPIED", "DISCHARGE_PLANNED", "RESERVED", "CLEANING", "OUT_OF_USE"];
export const STANDING_LABEL: Record<Standing, string> = {
  VACANT: "Vacant", OCCUPIED: "Occupied", DISCHARGE_PLANNED: "Discharge planned", RESERVED: "Reserved", CLEANING: "Being cleaned", OUT_OF_USE: "Out of use",
};

/** A reservation without an end lasts until someone lifts it. */
export const isReserved = (bed: { reservedForId: string | null; reservedUntil: Date | null }, now: Date) =>
  !!bed.reservedForId && (!bed.reservedUntil || bed.reservedUntil > now);

export function standingOf(
  bed: { state: BedState; reservedForId: string | null; reservedUntil: Date | null }, stay: { dischargeDecidedAt: Date | null } | null, now: Date,
): Standing {
  if (stay) return stay.dischargeDecidedAt ? "DISCHARGE_PLANNED" : "OCCUPIED";
  if (bed.state !== "READY") return bed.state;
  return isReserved(bed, now) ? "RESERVED" : "VACANT";
}

const DAY = 86_400_000;
/** 1 on the first day, 2 after 24 hours. */
export const dayNumber = (admittedAt: Date, at: Date) => Math.max(0, Math.floor((at.getTime() - admittedAt.getTime()) / DAY)) + 1;

export interface DayRule {
  rule: string;
  /** For FIXED_TIME: minutes after midnight at which a bed day starts. */
  startsAt: number;
  timeZone: string;
}

/**
 * The bed days begun before a moment. The first starts with the admission; each one begun counts in
 * full, and one that would only begin at that very moment does not. The bed held when a day starts
 * pays for it, so moving during a day changes nothing for that day.
 */
export function bedDays(admittedAt: Date, upTo: Date, { rule, startsAt, timeZone }: DayRule): { number: number; start: Date }[] {
  if (upTo < admittedAt) return [];
  const starts = [admittedAt];
  if (rule === "FIXED_TIME") {
    let { date } = localParts(admittedAt, timeZone);
    for (;;) {
      const next = zonedTime(date, startsAt, timeZone);
      if (next >= upTo) break;
      if (next > admittedAt) starts.push(next);
      date = addDays(date, 1);
    }
  } else {
    for (let at = admittedAt.getTime() + DAY; at < upTo.getTime(); at += DAY) starts.push(new Date(at));
  }
  return starts.map((start, i) => ({ number: i + 1, start }));
}

export function daysLabel(days: number | null) {
  return days ? `${days} ${days === 1 ? "day" : "days"}` : "not said";
}

/** "2 h 15 min" since a moment. */
export function waited(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

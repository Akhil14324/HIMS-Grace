/**
 * Readings during anaesthesia. To be replaced by `recordVitals` of src/modules/vitals once that is
 * merged: same shape, with `surgeryBookingId`. Nothing else in theatre writes vital_reading.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";

/** [label, lowest, highest, decimals]. The limits refuse a slip of the finger, not an ill patient. */
export const VITALS = {
  systolic: ["Systolic", 20, 350, 0], diastolic: ["Diastolic", 10, 250, 0], pulse: ["Heart rate", 0, 350, 0], respiratoryRate: ["Breaths per minute", 0, 150, 0],
  temperatureC: ["Temperature °C", 20, 46, 1], spo2: ["SpO2 %", 0, 100, 0], etco2: ["Exhaled CO2 mmHg", 0, 150, 0],
} as const satisfies Record<string, readonly [string, number, number, number]>;
export type VitalName = keyof typeof VITALS;

export interface VitalsInput {
  place: { patientId: string; visitId: string; admissionId?: string | null; surgeryBookingId?: string | null };
  values: Partial<Record<VitalName, string>>;
  cardiacRhythm?: string;
  note?: string;
}

export async function recordVitals(tx: Prisma.TransactionClient, actor: Actor, input: VitalsInput) {
  const values: Partial<Record<VitalName, number>> = {};
  for (const [name, [label, low, high, decimals]] of Object.entries(VITALS) as [VitalName, readonly [string, number, number, number]][]) {
    const typed = input.values[name]?.trim();
    if (!typed) continue;
    const value = Number(typed);
    if (!Number.isFinite(value) || value < low || value > high || Number(value.toFixed(decimals)) !== value) throw new Invalid(`${label}: enter a number from ${low} to ${high}.`);
    values[name] = value;
  }
  const cardiacRhythm = input.cardiacRhythm?.trim().slice(0, 80) || null;
  if (!Object.keys(values).length && !cardiacRhythm) throw new Invalid("Enter at least one reading.");
  if ((values.systolic === undefined) !== (values.diastolic === undefined)) throw new Invalid("Enter both numbers of the blood pressure.");
  if (values.systolic !== undefined && values.systolic <= values.diastolic!) throw new Invalid("The first number of the blood pressure is the higher one.");
  return tx.vitalReading.create({ data: { ...input.place, ...values, cardiacRhythm, note: input.note?.trim().slice(0, 300) || null, recordedById: actor.userId } });
}

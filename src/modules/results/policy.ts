/** What a signed laboratory or radiology report holds. Pure. */
import type { ResultFlag } from "@/generated/prisma/client";

export interface Signer { name: string; qualification: string | null; registrationNumber: string | null; signatureId?: string | null }

export interface LabLine {
  parameterId: string;
  name: string;
  unit: string | null;
  value: string;
  second: string | null;
  range: string;
  flag: ResultFlag | null;
  comment: string | null;
}

/** Kept whole in the report, so that a later change of a test's setup changes no earlier report. */
export interface LabContent {
  test: string;
  outsideLab: string | null;
  sampleNumber: string;
  sampleType: string;
  collectedAt: string;
  receivedAt: string | null;
  age: string;
  method: string | null;
  comment: string | null;
  lines: LabLine[];
  /** Since when the report has held these critical values. Somebody must be told after this. */
  criticalAt: string | null;
  signer?: Signer;
}

export interface RadiologyContent {
  test: string;
  studyNumber: string;
  performedAt: string;
  age: string;
  history: string;
  technique: string;
  findings: string;
  impression: string;
  /** Since when the finding has been marked urgent. */
  urgentAt: string | null;
  signer?: Signer;
}

export const FLAG: Record<ResultFlag, string> = {
  NORMAL: "Normal", LOW: "Low", HIGH: "High", CRITICAL_LOW: "Critical low", CRITICAL_HIGH: "Critical high", ABNORMAL: "Abnormal",
};

/** Age in words on a calendar date ("2026-12-27"): days for a newborn, months under two years, then years. */
export function ageText(dateOfBirth: Date | null, onDate: string): string {
  if (!dateOfBirth) return "age unknown";
  const on = new Date(`${onDate}T00:00:00Z`);
  const days = Math.floor((on.getTime() - dateOfBirth.getTime()) / 86_400_000);
  if (days < 60) return `${days} day${days === 1 ? "" : "s"}`;
  const months = (on.getUTCFullYear() - dateOfBirth.getUTCFullYear()) * 12 + on.getUTCMonth() - dateOfBirth.getUTCMonth() - (on.getUTCDate() < dateOfBirth.getUTCDate() ? 1 : 0);
  return months < 24 ? `${months} months` : `${Math.floor(months / 12)} years`;
}

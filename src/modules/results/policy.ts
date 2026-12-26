/** What a signed laboratory or radiology report holds. Pure. */
import type { ResultFlag } from "@/generated/prisma/client";

export interface Signer { name: string; qualification: string | null; registrationNumber: string | null }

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

/** Age in words on a day: days for a newborn, months for an infant, then years. */
export function ageText(days: number | null): string {
  if (days === null) return "age unknown";
  if (days < 60) return `${days} day${days === 1 ? "" : "s"}`;
  if (days < 730) return `${Math.floor(days / 30.44)} months`;
  return `${Math.floor(days / 365.25)} years`;
}

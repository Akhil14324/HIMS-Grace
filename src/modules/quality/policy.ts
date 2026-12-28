/** Names of the quality module. Pure. */
import type { ExposureKind, InfectionKind } from "@/generated/prisma/client";

export const INFECTION_LABEL: Record<InfectionKind, string> = {
  SURGICAL_SITE: "Surgical site", URINARY_CATHETER: "Urinary catheter", CENTRAL_LINE: "Central line", VENTILATOR: "Ventilator", OTHER_HOSPITAL: "Other, caught in hospital", COMMUNITY: "Brought from outside",
};
export const EXPOSURE_LABEL: Record<ExposureKind, string> = { NEEDLE_STICK: "Needle or sharp", SPLASH: "Splash", INHALATION: "Breathed in", CONTACT: "Skin contact", OTHER: "Other" };
export const ANSWER_LABEL = { YES: "Yes", NO: "No", NA: "Not applicable" } as const;
export type Answer = keyof typeof ANSWER_LABEL;
export const percent = (passed: number, asked: number) => (asked ? Math.round((passed / asked) * 100) : null);

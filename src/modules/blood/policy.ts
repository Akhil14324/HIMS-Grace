/**
 * Blood groups and which blood may go to whom. Pure. The rules are the usual ones of transfusion practice;
 * a senior doctor must check them before real use.
 */
import type { BloodComponent, BloodGroup, BloodRequestStatus, BloodUnitStatus } from "@/generated/prisma/client";

export const GROUP_LABEL: Record<BloodGroup, string> = {
  A_POS: "A positive", A_NEG: "A negative", B_POS: "B positive", B_NEG: "B negative", AB_POS: "AB positive", AB_NEG: "AB negative", O_POS: "O positive", O_NEG: "O negative",
};
export const COMPONENT_LABEL: Record<BloodComponent, string> = {
  WHOLE_BLOOD: "Whole blood", RED_CELLS: "Red cells", PLATELETS: "Platelets", PLASMA: "Plasma", CRYOPRECIPITATE: "Cryoprecipitate",
};
export const UNIT_LABEL: Record<BloodUnitStatus, string> = { AVAILABLE: "In stock", RESERVED: "Kept for a patient", ISSUED: "Given out", TRANSFUSED: "Transfused", DISCARDED: "Discarded" };
export const REQUEST_LABEL: Record<BloodRequestStatus, string> = { REQUESTED: "Open", DONE: "Done", CANCELLED: "Cancelled" };

/** These carry red cells, so they are matched against the patient's blood first. */
export const needsMatch = (component: BloodComponent) => component === "RED_CELLS" || component === "WHOLE_BLOOD";

const split = (group: BloodGroup) => ({ abo: group.split("_")[0].replace("O", ""), positive: group.endsWith("POS") });
const within = (some: string, all: string) => [...some].every((c) => all.includes(c));

export type Verdict = "FITS" | "REASON" | "NEVER";
/** NEVER cannot be overruled by anyone. Without a tested patient group only what suits everybody fits. */
export function suits(component: BloodComponent, unit: BloodGroup, patient: BloodGroup | null): Verdict {
  const u = split(unit);
  if (!patient) {
    if (component === "RED_CELLS") return u.abo ? "NEVER" : u.positive ? "REASON" : "FITS";
    if (component === "WHOLE_BLOOD") return "NEVER";
    return u.abo === "AB" ? "FITS" : component === "PLASMA" ? "NEVER" : "REASON";
  }
  const p = split(patient);
  if (needsMatch(component)) {
    if (component === "WHOLE_BLOOD" ? u.abo !== p.abo : !within(u.abo, p.abo)) return "NEVER";
    return u.positive && !p.positive ? "REASON" : "FITS";
  }
  // Plasma carries antibodies against what the donor lacks.
  if (within(p.abo, u.abo)) return "FITS";
  return component === "PLASMA" ? "NEVER" : "REASON";
}

export const serviceCode = (component: BloodComponent) => `BLOOD-${component.replaceAll("_", "-")}`.slice(0, 20);

/** Words shown for visits and encounters. Pure. */
import type { EncounterStatus, VisitStatus, VisitType } from "@/generated/prisma/client";

export const VISIT_TYPE_LABEL: Record<VisitType, string> = { OUTPATIENT: "Outpatient", INPATIENT: "Inpatient", EMERGENCY: "Emergency" };
export const VISIT_STATUS_LABEL: Record<VisitStatus, string> = { OPEN: "Open", CLOSED: "Completed", CANCELLED: "Cancelled" };
export const ENCOUNTER_LABEL: Record<EncounterStatus, string> = {
  PLANNED: "Planned", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled",
};

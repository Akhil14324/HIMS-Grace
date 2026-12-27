/**
 * The tabs of an in-patient's page. To add one (nursing, medicines, theatre, discharge), write a
 * component that takes { actor, admission } and add a line here. It checks its own permissions; `shown`
 * only hides the tab.
 */
import type { ReactNode } from "react";

import { permits, type Actor } from "@/modules/access/service";
import { DischargeTab } from "@/modules/discharge/components/discharge-tab";
import { MedicinesTab } from "@/modules/nursing/components/medicines-tab";
import { NursingTab } from "@/modules/nursing/components/nursing-tab";
import { TheatreTab } from "@/modules/theatre/components/theatre-tab";
import { mayOpenTheatre } from "@/modules/theatre/service";

import type { AdmissionDetail } from "../service";
import { RunningBill } from "./bill";
import { DoctorVisits, Orders } from "./orders";
import { Overview } from "./overview";

export interface TabProps { actor: Actor; admission: AdmissionDetail }

const clinical = (actor: Actor) => permits(actor, "clinical-history", "read");

export const TABS: { key: string; label: string; shown?: (actor: Actor) => boolean; Tab: (props: TabProps) => ReactNode | Promise<ReactNode> }[] = [
  { key: "", label: "Overview", Tab: Overview },
  { key: "nursing", label: "Nursing", shown: clinical, Tab: ({ actor, admission }) => <NursingTab actor={actor} admissionId={admission.id} /> },
  { key: "medicines", label: "Medicines", shown: clinical, Tab: ({ actor, admission }) => <MedicinesTab actor={actor} admissionId={admission.id} /> },
  { key: "orders", label: "Orders and services", Tab: Orders },
  { key: "visits", label: "Doctor's visits", Tab: DoctorVisits },
  { key: "theatre", label: "Surgery", shown: mayOpenTheatre, Tab: TheatreTab },
  { key: "bill", label: "Running bill", Tab: RunningBill },
  { key: "discharge", label: "Discharge", Tab: ({ actor, admission }) => <DischargeTab actor={actor} admissionId={admission.id} /> },
];

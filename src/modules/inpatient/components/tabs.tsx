/**
 * The tabs of an in-patient's page. To add one (nursing, medicines, theatre, discharge), write a
 * component that takes { actor, admission } and add a line here. It checks its own permissions; `shown`
 * only hides the tab.
 */
import type { ReactNode } from "react";

import type { Actor } from "@/modules/access/service";
import { TheatreTab } from "@/modules/theatre/components/theatre-tab";
import { mayOpenTheatre } from "@/modules/theatre/service";

import type { AdmissionDetail } from "../service";
import { RunningBill } from "./bill";
import { DoctorVisits, Orders } from "./orders";
import { Overview } from "./overview";

export interface TabProps { actor: Actor; admission: AdmissionDetail }

export const TABS: { key: string; label: string; shown?: (actor: Actor) => boolean; Tab: (props: TabProps) => ReactNode | Promise<ReactNode> }[] = [
  { key: "", label: "Overview", Tab: Overview },
  { key: "orders", label: "Orders and services", Tab: Orders },
  { key: "visits", label: "Doctor's visits", Tab: DoctorVisits },
  { key: "theatre", label: "Surgery", shown: mayOpenTheatre, Tab: TheatreTab },
  { key: "bill", label: "Running bill", Tab: RunningBill },
];

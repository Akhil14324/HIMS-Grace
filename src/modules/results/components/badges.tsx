/** Status and flags as a word with an icon and a colour, so that colour is never the only sign. */
import { AlertTriangle, ArrowDown, ArrowUp, Ban, Check, CheckCheck, CircleDashed, ClipboardList, FlaskConical, Hourglass, Inbox, CalendarClock, ScanLine } from "lucide-react";

import type { Priority, ResultFlag } from "@/generated/prisma/client";
import { Badge } from "@/components/ui/badge";
import { LAB_STATES, type LabState } from "@/modules/laboratory/policy";
import { SCAN_STATES, type ScanState } from "@/modules/radiology/policy";

import { FLAG } from "../policy";

const TONE = {
  wait: "border-amber-600/40 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  work: "border-sky-600/40 bg-sky-50 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  done: "border-emerald-600/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  off: "text-muted-foreground",
  bad: "border-red-600/50 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200",
};

const STATES: Record<LabState | ScanState, [keyof typeof TONE, typeof Check]> = {
  TO_COLLECT: ["wait", FlaskConical], COLLECTED: ["work", Hourglass], RECEIVED: ["work", Inbox], ENTERED: ["work", ClipboardList],
  TO_BOOK: ["wait", CircleDashed], BOOKED: ["wait", CalendarClock], UNDER_WAY: ["work", ScanLine], DONE: ["work", Check], REPORTED: ["work", ClipboardList],
  SIGNED: ["done", CheckCheck], CLOSED: ["off", Ban],
};

export function StateBadge({ state }: { state: LabState | ScanState }) {
  const [tone, Icon] = STATES[state];
  return <Badge variant="outline" className={TONE[tone]}><Icon aria-hidden /> {{ ...LAB_STATES, ...SCAN_STATES }[state]}</Badge>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return priority === "ROUTINE" ? null : <Badge variant="outline" className={TONE.bad}><AlertTriangle aria-hidden /> {priority === "URGENT" ? "Urgent" : "Emergency"}</Badge>;
}

export function FlagBadge({ flag }: { flag: ResultFlag | null }) {
  if (!flag) return null;
  if (flag === "NORMAL") return <span className="text-xs text-muted-foreground">Normal</span>;
  const critical = flag.startsWith("CRITICAL");
  const Icon = critical ? AlertTriangle : flag === "LOW" ? ArrowDown : flag === "HIGH" ? ArrowUp : AlertTriangle;
  return <Badge variant="outline" className={critical ? `${TONE.bad} font-semibold` : TONE.wait}><Icon aria-hidden /> {FLAG[flag]}</Badge>;
}

export const Due = () => <Badge variant="outline" className={TONE.bad}><Ban aria-hidden /> Payment due</Badge>;

import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { timeIn } from "@/modules/appointments/policy";
import { ENCOUNTER_LABEL } from "@/modules/care/policy";
import { queueStep } from "@/modules/queue/actions";
import { PRIORITY_LABEL, QUEUE_LABEL, token, waitedMinutes } from "@/modules/queue/policy";

import { startConsultation } from "../actions";
import type { DayRow } from "../day";
import { CONSULTATION_LABEL } from "../policy";

// In a narrow space each patient is a block, so that the buttons never need scrolling to.
const block = "@max-3xl:block";
const cell = "whitespace-normal align-top @max-3xl:block @max-3xl:p-1";

export function DayTable({ rows, zone, done, mayStart, mayCall }: { rows: DayRow[]; zone: string; done: boolean; mayStart: boolean; mayCall: boolean }) {
  const now = new Date();
  return (
    <div className="@container">
      <Table role="table" aria-label="Today's patients" className={block}>
        <TableHeader className="@max-3xl:hidden">
          <TableRow><TableHead>Token</TableHead><TableHead>Patient</TableHead><TableHead>{done ? "Seen" : "Waiting"}</TableHead><TableHead>Ready</TableHead><TableHead>Status</TableHead><TableHead>Next</TableHead></TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className={block}>
          {rows.map((r) => {
            const waiting = r.status === "PLANNED";
            const theirs = !!r.providerId && !r.mine;
            return (
              <TableRow role="row" key={r.id} className="@max-3xl:block @max-3xl:py-2">
                <TableCell role="cell" className={`${cell} font-mono font-medium`}>{r.place ? token(r.place) : "No token"}</TableCell>
                <TableCell role="cell" className={cell}>
                  <Link className="font-medium underline" href={`/opd/encounters/${r.id}`}>{r.patient.name}</Link>
                  <span className="block text-muted-foreground">{r.patient.age}, {r.patient.sex} · {r.patient.uhid}</span>
                  {r.reason && <span className="block">{r.reason}</span>}
                </TableCell>
                <TableCell role="cell" className={cell}>
                  {done ? `${timeIn(r.startedAt, zone)} to ${timeIn(r.endedAt!, zone)}` : waiting ? `${waitedMinutes(r.createdAt, now)} min` : `Since ${timeIn(r.startedAt, zone)}`}
                  <span className="block text-muted-foreground">{waiting && `Came at ${timeIn(r.createdAt, zone)}`}{r.consultationKind && ` ${CONSULTATION_LABEL[r.consultationKind]}`}</span>
                  {r.place && r.place.priority !== "ROUTINE" && <Badge variant="destructive">{PRIORITY_LABEL[r.place.priority]}</Badge>}
                  {r.emergency && <Badge variant="destructive">Emergency visit</Badge>}
                </TableCell>
                <TableCell role="cell" className={cell}>
                  <span className="block">{r.vitals ? "Vitals taken" : "No vitals"}</span>
                  {r.asked > 0 && <span className="block">Results {r.reported} of {r.asked}</span>}
                </TableCell>
                <TableCell role="cell" className={cell}>
                  <Badge variant="secondary">{waiting && r.place ? QUEUE_LABEL[r.place.status] : ENCOUNTER_LABEL[r.status]}</Badge>
                  <span className="block text-muted-foreground">{r.provider?.name ?? "Any doctor"}</span>
                  <span className="block text-xs text-muted-foreground">{r.department.name}</span>
                </TableCell>
                <TableCell role="cell" className={cell}>
                  <div className="flex flex-wrap gap-1">
                    {waiting && mayCall && r.place && (r.place.status === "WAITING" || r.place.status === "CALLED") && (
                      <ActionForm key={r.place.version} action={queueStep} hidden={{ id: r.place.id, step: r.place.status === "WAITING" ? "call" : "recall", version: r.place.version }} submit={r.place.status === "WAITING" ? "Call" : "Call again"} variant="outline" />
                    )}
                    {r.paymentDue && <Badge variant="destructive">Payment due</Badge>}
                    {waiting && mayStart && !theirs && !r.paymentDue && <ActionForm action={startConsultation} hidden={{ encounterId: r.id }} submit="Start consultation" />}
                    {!waiting && !done && r.mine && <Link className="text-sm underline" href={`/opd/encounters/${r.id}`}>Continue</Link>}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
          {!rows.length && <TableRow role="row" className={block}><TableCell role="cell" colSpan={6} className={`${block} text-muted-foreground`}>{done ? "Nobody has been completed today." : "Nobody is waiting."}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
  );
}

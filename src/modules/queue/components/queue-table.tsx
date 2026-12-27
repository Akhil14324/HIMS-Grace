import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits, type Actor } from "@/modules/access/service";
import { timeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { ACTIVE, actionsFor, PRIORITY_LABEL, QUEUE_LABEL, step, token, waitedMinutes } from "../policy";
import type { listQueue } from "../service";

/** A column name shown beside the value once the headings are gone. */
const Name = ({ children }: { children: string }) => <span className="text-muted-foreground @4xl:hidden">{children} </span>;

// In a narrow space each place is a block, so that its status and buttons never need scrolling to.
// The roles keep it a table for screen readers once the CSS display changes.
const stack = "@max-4xl:block";
const rowStack = "@max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-3 @max-4xl:py-2";
const cell = "@max-4xl:p-1";
// Names and buttons wrap, so that the table also fits beside the sidebar on a desktop.
const wide = `${cell} whitespace-normal @max-4xl:w-full`;

export function QueueTable({ actor, rows }: { actor: Actor; rows: Awaited<ReturnType<typeof listQueue>> }) {
  const mayMove = permits(actor, "queue", "update");
  const mayRank = permits(actor, "encounter", "update");
  const mayOpen = permits(actor, "encounter", "read");
  const now = new Date();
  return (
    <div className="@container">
    <Table role="table" aria-label="Queue" className={stack}>
      <TableHeader className="@max-4xl:hidden">
        <TableRow>
          <TableHead>Token</TableHead>
          <TableHead>Patient</TableHead>
          <TableHead>Department</TableHead>
          <TableHead>Doctor</TableHead>
          <TableHead>Arrived</TableHead>
          <TableHead>Waited</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className={stack}>
        {rows.map((r) => (
          <TableRow role="row" key={r.id} className={rowStack}>
            <TableCell role="cell" className={`${cell} font-mono font-medium`}>{token(r)}</TableCell>
            <TableCell role="cell" className={wide}>
              {r.patient ? (
                <Link className="underline" href={`/patients/${r.patient.id}?tab=visits`}>{r.patient.name} · {r.patient.uhid}</Link>
              ) : "Patient not open to your role"}
            </TableCell>
            <TableCell role="cell" className={`${cell} whitespace-normal`}>{r.department.name}</TableCell>
            <TableCell role="cell" className={`${cell} whitespace-normal`}><Name>Doctor</Name>{r.provider?.name ?? "Any"}</TableCell>
            <TableCell role="cell" className={cell}><Name>Arrived</Name>{timeIn(r.createdAt, r.department.branch.timezone)}</TableCell>
            {/* The wait ends when the patient is completed or leaves. */}
            <TableCell role="cell" className={cell}><Name>Waited</Name>{waitedMinutes(r.createdAt, r.completedAt ?? now)} min</TableCell>
            <TableCell role="cell" className={cell}>
              <Badge variant={r.priority === "EMERGENCY" ? "destructive" : "outline"}>{PRIORITY_LABEL[r.priority]}</Badge>
              {mayRank && ACTIVE.includes(r.status) && (
                <ActionForm key={r.version} action={actions.setPriority} hidden={{ id: r.id, version: r.version }} submit="Set" variant="outline" className="mt-1 flex flex-wrap items-end gap-1">
                  <select aria-label={`Priority for ${token(r)}`} name="priority" defaultValue={r.priority} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                    {Object.entries(PRIORITY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </ActionForm>
              )}
            </TableCell>
            <TableCell role="cell" className={cell}><Badge variant="secondary">{QUEUE_LABEL[r.status]}</Badge>{r.paymentDue && <Badge variant="outline" className="ml-1">Payment due</Badge>}</TableCell>
            <TableCell role="cell" className={wide}>
              <div className="flex flex-wrap items-center gap-1">
                {mayMove && actionsFor(r.status).map((a) => (
                  <ActionForm key={`${a}${r.version}`} action={actions.queueStep} hidden={{ id: r.id, step: a, version: r.version }} submit={step(a)!.label} variant="outline">
                    {a === "cancel" && (
                      <input name="reason" required maxLength={300} aria-label={`Reason for cancelling ${token(r)}`} placeholder="Reason to cancel" className="h-8 w-36 rounded-md border border-input bg-background px-2 text-sm" />
                    )}
                  </ActionForm>
                ))}
                {mayOpen && r.encounterId && <Link className="text-sm underline" href={`/opd/encounters/${r.encounterId}`}>Encounter</Link>}
              </div>
            </TableCell>
          </TableRow>
        ))}
        {!rows.length && <TableRow role="row" className={stack}><TableCell role="cell" colSpan={9} className={`${stack} text-muted-foreground`}>Nobody in the queue.</TableCell></TableRow>}
      </TableBody>
    </Table>
    </div>
  );
}

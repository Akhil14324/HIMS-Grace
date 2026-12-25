import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits, type Actor } from "@/modules/access/service";
import { timeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { ACTIVE, actionsFor, PRIORITY_LABEL, QUEUE_LABEL, step, token, waitedMinutes } from "../policy";
import type { listQueue } from "../service";

export function QueueTable({ actor, rows }: { actor: Actor; rows: Awaited<ReturnType<typeof listQueue>> }) {
  const mayMove = permits(actor, "visit", "update");
  const mayRank = permits(actor, "encounter", "update");
  const mayOpen = permits(actor, "encounter", "read");
  const now = new Date();
  return (
    <Table aria-label="Queue">
      <TableHeader>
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
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell className="font-mono font-medium">{token(r)}</TableCell>
            <TableCell>
              {r.patient ? (
                <Link className="underline" href={`/patients/${r.patient.id}?tab=visits`}>{r.patient.name} · {r.patient.uhid}</Link>
              ) : "Patient not open to your role"}
            </TableCell>
            <TableCell>{r.department.name}</TableCell>
            <TableCell>{r.provider?.name ?? "Any"}</TableCell>
            <TableCell>{timeIn(r.createdAt, r.department.branch.timezone)}</TableCell>
            {/* The wait ends when the patient is completed or leaves. */}
            <TableCell>{waitedMinutes(r.createdAt, r.completedAt ?? now)} min</TableCell>
            <TableCell>
              <Badge variant={r.priority === "EMERGENCY" ? "destructive" : "outline"}>{PRIORITY_LABEL[r.priority]}</Badge>
              {mayRank && ACTIVE.includes(r.status) && (
                <ActionForm key={r.version} action={actions.setPriority} hidden={{ id: r.id, version: r.version }} submit="Set" variant="outline" className="mt-1 flex flex-wrap items-end gap-1">
                  <select aria-label={`Priority for ${token(r)}`} name="priority" defaultValue={r.priority} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                    {Object.entries(PRIORITY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </ActionForm>
              )}
            </TableCell>
            <TableCell><Badge variant="secondary">{QUEUE_LABEL[r.status]}</Badge></TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1">
                {mayMove && actionsFor(r.status).map((a) => (
                  <ActionForm key={`${a}${r.version}`} action={actions.queueStep} hidden={{ id: r.id, step: a, version: r.version }} submit={step(a)!.label} variant="outline" />
                ))}
                {mayOpen && r.encounterId && <Link className="text-sm underline" href={`/opd/encounters/${r.encounterId}`}>Encounter</Link>}
              </div>
            </TableCell>
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={9} className="text-muted-foreground">Nobody in the queue.</TableCell></TableRow>}
      </TableBody>
    </Table>
  );
}

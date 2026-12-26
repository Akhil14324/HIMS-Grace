/** A list of service requests and their tasks, with the buttons this person may use. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { dateTimeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { pendingOnLabel, REQUEST_LABEL, TASK_LABEL, type Step } from "../policy";
import type { RequestView, TaskView } from "../service";

const BUTTON: Record<Step, string> = {
  accept: "Accept", reject: "Refuse", start: "Start", hold: "Put on hold", resume: "Resume", complete: "Complete", cancel: "Cancel task",
};
const REASON: Partial<Record<Step, string>> = { reject: "Reason for refusing", hold: "Reason for holding", cancel: "Reason for cancelling" };

function TaskRow({ task, zone }: { task: TaskView; zone: string }) {
  const hidden = { id: task.id, version: task.version };
  return (
    <li className="flex flex-col gap-2 py-3" aria-label={`Task ${task.number}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono">{task.number}</span>
        <span className="font-medium">{task.service.name}</span>
        <span className="text-muted-foreground">for {task.destinationDepartment.name}</span>
        <Badge variant="secondary">{TASK_LABEL[task.status]}</Badge>
        {task.overdue && <Badge variant="destructive">Overdue</Badge>}
        {task.screen && <Link className="underline" href={task.screen}>Open the order</Link>}
      </div>
      <div className="text-muted-foreground">
        Assigned to: {task.assignedUser?.name ?? "no one yet"} · Pending on: {pendingOnLabel(task)}
      </div>
      <div className="text-muted-foreground">
        Sent {dateTimeIn(task.createdAt, zone)} · {task.dueAt ? `Due ${dateTimeIn(task.dueAt, zone)}` : "No due time"}
        {task.acceptedAt && ` · Accepted ${dateTimeIn(task.acceptedAt, zone)}`}
        {task.completedAt && ` · Completed ${dateTimeIn(task.completedAt, zone)} by ${task.completedBy?.name}`}
      </div>
      {task.stuck && <p>A task this waits for was refused or cancelled. Someone needs to decide what happens.</p>}
      {task.holdReason && <p>On hold: {task.holdReason}</p>}
      {task.rejectionReason && <p>Refused: {task.rejectionReason}</p>}
      {task.cancelReason && <p>Cancelled: {task.cancelReason}</p>}
      {task.outcome && <p>Outcome: {task.outcome}{task.completionNote && ` · ${task.completionNote}`}</p>}
      {task.workItemDocuments.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-2">
          <span>{d.documentType}{d.isMandatory ? " (required)" : ""}: {d.satisfiedAt ? "seen" : "not yet seen"}</span>
          {!d.satisfiedAt && task.mayTick && <ActionForm action={actions.tickDocument} hidden={{ id: task.id, documentId: d.id }} submit="Mark as seen" variant="outline" />}
        </div>
      ))}
      {task.steps.map((step) => (
        <ActionForm key={step} action={actions.changeTask} hidden={{ ...hidden, step }} submit={BUTTON[step]} variant={step === "reject" || step === "cancel" || step === "hold" ? "outline" : "default"}>
          {REASON[step] && <TextField label={REASON[step]!} name="reason" required maxLength={300} />}
          {step === "complete" && <><TextField label="Outcome" name="outcome" required maxLength={200} /><TextField label="Note (optional)" name="note" maxLength={1000} /></>}
        </ActionForm>
      ))}
      <details>
        <summary className="cursor-pointer text-muted-foreground">History</summary>
        <ul aria-label={`History of ${task.number}`} className="mt-1 text-muted-foreground">
          {[...task.workItemEvents].reverse().map((e) => (
            <li key={e.id}>
              {dateTimeIn(e.occurredAt, zone)} · {e.actor.name} · {e.type === "assigned" ? "Assigned" : e.type === "document" ? "Document seen" : TASK_LABEL[e.toStatus!]}
            </li>
          ))}
        </ul>
      </details>
      {!!task.people.length && (
        <ActionForm action={actions.assignTask} hidden={hidden} submit="Assign" variant="outline">
          <SelectField label="Assign to" name="userId">
            {task.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
        </ActionForm>
      )}
    </li>
  );
}

export function Requests({ rows, label, empty, showPatient = false }: { rows: RequestView[]; label: string; empty: string; showPatient?: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="py-3" aria-label={`Request ${r.number}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono">{r.number}</span>
            <span className="font-medium">{r.service.name}</span>
            <Badge variant="outline">{REQUEST_LABEL[r.status]}</Badge>
            <Badge variant={r.priority === "ROUTINE" ? "outline" : "destructive"}>{r.priority.toLowerCase()}</Badge>
            {showPatient && r.patient && <Link className="underline" href={`/patients/${r.patient.id}?tab=requests`}>{r.patient.name} · {r.patient.uhid}</Link>}
          </div>
          <p className="text-muted-foreground">
            Requested by {r.requestedBy.name} ({r.sourceDepartment.name}), {dateTimeIn(r.createdAt, r.branch.timezone)}
          </p>
          {r.status === "UNROUTED" && <p>No department can perform this yet. An administrator has to set that up.</p>}
          {!!r.leftOut.length && <p className="text-muted-foreground">Not included (optional or not applicable): {r.leftOut.join(", ")}</p>}
          <ul className="divide-y border-l pl-3">
            {r.tasks.map((t) => <TaskRow key={t.id} task={t} zone={r.branch.timezone} />)}
          </ul>
        </li>
      ))}
    </ul>
  );
}

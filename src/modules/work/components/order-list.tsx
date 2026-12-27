/** What was asked for in a visit, one line each, with its state and a way to withdraw it. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { dateTimeIn } from "@/modules/appointments/policy";

import { cancelRequest } from "../actions";
import { REQUEST_LABEL, TASK_LABEL } from "../policy";
import type { VisitOrder } from "../service";

export function OrderList({ rows, zone }: { rows: VisitOrder[]; zone: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing requested in this visit.</p>;
  return (
    <ul className="divide-y text-sm" aria-label="Services requested">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 py-2" aria-label={`Request ${r.number}`}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{r.service.name}{r.quantity !== 1 && ` × ${r.quantity}`}</span>
            <Badge variant={r.reportId ? "default" : "outline"}>{r.reportId ? "Result ready" : REQUEST_LABEL[r.status]}</Badge>
            {r.reportId && <Link className="underline" prefetch={false} href={`/print/results/${r.reportId}`}>Open result</Link>}
            {r.priority !== "ROUTINE" && <Badge variant="destructive">{r.priority === "URGENT" ? "Urgent" : "Emergency"}</Badge>}
            {r.orderedBy && !r.confirmedAt && r.status !== "CANCELLED" && <Badge variant="secondary">Not confirmed by {r.orderedBy.name}</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">{r.number} · {dateTimeIn(r.createdAt, zone)} · {r.requestedBy.name}{r.clinicalNote && ` · ${r.clinicalNote}`}</p>
          {r.status === "UNROUTED" && <p>No department can perform this yet. An administrator has to set that up.</p>}
          {r.workItems.map((t) => (
            <p key={t.id} className="text-muted-foreground">
              {r.workItems.length > 1 && `${t.service.name}: `}{TASK_LABEL[t.status]} · {t.destinationDepartment.name}
              {t.rejectionReason && ` · ${t.rejectionReason}`}{t.cancelReason && ` · ${t.cancelReason}`}{t.outcome && ` · ${t.outcome}`}
            </p>
          ))}
          {r.mayCancel && (
            <details>
              <summary className="cursor-pointer text-muted-foreground underline">Cancel</summary>
              <ActionForm action={cancelRequest} hidden={{ id: r.id }} submit="Cancel request" variant="outline" className="mt-1 flex flex-wrap items-end gap-2">
                <TextField label="Reason for cancelling" name="reason" required maxLength={300} />
              </ActionForm>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

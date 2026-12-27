import { randomUUID } from "node:crypto";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { dateTimeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { rupees } from "../money";
import { APPROVAL_LABEL, APPROVAL_STATUS, MODE_LABEL } from "../policy";
import type { ApprovalRow } from "../views";

/** Requests with what the reader may do to each: decide, pay out, or withdraw. */
export function ApprovalList({ rows, zone, mayDecide, mayPay, label, empty }: { rows: ApprovalRow[]; zone: string; mayDecide: boolean; mayPay: boolean; label: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-2 py-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">{APPROVAL_LABEL[r.kind]} {rupees(r.amount)}{r.percent ? ` (${r.percent}%)` : ""}</span>
            <Badge variant={r.status === "PENDING" ? "outline" : r.status === "REFUSED" ? "destructive" : "secondary"}>{APPROVAL_STATUS[r.status]}</Badge>
            {r.account ? <Link className="underline" href={`/billing/accounts/${r.account.id}`}>{r.name}</Link> : r.name}
            <span className="font-mono text-xs text-muted-foreground">{r.number}</span>
          </div>
          <p>{r.reason}</p>
          {!!r.lines.length && <ul className="list-disc pl-5">{r.lines.map((l) => <li key={l.text}>{l.text}{l.started && <Badge variant="destructive" className="ml-2">Work has started</Badge>}</li>)}</ul>}
          <p className="text-muted-foreground">
            Asked by {r.requestedBy.name}, {dateTimeIn(r.createdAt, zone)}{r.bill ? ` · bill ${r.bill.number}` : ""}
            {r.decidedBy ? ` · decided by ${r.decidedBy.name}${r.decidedAt ? `, ${dateTimeIn(r.decidedAt, zone)}` : ""}` : ""}{r.decisionNote ? ` · ${r.decisionNote}` : ""}
          </p>
          {r.status === "PENDING" && mayDecide && !r.own && (
            <div className="flex flex-wrap items-end gap-4">
              {r.withinLimit
                ? <ActionForm keep key={`a${r.version}`} action={actions.decide} hidden={{ id: r.id, version: r.version, decision: "approve" }} submit="Approve" />
                : <span className="text-muted-foreground">Above your approval limit.</span>}
              <ActionForm keep key={`r${r.version}`} action={actions.decide} hidden={{ id: r.id, version: r.version, decision: "refuse" }} submit="Refuse" variant="outline">
                <TextField label="Why it is refused" name="note" required maxLength={300} />
              </ActionForm>
            </div>
          )}
          {r.status === "PENDING" && r.own && <ActionForm action={actions.withdraw} hidden={{ id: r.id, version: r.version }} submit="Withdraw my request" variant="outline" />}
          {r.kind === "REFUND" && r.status === "APPROVED" && mayPay && (
            <ActionForm keep action={actions.payRefund} hidden={{ id: r.id, requestKey: randomUUID() }} submit="Pay refund and print">
              <SelectField label="Paid back by" name="mode">{Object.entries(MODE_LABEL).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</SelectField>
              <TextField label="Reference (not for cash)" name="reference" maxLength={100} />
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}

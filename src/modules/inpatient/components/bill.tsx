import { randomUUID } from "node:crypto";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";

import * as actions from "../actions";
import { latestEstimate, payerChange, runningBill, type AdmissionDetail } from "../service";
import { TenderFields } from "./fields";

const PAYMENT: Record<string, string> = { ADVANCE: "Advance", SETTLEMENT: "Payment", REFUND: "Refund" };

export async function RunningBill({ actor, admission: a }: { actor: Actor; admission: AdmissionDetail }) {
  // First, because opening the bill may add bed days.
  const bill = await runningBill(actor, a.id);
  const [estimate, payers] = await Promise.all([bill.balance ? latestEstimate(actor, a.id) : null, bill.mayCharge ? payerChange(actor, a.id) : null]);
  const zone = a.branch.timezone;
  const b = bill.balance;
  const totals: [string, string][] = b ? [
    ["Charged so far", rupees(b.charged)], ["Payer's part", rupees(b.payerCharged)], ["Patient's part", rupees(b.patientCharged)], ["Paid by the patient", rupees(b.patientPaid)],
    [b.patientOwes.lt(0) ? "Advance left" : "Patient owes", rupees(b.patientOwes.abs())], ["Credit limit", bill.account.creditLimit ? rupees(bill.account.creditLimit) : "None set"], ["Estimate given", estimate ? rupees(estimate.amount) : "None"],
  ] : [];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-3">Running bill{bill.overLimit && <Badge variant="destructive">Above the credit limit</Badge>}</CardTitle>
          <CardDescription>Account {bill.account.number}. Payer: {a.payer?.name ?? "the patient"}{a.payer?.policy ? `, policy ${a.payer.policy}` : ""}.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          {b && <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">{totals.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl>}
          {!!bill.unpriced.length && <p role="alert" className="text-destructive">Not charged, because there is no price: {bill.unpriced.join(", ")}. An administrator has to set one.</p>}
          {estimate && b?.charged.gt(estimate.amount) && <p role="status">The bill has passed the estimate. Give the patient a new one.</p>}
          <div>
            {bill.headings.map((h) => (
              <details key={h.heading} className="border-b py-2">
                <summary className="cursor-pointer"><span className="inline-flex w-[calc(100%-1.5rem)] flex-wrap justify-between gap-x-4 align-top"><span className="font-medium">{h.label} <span className="font-normal text-muted-foreground">({h.lines.length})</span></span>{h.total && <span className="font-medium tabular-nums">{rupees(h.total)}</span>}</span></summary>
                <ul aria-label={h.label} className="mt-1 divide-y pl-4">
                  {h.lines.map((l) => (
                    <li key={l.id} className="flex flex-wrap justify-between gap-x-4 py-1">
                      <span>{l.description}{l.quantity.eq(1) ? "" : ` × ${l.quantity}`}<span className="block text-xs text-muted-foreground">{[dateTimeIn(l.at, zone), l.reason && `Taken back: ${l.reason}`, l.amounts?.discount.gt(0) && `discount ${rupees(l.amounts.discount)}`, l.amounts?.covered.gt(0) && `in package ${rupees(l.amounts.covered)}`, l.amounts?.tax.gt(0) && `tax ${rupees(l.amounts.tax)}`, l.bill].filter(Boolean).join(" · ")}</span></span>
                      {l.amounts && <span className="tabular-nums">{rupees(l.amounts.total)}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
            {!bill.headings.length && <p className="text-muted-foreground">Nothing charged yet.</p>}
          </div>
          {!bill.showAmounts && <p className="text-muted-foreground">Amounts are shown to billing roles only.</p>}
        </CardContent>
      </Card>
      {b && (
        <Card>
          <CardHeader><CardTitle>Money received</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {bill.mayPay && (
              <>
                <ActionForm action={actions.payAdvance} hidden={{ id: a.id, key: randomUUID() }} submit="Take advance"><TenderFields /></ActionForm>
                {!bill.counterOpen && <p className="text-muted-foreground">Your cash counter is closed. Open it before taking cash.</p>}
              </>
            )}
            <ul aria-label="Payments" className="divide-y">
              {bill.payments.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-x-4 py-2"><span><span className="font-mono">{p.number}</span> · {PAYMENT[p.kind]}, {p.mode.toLowerCase()} · {dateTimeIn(p.createdAt, zone)}</span><span className="tabular-nums">{p.kind === "REFUND" ? "−" : ""}{rupees(p.amount)}</span></li>)}
              {!bill.payments.length && <li className="py-2 text-muted-foreground">Nothing received yet.</li>}
            </ul>
          </CardContent>
        </Card>
      )}
      {(payers || bill.mayLimit) && (
        <Card>
          <CardHeader><CardTitle>Payer, estimate and limit</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {payers && (
              <details>
                <summary className="cursor-pointer font-medium">Change payer</summary>
                <ActionForm keep action={actions.changePayer} hidden={{ id: a.id }} submit="Change from now on" className="mt-2 flex flex-wrap items-end gap-2">
                  <SelectField label="Payer" name="payerId" defaultValue={a.payer?.id ?? ""}><option value="">The patient</option>{payers.payers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.letterRequired ? " (needs a letter)" : ""}</option>)}</SelectField>
                  <SelectField label="Policy" name="coverageId" defaultValue={a.payer?.coverageId ?? ""}><option value="">None</option>{payers.coverages.map((c) => <option key={c.id} value={c.id}>{c.payerName} · {c.policyNumber}</option>)}</SelectField>
                </ActionForm>
              </details>
            )}
            {payers && (
              <details>
                <summary className="cursor-pointer font-medium">Give a new estimate</summary>
                <ActionForm action={actions.addEstimate} hidden={{ id: a.id }} submit="Save estimate" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="Estimate (₹)" name="amount" inputMode="decimal" required className="w-36" /><TextField label="What it covers" name="details" maxLength={1000} className="w-72 max-w-full" />
                </ActionForm>
              </details>
            )}
            {estimate && <Link className="underline" href={`/print/admissions/${a.id}/estimate`}>Print the estimate</Link>}
            {bill.mayLimit && (
              <details>
                <summary className="cursor-pointer font-medium">Set the credit limit</summary>
                <ActionForm action={actions.limitCredit} hidden={{ id: a.id, version: bill.account.version }} submit="Set limit" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="The patient may owe up to (₹)" name="amount" inputMode="decimal" required className="w-48" defaultValue={bill.account.creditLimit?.toString() ?? ""} />
                </ActionForm>
              </details>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}

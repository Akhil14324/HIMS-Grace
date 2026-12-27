/** Leaving: the decision, what is still open, the summary, the final bill, and undoing a discharge. */
import { randomUUID } from "node:crypto";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { APPROVAL_LABEL, APPROVAL_STATUS, MODE_LABEL } from "@/modules/billing/policy";
import { More } from "@/modules/nursing/components/parts";
import { waited } from "@/modules/nursing/policy";

import * as actions from "../actions";
import { OUTCOME_LABEL } from "../policy";
import { dischargeView, finalBill, summaryState } from "../service";

export async function DischargeTab({ actor, admissionId: id }: { actor: Actor; admissionId: string }) {
  const { admission: a, outcome, decidedBy, progress, beds, may } = await dischargeView(actor, id);
  const summary = may.read ? await summaryState(actor, id) : null;
  const zone = a.branch.timezone;
  const decided = a.dischargeDecidedAt;
  const hidden = { id, version: a.version };
  const open = progress.steps.filter((s) => !s.done && s.step !== "ROOM");
  return (
    <>
      <Card>
        <CardHeader><CardTitle>Discharge</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {a.status === "DISCHARGED" ? <p><Badge variant="secondary">Discharged</Badge> {dateTimeIn(a.dischargedAt!, zone)} · {outcome && OUTCOME_LABEL[outcome]}{decided && ` · ${waited(decided, a.dischargedAt!)} after the decision`}</p>
            : decided ? <p><span className="text-lg font-semibold">{waited(decided, new Date())}</span> since {decidedBy ?? "the doctor"} decided, {dateTimeIn(decided, zone)}</p>
              : <p className="text-muted-foreground">No discharge is planned. A doctor decides it.</p>}
          {may.doctor && !decided && <ActionForm action={actions.decide} hidden={hidden} submit="Decide discharge" />}
          {decided && a.status === "ADMITTED" && (
            <ul className="divide-y" aria-label="Steps before leaving">
              {progress.steps.map((s) => (
                <li key={s.step} className="flex flex-col gap-1 py-2">
                  <p className="flex flex-wrap items-center gap-2"><Badge variant={s.done ? "secondary" : "outline"}>{s.done ? "Done" : "Open"}</Badge><span className="font-medium">{s.label}</span>{s.detail && <span className="text-muted-foreground">{s.detail}</span>}</p>
                  {s.delayReason && <p>Waiting because: {s.delayReason}</p>}
                  {!s.done && may.ward && s.step === "MEDICINES" && s.detail.startsWith("A nurse") && <ActionForm action={actions.confirmStep} hidden={{ id, step: s.step }} submit="Nothing unused is left on the ward" variant="outline" />}
                  {!s.done && may.ward && s.step === "ROOM" && <ActionForm action={actions.confirmStep} hidden={{ id, step: s.step }} submit="Patient and room are ready" variant="outline" />}
                  {!s.done && may.delay && <More label="Say why it takes longer"><ActionForm action={actions.explainDelay} hidden={{ id, step: s.step }} submit="Save" variant="outline"><TextField label="Reason for the delay" name="reason" required maxLength={300} defaultValue={s.delayReason ?? ""} className="w-72 max-w-full" /></ActionForm></More>}
                </li>
              ))}
            </ul>
          )}
          {summary && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3">
              <span className="font-medium">Discharge summary</span>
              <Badge variant={summary.signed ? "secondary" : "outline"}>{summary.signed ? "Signed" : summary.draft ? "Draft" : "Not written"}</Badge>
              {summary.signed && <span className="text-muted-foreground">{summary.signed.signedBy?.name}, {dateTimeIn(summary.signed.signedAt!, zone)}</span>}
              {summary.mayWrite && <Link className="underline" href={`/ipd/admissions/${id}/summary`}>{summary.draft ? "Go on writing" : summary.signed ? "Correct" : "Write"}</Link>}
              {(summary.signed || summary.draft) && <Link className="underline" href={`/print/discharge/${id}/summary`}>{summary.signed ? "Print" : "Print provisional"}</Link>}
            </div>
          )}
          {decided && may.ward && (
            <div className="border-t pt-3">
              {open.length ? <p className="text-muted-foreground">The patient can leave when the open steps above are done.</p> : <ActionForm action={actions.dischargePatient} hidden={hidden} submit="Discharge: the patient has left" />}
              {may.doctor && <div className="mt-3"><More label="The patient stays after all"><ActionForm action={actions.withdraw} hidden={hidden} submit="Withdraw the decision" variant="outline"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></More></div>}
            </div>
          )}
          {may.undo && (
            <More label="Undo this discharge">
              <ActionForm action={actions.undoDischarge} hidden={{ id }} submit="Undo discharge" variant="outline" keep>
                <SelectField label="Bed" name="bedId" required defaultValue=""><option value="" disabled>Choose…</option>{beds.map((b) => <option key={b.id} value={b.id}>{b.ward}, {b.code}</option>)}</SelectField>
                <TextField label="Reason" name="reason" required maxLength={300} />
              </ActionForm>
              <p className="text-muted-foreground">Bills already issued stay. The doctor decides the discharge again and corrects the summary.</p>
            </More>
          )}
        </CardContent>
      </Card>
      {may.bill && <FinalBill actor={actor} id={id} open={a.status === "ADMITTED"} decided={!!decided} billed={progress.billed} blocked={progress.steps.some((s) => !s.done && (s.step === "TESTS" || s.step === "MEDICINES")) && !progress.override} />}
    </>
  );
}

async function FinalBill({ actor, id, open, decided, billed, blocked }: { actor: Actor; id: string; open: boolean; decided: boolean; billed: boolean; blocked: boolean }) {
  const bill = await finalBill(actor, id);
  const { balance, approvals } = bill;
  const owes = balance.patientOwes;
  const key = () => randomUUID();
  const money = ([["Charged", bill.totals.total], ["Covered by a package", bill.totals.covered], [bill.payer ?? "Payer", bill.totals.payer], ["Patient's part", bill.totals.patient], ["Advances taken", bill.advances], [owes.lt(0) ? "To pay back" : "Patient still owes", owes.abs()]] as const)
    .filter(([label, value]) => value.gt(0) || label === "Charged" || label.startsWith("Patient"));
  const modes = <SelectField label="How" name="mode" className="h-9 rounded-md border border-input bg-background px-2 text-sm font-normal">{Object.entries(MODE_LABEL).filter(([k]) => k !== "CASH" || bill.counterOpen).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>;
  const reference = <TextField label="Reference (not for cash)" name="reference" maxLength={100} />;
  const refund = approvals.find((x) => x.kind === "REFUND" && x.status === "APPROVED");
  return (
    <Card>
      <CardHeader><CardTitle>Final bill</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <dl className="flex flex-wrap gap-x-8 gap-y-2">{money.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-base font-semibold">{rupees(value)}</dd></div>)}</dl>
        <ul className="divide-y" aria-label="Bill headings">
          {bill.headings.map((h) => (
            <li key={h.heading} className="py-1.5">
              {h.lines.length ? (
                <details><summary className="flex cursor-pointer justify-between gap-4"><span className="underline">{h.label}</span><span>{rupees(h.total)}</span></summary>
                  <ul className="mt-1 divide-y border-l pl-3">{h.lines.map((l) => <li key={l.id} className="flex justify-between gap-4 py-1"><span>{l.description}{l.kind !== "CONCESSION" && ` × ${l.quantity.abs()}`}{l.reversesId && " (taken back)"}{l.coveredAmount.gt(0) && ` · ${rupees(l.coveredAmount)} in the package`}</span><span>{rupees(l.total)}</span></li>)}</ul>
                </details>
              ) : <p className="flex justify-between gap-4 text-muted-foreground"><span>{h.label}</span><span>{rupees(0)}</span></p>}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-4">
          <Link className="underline" href={`/print/discharge/${id}/bill`}>{billed ? "Print final bill" : "Print interim statement"}</Link>
          {bill.bills.map((b) => <Link key={b.id} className="underline" href={`/print/billing/bill/${b.id}`}>{b.isFinal ? "Final" : "Interim"} bill {b.number}</Link>)}
        </div>
        {open && bill.mayBill && (
          <div className="flex flex-wrap items-start gap-3">
            {decided && !billed && <ActionForm action={actions.finalBill} hidden={{ id, requestKey: key() }} submit="Issue final bill" />}
            <ActionForm action={actions.interimBill} hidden={{ id, requestKey: key() }} submit="Issue interim bill" variant="outline" />
          </div>
        )}
        {!!approvals.length && <ul aria-label="Requests" className="divide-y">{approvals.map((x) => <li key={x.id} className="py-1"><Badge variant="outline">{APPROVAL_STATUS[x.status]}</Badge> {APPROVAL_LABEL[x.kind]}{x.amount.gt(0) && ` ${rupees(x.amount)}`} · {x.number}</li>)}</ul>}
        {bill.mayPay && owes.gt(0) && (
          <ActionForm key={`p${owes}`} action={actions.takeBalance} hidden={{ id, requestKey: key() }} submit="Take payment" keep><TextField label="Amount" name="amount" inputMode="decimal" required defaultValue={owes.toFixed(2)} className="w-32" />{modes}{reference}</ActionForm>
        )}
        {bill.mayPay && refund && <ActionForm action={actions.payBack} hidden={{ id, approvalId: refund.id, requestKey: key() }} submit={`Pay back ${rupees(refund.amount)}`} keep>{modes}{reference}</ActionForm>}
        {bill.mayAsk && owes.lt(0) && !approvals.some((x) => x.kind === "REFUND") && <ActionForm action={actions.askApproval} hidden={{ id, kind: "REFUND", requestKey: key() }} submit="Ask to pay back" variant="outline" keep><TextField label="Amount" name="amount" inputMode="decimal" defaultValue={owes.abs().toFixed(2)} className="w-32" /><TextField label="Reason" name="reason" required defaultValue="Advance left after the final bill" maxLength={300} /></ActionForm>}
        {open && bill.mayAsk && billed && owes.gt(0) && !approvals.some((x) => x.kind === "DUE") && <More label="The patient cannot pay now"><ActionForm action={actions.askApproval} hidden={{ id, kind: "DUE", requestKey: key() }} submit="Ask for a due" variant="outline" keep><TextField label="Amount" name="amount" inputMode="decimal" defaultValue={owes.toFixed(2)} className="w-32" /><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></More>}
        {open && bill.mayAsk && decided && blocked && !approvals.some((x) => x.kind === "DISCHARGE_OVERRIDE") && <More label="Bill although work is still open"><ActionForm action={actions.askApproval} hidden={{ id, kind: "DISCHARGE_OVERRIDE", requestKey: key() }} submit="Ask for approval" variant="outline" keep><TextField label="Reason" name="reason" required maxLength={300} className="w-72 max-w-full" /></ActionForm></More>}
      </CardContent>
    </Card>
  );
}

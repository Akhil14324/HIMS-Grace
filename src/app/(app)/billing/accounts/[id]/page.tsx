import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import * as actions from "@/modules/billing/actions";
import { ApprovalList } from "@/modules/billing/components/approval-table";
import { BillForm } from "@/modules/billing/components/bill-form";
import { BILLING_ROLES, BillingNav } from "@/modules/billing/components/nav";
import { ServiceAdder } from "@/modules/billing/components/service-adder";
import { TenderFields } from "@/modules/billing/components/tender-fields";
import { testPackages } from "@/modules/billing/desk";
import { rupees } from "@/modules/billing/money";
import { HEADING_LABEL, MODE_LABEL, PAYMENT_LABEL } from "@/modules/billing/policy";
import { accountApprovals, getAccount, payerChoices, type AccountView } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Account" };

const SAVED: Record<string, string> = {
  already: "This patient was already in the queue, so nothing new was made and no money was taken. This is their account.",
  approval: "Saved. The request is with the approver. Bill the visit here once it is approved.",
  later: "Saved. Collect the money here afterwards.",
  no_price: "Saved. No fee was charged: no doctor is chosen yet, or the doctor has no fee for this kind of visit.",
};
const paise = (value: { times: (n: number) => { toNumber: () => number } }) => Math.round(value.times(100).toNumber());

export default async function AccountPage({ params, searchParams }: PageProps<"/billing/accounts/[id]">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "billing", "read")) return <AccessDenied title="Account" needs={BILLING_ROLES} />;
  const { id } = await params;
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  let account: AccountView;
  try {
    account = await getAccount(actor, id, q("heading"));
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return <AccessDenied title="Account" needs="This account does not exist, or your role does not open it." />;
  }
  const zone = account.branch.timezone;
  const at = { branchId: account.branchId, hospitalId: account.branch.hospitalId };
  const open = account.status === "OPEN";
  const mayBill = open && permits(actor, "billing", "create", at);
  const mayPay = permits(actor, "payment", "create", at);
  const mayAsk = permits(actor, "approval", "create", at);
  const mayRaise = permits(actor, "work-item", "create", at);
  const [approvals, packages, who] = await Promise.all([
    permits(actor, "approval", "read") ? accountApprovals(actor, id) : [],
    mayBill && account.visitId ? testPackages(actor, account.branchId, account.payer?.id) : [],
    mayBill && account.patientId ? payerChoices(actor, id) : null,
  ]);
  const { balance } = account;
  const billed = balance.patientOwes.minus(balance.unbilledPatient);
  const hidden = { accountId: id };
  const papers = [
    ...account.bills.map((b) => ({ id: b.id, at: b.createdAt, name: `Bill ${b.number}${b.isFinal ? " (final)" : ""}`, amount: b.total, href: `/print/billing/bill/${b.id}`, detail: `/print/billing/detailed-bill/${b.id}` })),
    ...account.payments.map((p) => ({ id: p.id, at: p.createdAt, name: `${PAYMENT_LABEL[p.kind]} ${p.number} · ${MODE_LABEL[p.mode]}${p.payer ? ` · from ${p.payer.name}` : ""}`, amount: p.kind === "REFUND" ? p.amount.negated() : p.amount, href: `/print/billing/receipt/${p.id}`, detail: null })),
    ...account.credits.map((c) => ({ id: c.id, at: c.createdAt, name: `Credit note ${c.number} on ${c.bill.number}`, amount: c.amount.negated(), href: `/print/billing/credit-note/${c.id}`, detail: null })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return (
    <>
      <PageHeader title={`Account ${account.number}`} description={account.name}><BillingNav actor={actor} /></PageHeader>
      <LiveRefresh topics={["billing", "approval"]} branch={account.branchId} />
      {SAVED[q("saved")] && <p role="status" className="rounded-lg border p-3 text-sm font-medium">{SAVED[q("saved")]}</p>}
      <Card>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-xl font-semibold tabular-nums">
              {balance.patientOwes.gt(0) ? `Patient owes ${rupees(balance.patientOwes)}` : balance.patientOwes.lt(0) ? `${rupees(balance.patientOwes.negated())} held for the patient` : "Nothing owed"}
            </span>
            {balance.payerOwes.gt(0) && <span>{account.payer?.name ?? "Payer"} owes {rupees(balance.payerOwes)}</span>}
            {!open && <Badge variant="outline">Closed</Badge>}
            {account.visit?.caseType === "MEDICO_LEGAL" && <Badge variant="destructive">Medico-legal</Badge>}
            {account.visit?.isConfidential && <Badge variant="outline">Confidential</Badge>}
          </p>
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            <div>Charged: {rupees(balance.charged)}</div>
            <div>Paid by the patient: {rupees(balance.patientPaid)}</div>
            <div>Not billed yet: {rupees(balance.unbilled)}</div>
            <div>Payer: {account.payer ? `${account.payer.name}${account.payer.policy ? ` · ${account.payer.policy}` : ""}` : "the patient"}</div>
            {account.visit && <div>Visit: {permits(actor, "visit", "read") ? <Link className="underline" href={`/opd/visits/${account.visit.id}`}>{account.visit.visitNumber}</Link> : account.visit.visitNumber} · {account.visit.type.toLowerCase()}</div>}
            {account.visit?.department && <div>{account.visit.department.name}{account.visit.provider ? ` · ${account.visit.provider.name}` : ""}</div>}
            {account.creditLimit && <div>Credit limit: {rupees(account.creditLimit)}</div>}
          </dl>
          {account.visit && account.visit.type !== "INPATIENT" && <p><Link prefetch={false} className="underline" href={`/print/billing/op-card/${account.visit.id}`}>Print the OP card</Link></p>}
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {!!account.unbilled.length && mayBill && (
          <Card>
            <CardHeader><CardTitle>To bill now</CardTitle><CardDescription>Tests ordered by the doctor appear here by themselves. Untick what the patient does not want yet.</CardDescription></CardHeader>
            <CardContent>
              <BillForm
                key={account.unbilled.map((l) => `${l.id}${l.left}`).join() + billed.toString()} accountId={id} requestKey={randomUUID()} before={paise(billed)}
                lines={account.unbilled.map((l) => ({ id: l.id, text: `${l.description}${l.left.eq(1) ? "" : ` × ${l.left}`}`, paise: paise(l.patientNet), concession: l.kind === "CONCESSION" }))}
              />
            </CardContent>
          </Card>
        )}
        {billed.gt(0) && mayPay && (
          <Card>
            <CardHeader><CardTitle>Collect a due</CardTitle><CardDescription>{rupees(billed)} is owed on bills already made.</CardDescription></CardHeader>
            <CardContent>
              <ActionForm keep key={billed.toString()} action={actions.collectDue} hidden={{ ...hidden, requestKey: randomUUID() }} submit="Take payment and print" className="flex flex-col items-start gap-3">
                <TenderFields amount={billed.toFixed(2)} />
              </ActionForm>
            </CardContent>
          </Card>
        )}
        {mayBill && (
          <Card>
            <CardHeader><CardTitle>Add a service</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ServiceAdder accountId={id} requestKey={randomUUID()} />
              {!!packages.length && mayRaise && (
                <ActionForm keep action={actions.orderPackage} hidden={{ ...hidden, requestKey: randomUUID() }} submit="Add package" variant="outline" className="flex flex-wrap items-end gap-2 border-t pt-3">
                  <SelectField label="Package of tests" name="packageId" className="h-9 w-full max-w-full rounded-md border border-input bg-background px-2 text-sm font-normal">
                    {packages.map((p) => <option key={p.id} value={p.id}>{p.name} · ₹{p.price} · {p.tests.join(", ")}</option>)}
                  </SelectField>
                </ActionForm>
              )}
            </CardContent>
          </Card>
        )}
        {(!!approvals.length || mayAsk) && (
          <Card>
            <CardHeader><CardTitle>Approvals</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3">
              <ApprovalList rows={approvals} zone={zone} mayDecide={permits(actor, "approval", "approve", at)} mayPay={mayPay} label="Approvals of this account" empty="Nothing has been asked for." />
              {mayAsk && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Ask for a concession, due, refund or credit limit</summary>
                  <ActionForm keep action={actions.requestApproval} hidden={{ ...hidden, requestKey: randomUUID() }} submit="Send request" className="mt-3 flex flex-wrap items-end gap-2">
                    <SelectField label="Ask for" name="kind" defaultValue={balance.patientOwes.lt(0) ? "REFUND" : "CONCESSION"}>
                      <option value="CONCESSION">Concession</option><option value="DUE">Due: pay later</option><option value="REFUND">Refund</option><option value="CREDIT_LIMIT">Credit limit</option>
                    </SelectField>
                    <TextField label="Amount (₹)" name="amount" inputMode="decimal" required className="w-32" defaultValue={balance.patientOwes.lt(0) ? balance.patientOwes.negated().toFixed(2) : ""} />
                    <TextField label="Reason" name="reason" required maxLength={300} className="w-64 max-w-full" />
                  </ActionForm>
                </details>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader><CardTitle>Charges</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Table aria-label="Charges by heading">
            <TableHeader><TableRow><TableHead>Heading</TableHead><TableHead className="text-right">Lines</TableHead><TableHead className="text-right">Patient</TableHead><TableHead className="text-right">Payer</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
            <TableBody>
              {account.groups.map((g) => (
                <TableRow key={g.heading}>
                  <TableCell>{account.shown === g.heading ? <strong>{HEADING_LABEL[g.heading]}</strong> : <Link className="underline" scroll={false} href={`/billing/accounts/${id}?heading=${g.heading}`}>{HEADING_LABEL[g.heading]}</Link>}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.count}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(g.patient)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(g.payer)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(g.total)}</TableCell>
                </TableRow>
              ))}
              {!account.groups.length && <TableRow><TableCell colSpan={5} className="text-muted-foreground">Nothing has been charged.</TableCell></TableRow>}
            </TableBody>
          </Table>
          {!!account.lines.length && <Lines account={account} mayAsk={mayAsk} zone={zone} />}
          {!account.lines.length && !!account.groups.length && <p className="text-sm text-muted-foreground">Open a heading to see its lines.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Bills, payments and credit notes</CardTitle></CardHeader>
        <CardContent>
          <Table aria-label="Bills, payments and credit notes">
            <TableHeader><TableRow><TableHead>Document</TableHead><TableHead>When</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Print</TableHead></TableRow></TableHeader>
            <TableBody>
              {papers.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="whitespace-normal">{p.name}</TableCell>
                  <TableCell>{dateTimeIn(p.at, zone)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(p.amount)}</TableCell>
                  <TableCell><Link prefetch={false} className="underline" href={p.href}>Print</Link>{p.detail && <> · <Link prefetch={false} className="underline" href={p.detail}>With details</Link></>}</TableCell>
                </TableRow>
              ))}
              {!papers.length && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No bill or payment yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {(mayBill || mayPay) && (
        <Card>
          <CardHeader><CardTitle>More</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {mayPay && (
              <details>
                <summary className="cursor-pointer font-medium">Take an advance</summary>
                <ActionForm keep action={actions.takeAdvance} hidden={{ ...hidden, requestKey: randomUUID() }} submit="Take advance and print" className="mt-3 flex flex-col items-start gap-3"><TenderFields /></ActionForm>
              </details>
            )}
            {who && (
              <details>
                <summary className="cursor-pointer font-medium">Change who pays</summary>
                <ActionForm keep key={account.payer?.id} action={actions.changePayer} hidden={hidden} submit="Change payer" className="mt-3 flex flex-wrap items-end gap-2">
                  <p className="basis-full text-muted-foreground">Applies to charges made from now on. Charges already made keep their price and payer.</p>
                  <SelectField label="Payer" name="payerId" defaultValue={account.payer?.id ?? ""}>
                    <option value="">The patient</option>{who.payers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.letterRequired ? " (needs a letter)" : ""}</option>)}
                  </SelectField>
                  <SelectField label="Policy" name="coverageId" defaultValue={account.payer?.coverageId ?? ""}>
                    <option value="">None</option>{who.policies.map((c) => <option key={c.id} value={c.id}>{c.payerName} · {c.policyNumber}</option>)}
                  </SelectField>
                </ActionForm>
              </details>
            )}
            {mayBill && account.patientId && (
              <details>
                <summary className="cursor-pointer font-medium">Give an estimate</summary>
                <ActionForm keep action={actions.giveEstimate} hidden={{ ...hidden, requestKey: randomUUID() }} submit="Save estimate and print" variant="outline" className="mt-3 flex flex-wrap items-end gap-2">
                  {!!packages.length && <SelectField label="Package" name="packageId"><option value="">None</option>{packages.map((p) => <option key={p.id} value={p.id}>{p.name} · ₹{p.price}</option>)}</SelectField>}
                  <TextField label="Amount (₹)" name="amount" inputMode="decimal" className="w-32" placeholder={packages.length ? "Package price" : undefined} />
                  <TextField label="What it is for" name="details" maxLength={500} className="w-72 max-w-full" />
                </ActionForm>
              </details>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}

/** The lines of the open heading, with a request to cancel chosen ones. */
function Lines({ account, mayAsk, zone }: { account: AccountView; mayAsk: boolean; zone: string }) {
  const mayCancel = (l: AccountView["lines"][number]) => mayAsk && l.left.gt(0) && l.kind !== "ITEM" && l.kind !== "CONCESSION";
  const some = account.lines.some(mayCancel);
  const table = (
    <Table aria-label="Charge lines">
      <TableHeader><TableRow>{some && <TableHead>Cancel</TableHead>}<TableHead>Charge</TableHead><TableHead>When</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Bill</TableHead></TableRow></TableHeader>
      <TableBody>
        {account.lines.map((l) => (
          <TableRow key={l.id}>
            {some && (
              <TableCell>{mayCancel(l) && (
                <span className="flex items-center gap-2">
                  <input type="checkbox" name="chargeId" value={l.id} aria-label={`Cancel ${l.description}`} />
                  {l.left.eq(1) ? <input type="hidden" name={`quantity:${l.id}`} value="1" />
                    : <input name={`quantity:${l.id}`} defaultValue={l.left.toString()} inputMode="decimal" aria-label={`Quantity of ${l.description} to cancel`} className="h-8 w-16 rounded-md border border-input bg-background px-2 text-sm" />}
                </span>
              )}</TableCell>
            )}
            <TableCell className="min-w-40 whitespace-normal">
              {l.description}
              {l.left.lte(0) ? <Badge variant="outline" className="ml-2">Cancelled</Badge> : !l.left.eq(l.quantity) && <Badge variant="outline" className="ml-2">{l.quantity.minus(l.left).toString()} cancelled</Badge>}
              {l.coveredAmount.gt(0) && <Badge variant="secondary" className="ml-2">In package</Badge>}
            </TableCell>
            <TableCell>{dateTimeIn(l.occurredAt, zone)}</TableCell>
            <TableCell className="text-right tabular-nums">{l.quantity.toString()}</TableCell>
            <TableCell className="text-right tabular-nums">{rupees(l.unitPrice)}</TableCell>
            <TableCell className="text-right tabular-nums">{rupees(l.net)}</TableCell>
            <TableCell className="font-mono text-xs">{l.billLine?.bill.number ?? "Not billed"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
  if (!some) return table;
  return (
    <ActionForm keep action={actions.requestCancellation} hidden={{ accountId: account.id, requestKey: randomUUID() }} submit="Ask to cancel the ticked lines" variant="outline">
      <div className="w-full">{table}</div>
      <TextField label="Reason for cancelling" name="reason" required maxLength={300} className="w-64 max-w-full" />
    </ActionForm>
  );
}

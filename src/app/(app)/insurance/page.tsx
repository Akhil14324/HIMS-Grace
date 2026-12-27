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
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import * as actions from "@/modules/billing/actions";
import { claimSteps, listInsured, type ClaimStep } from "@/modules/billing/claims";
import { rupees } from "@/modules/billing/money";
import { CLAIM_LABEL, MODE_LABEL } from "@/modules/billing/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Insurance" };

const STEP: Record<ClaimStep, string> = { approve: "Record the approval", submit: "Mark claim as sent", settle: "Record the settlement", reject: "Record a rejection" };

export default async function InsurancePage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "insurance", "read")) return <AccessDenied title="Insurance" needs="Insurance needs a role such as Insurance Executive, Billing Head or Receptionist." />;
  const branch = await shownBranch(await branchesWith(actor, "insurance", "read"));
  if (!branch) return <AccessDenied title="Insurance" needs="No branch is open to you." />;
  const at = { branchId: branch.id, hospitalId: branch.hospitalId };
  const accounts = await listInsured(actor, branch.id);
  const mayClaim = permits(actor, "insurance", "create", at);
  const mayMove = permits(actor, "insurance", "update", at);
  const mayPost = permits(actor, "payment", "create", at);
  return (
    <>
      <PageHeader title="Insurance" description={`Accounts at ${branch.name} that an insurer, company or scheme pays for.`} />
      <LiveRefresh topics={["billing"]} branch={branch.id} />
      {!accounts.length && <Card><CardContent className="text-sm text-muted-foreground">No account has a payer. The billing counter chooses one when a visit starts.</CardContent></Card>}
      {accounts.map((a) => (
        <Card key={a.id}>
          <CardHeader>
            <CardTitle>{permits(actor, "billing", "read") ? <Link className="underline" href={`/billing/accounts/${a.id}`}>{a.name}</Link> : a.name}</CardTitle>
            <CardDescription>{a.number}{a.payer ? ` · ${a.payer.payer.name}` : ""}{a.payer?.coverage ? ` · policy ${a.payer.coverage.policyNumber}` : ""} · payer owes {rupees(a.payerOwes)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {a.claims.map((c) => (
              <div key={c.id} className="flex flex-col gap-2 border-t pt-3">
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-mono">{c.number}</span>
                  <Badge variant={c.status === "REJECTED" ? "destructive" : c.status === "SETTLED" ? "secondary" : "outline"}>{CLAIM_LABEL[c.status]}</Badge>
                  <span>{c.payer.name}</span><span>asked {rupees(c.requestedAmount)}</span>
                  {c.approvedAmount && <span>approved {rupees(c.approvedAmount)}, number {c.approvalNumber}</span>}
                  {c.settledAmount && <span>settled {rupees(c.settledAmount)}</span>}
                  {c.note && <span className="text-muted-foreground">{c.note}</span>}
                </p>
                {!!c.claimEnhancements.length && (
                  <ul aria-label={`More money asked for ${c.number}`} className="flex flex-col gap-2 border-l pl-3">
                    {c.claimEnhancements.map((m) => (
                      <li key={m.id}>
                        <p className="flex flex-wrap items-baseline gap-x-3">
                          <Badge variant={m.status === "REJECTED" ? "destructive" : m.status === "APPROVED" ? "secondary" : "outline"}>{m.status === "REQUESTED" ? "Waiting for the payer" : m.status === "APPROVED" ? "Approved" : "Refused"}</Badge>
                          <span>{rupees(m.requestedAmount)} more asked: {m.reason}</span>
                          {m.approvedAmount && <span>approved {rupees(m.approvedAmount)}, number {m.approvalNumber}</span>}
                          {m.answer && <span className="text-muted-foreground">{m.answer}</span>}
                        </p>
                        {mayMove && m.status === "REQUESTED" && (["approved", "refused"] as const).map((answer) => (
                          <details key={answer}>
                            <summary className="cursor-pointer underline">{answer === "approved" ? "The payer approved more" : "The payer refused"}</summary>
                            <ActionForm keep action={actions.answerMore} hidden={{ id: m.id, version: m.version, answer }} submit="Save" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                              {answer === "approved" && <><TextField label="Further amount approved (₹)" name="amount" inputMode="decimal" required className="w-44" /><TextField label="Approval number" name="approvalNumber" required maxLength={60} /></>}
                              <TextField label={answer === "approved" ? "Note" : "Why it was refused"} name="note" required={answer === "refused"} maxLength={300} className="w-64 max-w-full" />
                            </ActionForm>
                          </details>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
                {c.status === "PREAUTH_APPROVED" && c.approvedAmount && a.payerOwes.gt(c.approvedAmount) && <p role="note" className="font-medium text-destructive">The payer&apos;s share is now {rupees(a.payerOwes)}, more than the {rupees(c.approvedAmount)} approved.</p>}
                {mayMove && c.status === "PREAUTH_APPROVED" && !c.claimEnhancements.some((m) => m.status === "REQUESTED") && (
                  <details>
                    <summary className="cursor-pointer underline">Ask the payer for more</summary>
                    <ActionForm keep="until-saved" action={actions.askForMore} hidden={{ id: c.id, requestKey: randomUUID() }} submit="Record the request" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                      <TextField label="Further amount asked (₹)" name="amount" inputMode="decimal" required className="w-44" />
                      <TextField label="Why more is needed" name="reason" required maxLength={300} className="w-64 max-w-full" />
                    </ActionForm>
                  </details>
                )}
                {mayMove && claimSteps(c.status).map((step) => (
                  <details key={step}>
                    <summary className="cursor-pointer underline">{STEP[step]}</summary>
                    <ActionForm keep key={c.version} action={actions.moveClaim} hidden={{ id: c.id, version: c.version, step }} submit="Save" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                      {(step === "approve" || step === "settle") && <TextField label={step === "approve" ? "Amount approved (₹)" : "Amount settled (₹)"} name="amount" inputMode="decimal" required className="w-36" />}
                      {step === "approve" && <TextField label="Approval number" name="approvalNumber" required maxLength={60} />}
                      <TextField label={step === "reject" ? "Why it was rejected" : "Note"} name="note" required={step === "reject"} maxLength={300} className="w-64 max-w-full" />
                    </ActionForm>
                  </details>
                ))}
                {c.status === "SETTLED" && (c.posted ? <p className="text-muted-foreground">The payment is on the account.</p> : mayPost ? (
                  <ActionForm keep action={actions.postSettlement} hidden={{ id: c.id }} submit={`Record the payer's ${rupees(c.settledAmount!)}`}>
                    <SelectField label="Received by" name="mode" defaultValue="BANK">{(["BANK", "CHEQUE", "UPI", "CARD"] as const).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</SelectField>
                    <TextField label="Reference number" name="reference" required maxLength={100} />
                  </ActionForm>
                ) : <p>Billing has to record the payment now.</p>)}
              </div>
            ))}
            {permits(actor, "billing", "create", { branchId: branch.id }) && a.payer && a.payerOwes.gt(0) && a.claims.length > 0 && !a.claims.some((c) => claimSteps(c.status).length) && (
              <details>
                <summary className="cursor-pointer font-medium">The payer will not pay all of it</summary>
                <ActionForm action={actions.moveToPatient} hidden={{ accountId: a.id, payerId: a.payer.payer.id, requestKey: randomUUID() }} submit="Move to the patient" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="Amount the patient now pays (₹)" name="amount" inputMode="decimal" required className="w-36" />
                  <TextField label="Reason" name="reason" required maxLength={300} className="w-64 max-w-full" />
                </ActionForm>
              </details>
            )}
            {mayClaim && a.payer && !a.claims.some((c) => claimSteps(c.status).length) && (
              <details>
                <summary className="cursor-pointer font-medium">Start a claim</summary>
                <ActionForm keep action={actions.requestPreauth} hidden={{ accountId: a.id, requestKey: randomUUID() }} submit="Ask for pre-authorisation" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="Amount asked (₹)" name="amount" inputMode="decimal" required className="w-36" defaultValue={a.payerOwes.gt(0) ? a.payerOwes.toFixed(2) : ""} />
                  <TextField label="Note" name="note" maxLength={300} className="w-64 max-w-full" />
                </ActionForm>
              </details>
            )}
          </CardContent>
        </Card>
      ))}
    </>
  );
}

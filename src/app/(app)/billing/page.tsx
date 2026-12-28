import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { timeIn } from "@/modules/appointments/policy";
import { BillingFinder } from "@/modules/billing/components/finder";
import { BILLING_ROLES, BillingNav } from "@/modules/billing/components/nav";
import { OpenCounterForm } from "@/modules/billing/components/open-counter";
import { rupees } from "@/modules/billing/money";
import { approvalsForMe, listApprovals, myCounter, unpaidToday } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Billing" };

export default async function BillingPage() {
  await requireUser();
  const actor = await requireActor();
  // The Accountant works with suppliers, not with patients' bills.
  if (!permits(actor, "billing", "read") && permits(actor, "finance", "read")) redirect("/billing/suppliers");
  if (!permits(actor, "billing", "read")) return <AccessDenied title="Billing" needs={BILLING_ROLES} />;
  const branch = await shownBranch(await branchesWith(actor, "billing", "read"));
  if (!branch) return <AccessDenied title="Billing" needs="No branch is open to you." />;
  const mayPay = permits(actor, "payment", "create", { branchId: branch.id });
  const [counter, deciding, refunds, unpaid] = await Promise.all([
    mayPay ? myCounter(actor, branch.id) : null,
    permits(actor, "approval", "approve", { branchId: branch.id, hospitalId: branch.hospitalId }) ? approvalsForMe(actor, branch.id) : 0,
    permits(actor, "approval", "read") ? listApprovals(actor, branch.id, "pay", 10) : [],
    unpaidToday(actor, branch),
  ]);
  return (
    <>
      <PageHeader title="Billing" description={branch.name}><BillingNav actor={actor} /></PageHeader>
      <LiveRefresh topics={["billing", "approval"]} branch={branch.id} />
      <Card>
        <CardContent className="flex flex-col gap-4">
          {permits(actor, "visit", "create", { branchId: branch.id }) && <div><Link className={buttonVariants()} href="/billing/counter">New visit and payment</Link></div>}
          <BillingFinder />
        </CardContent>
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {counter && (
          <Card>
            <CardHeader>
              <CardTitle>My counter</CardTitle>
              <CardDescription>{counter.session ? `${counter.session.counter}, open since ${timeIn(counter.session.createdAt, branch.timezone)}` : "Closed. Cash can be taken only while it is open."}</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              {counter.session
                ? <p>Cash that should be in the drawer: <span className="font-semibold">{rupees(counter.expected)}</span>. <Link className="underline" href="/billing/cash">Close it, or enter other money</Link></p>
                : <OpenCounterForm branchId={branch.id} />}
            </CardContent>
          </Card>
        )}
        {(deciding > 0 || !!refunds.length) && (
          <Card>
            <CardHeader><CardTitle>Needs action</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {deciding > 0 && <li className="py-1.5"><Link className="underline" href="/billing/approvals">{deciding} {deciding === 1 ? "request waits" : "requests wait"} for a decision</Link></li>}
                {refunds.map((r) => <li key={r.id} className="py-1.5">Refund of {rupees(r.amount)} approved, not yet paid: <Link className="underline" href={`/billing/accounts/${r.account!.id}`}>{r.name}</Link></li>)}
              </ul>
            </CardContent>
          </Card>
        )}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>To be paid today</CardTitle><CardDescription>Consultations, tests and services of today that are not billed yet.</CardDescription></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="To be paid today">
              {unpaid.map((u) => (
                <li key={u.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
                  <Link className="underline" href={`/billing/accounts/${u.id}`}>{u.name}</Link>
                  <span className="text-muted-foreground">{u.number} · {timeIn(u.at, branch.timezone)}</span>
                  <span className="font-medium tabular-nums">{rupees(u.amount)}</span>
                </li>
              ))}
              {!unpaid.length && <li className="py-1 text-muted-foreground">Nothing is waiting to be paid.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

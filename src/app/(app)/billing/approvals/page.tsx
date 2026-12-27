import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { ApprovalList } from "@/modules/billing/components/approval-table";
import { BillingNav } from "@/modules/billing/components/nav";
import { listApprovals, type ApprovalList as Kind } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Approvals" };

const TABS: Record<Kind, { label: string; empty: string }> = {
  waiting: { label: "Waiting for a decision", empty: "No request is waiting." },
  pay: { label: "Refunds to pay out", empty: "No approved refund is waiting to be paid." },
  mine: { label: "Asked by me", empty: "You have not asked for anything." },
  done: { label: "Decided", empty: "Nothing has been decided yet." },
};

export default async function ApprovalsPage({ searchParams }: PageProps<"/billing/approvals">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "approval", "read")) return <AccessDenied title="Approvals" needs="Approvals need a role such as Billing Head, Hospital Admin or Cashier." />;
  const branch = await shownBranch(await branchesWith(actor, "approval", "read"));
  if (!branch) return <AccessDenied title="Approvals" needs="No branch is open to you." />;
  const asked = (await searchParams).list;
  const list: Kind = typeof asked === "string" && Object.hasOwn(TABS, asked) ? (asked as Kind) : "waiting";
  const at = { branchId: branch.id, hospitalId: branch.hospitalId };
  const rows = await listApprovals(actor, branch.id, list);
  return (
    <>
      <PageHeader title="Approvals" description={`Concessions, dues, refunds and cancellations at ${branch.name}.`}><BillingNav actor={actor} /></PageHeader>
      <LiveRefresh topics={["approval"]} branch={branch.id} />
      <nav aria-label="Lists" className="flex flex-wrap gap-4 text-sm">
        {(Object.keys(TABS) as Kind[]).map((k) => <Link key={k} href={`/billing/approvals?list=${k}`} aria-current={k === list ? "page" : undefined} className={k === list ? "font-semibold" : "underline"}>{TABS[k].label}</Link>)}
      </nav>
      <Card>
        <CardHeader>
          <CardTitle>{TABS[list].label}</CardTitle>
          {list === "waiting" && <CardDescription>Nobody decides on their own request, and each role has a limit.</CardDescription>}
        </CardHeader>
        <CardContent>
          <ApprovalList rows={rows} zone={branch.timezone} mayDecide={permits(actor, "approval", "approve", at)} mayPay={permits(actor, "payment", "create", at)} label={TABS[list].label} empty={TABS[list].empty} />
        </CardContent>
      </Card>
    </>
  );
}

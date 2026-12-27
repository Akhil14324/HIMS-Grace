import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { BILLING_ROLES, BillingNav } from "@/modules/billing/components/nav";
import { rupees } from "@/modules/billing/money";
import { listDues } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Dues" };

export default async function DuesPage({ searchParams }: PageProps<"/billing/dues">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "billing", "read")) return <AccessDenied title="Dues" needs={BILLING_ROLES} />;
  const branch = await shownBranch(await branchesWith(actor, "billing", "read"));
  if (!branch) return <AccessDenied title="Dues" needs="No branch is open to you." />;
  const page = Math.max(1, Math.trunc(Number((await searchParams).page)) || 1);
  const dues = await listDues(actor, branch.id, page);
  return (
    <>
      <PageHeader title="Dues" description={`Patients who owe money on issued bills at ${branch.name}. The largest first.`}><BillingNav actor={actor} /></PageHeader>
      <LiveRefresh topics={["billing"]} branch={branch.id} />
      <Card>
        <CardContent className="flex flex-col gap-3">
          <Table aria-label="Dues">
            <TableHeader><TableRow><TableHead>Patient</TableHead><TableHead>Owes</TableHead><TableHead>Account</TableHead><TableHead>Last bill</TableHead><TableHead>Due approved by</TableHead></TableRow></TableHeader>
            <TableBody>
              {dues.rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="whitespace-normal"><Link className="underline" href={`/billing/accounts/${d.id}`}>{d.name}</Link></TableCell>
                  <TableCell className="font-medium tabular-nums">{rupees(d.owes)}</TableCell>
                  <TableCell>{d.number}{d.type === "INPATIENT" ? " · in-patient" : ""}</TableCell>
                  <TableCell>{d.billedAt ? dateTimeIn(d.billedAt, branch.timezone) : "—"}</TableCell>
                  <TableCell>{d.approvedBy ?? "—"}</TableCell>
                </TableRow>
              ))}
              {!dues.rows.length && <TableRow><TableCell colSpan={5} className="text-muted-foreground">Nobody owes anything.</TableCell></TableRow>}
            </TableBody>
          </Table>
          <nav aria-label="Pages" className="flex gap-4 text-sm">
            {page > 1 && <Link className="underline" href={`/billing/dues?page=${page - 1}`}>Earlier page</Link>}
            {dues.more && <Link className="underline" href={`/billing/dues?page=${page + 1}`}>Next page</Link>}
          </nav>
        </CardContent>
      </Card>
    </>
  );
}

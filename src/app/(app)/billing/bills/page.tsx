import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { isDate, localParts, timeIn } from "@/modules/appointments/policy";
import { BillingFinder } from "@/modules/billing/components/finder";
import { BILLING_ROLES, BillingNav } from "@/modules/billing/components/nav";
import { rupees } from "@/modules/billing/money";
import { listBills } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Bills" };

export default async function BillsPage({ searchParams }: PageProps<"/billing/bills">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "billing", "read")) return <AccessDenied title="Bills" needs={BILLING_ROLES} />;
  const branch = await shownBranch(await branchesWith(actor, "billing", "read"));
  if (!branch) return <AccessDenied title="Bills" needs="No branch is open to you." />;
  const today = localParts(new Date(), branch.timezone).date;
  const asked = (await searchParams).date;
  const date = typeof asked === "string" && isDate(asked) ? asked : today;
  const bills = await listBills(actor, branch, date);
  return (
    <>
      <PageHeader title="Bills" description={branch.name}><BillingNav actor={actor} /></PageHeader>
      <Card><CardContent><BillingFinder /></CardContent></Card>
      <Card>
        <CardHeader><CardTitle>{date === today ? "Bills of today" : `Bills of ${date}`}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form className="flex flex-wrap items-end gap-2" action="/billing/bills">
            <TextField label="Date" name="date" type="date" defaultValue={date} max={today} />
            <Button type="submit" size="sm" variant="outline">Show</Button>
          </form>
          <Table aria-label="Bills">
            <TableHeader><TableRow><TableHead>Bill</TableHead><TableHead>Time</TableHead><TableHead>Patient</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Print</TableHead></TableRow></TableHeader>
            <TableBody>
              {bills.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-mono">{b.number}</TableCell>
                  <TableCell>{timeIn(b.createdAt, branch.timezone)}</TableCell>
                  <TableCell className="whitespace-normal"><Link className="underline" href={`/billing/accounts/${b.account.id}`}>{b.name}</Link></TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(b.total)}{!b.credited.isZero() && <Badge variant="outline" className="ml-2">{rupees(b.credited)} credited</Badge>}</TableCell>
                  <TableCell><Link prefetch={false} className="underline" href={`/print/billing/bill/${b.id}`}>Print again</Link></TableCell>
                </TableRow>
              ))}
              {!bills.length && <TableRow><TableCell colSpan={5} className="text-muted-foreground">No bills on this day.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

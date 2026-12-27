import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { PharmacyFinder } from "@/modules/pharmacy/components/finder";
import { atCounter, NoPharmacy, PharmacyNav } from "@/modules/pharmacy/components/parts";
import { listSales, pharmacyDues } from "@/modules/pharmacy/service";
import { Empty, one, Pager, Section } from "@/modules/stores/components/parts";

export const metadata: Metadata = { title: "Pharmacy sales" };

export default async function SalesPage({ searchParams }: PageProps<"/pharmacy/sales">) {
  await requireUser();
  const { actor, branch, dispenses } = await atCounter();
  if (!dispenses) return <NoPharmacy title="Pharmacy sales" />;
  const [sales, dues] = await Promise.all([listSales(actor, branch.id, one((await searchParams).page)), pharmacyDues(actor, branch.id)]);
  return (
    <>
      <PageHeader title="Pharmacy sales" description={branch.name} />
      <PharmacyNav />
      <PharmacyFinder />
      {dues.length > 0 && <Section title={`Dues (${dues.length})`} note="Pharmacy bills on accounts that still owe. Collect them on the account."><ul className="divide-y">{dues.map((d) => <li key={d.accountId} className="flex flex-wrap gap-x-3 py-1.5"><Link className="underline" href={`/billing/accounts/${d.accountId}`}>{d.who}</Link><span className="text-muted-foreground">since {dateTimeIn(d.since, branch.timezone)}</span><span className="ml-auto">{rupees(d.owes)}</span></li>)}</ul></Section>}
      <Section title="Sales">
        {sales.rows.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Who</TableHead><TableHead>When</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Total</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{sales.rows.map((s) => <TableRow key={s.id}><TableCell><Link className="underline" href={`/pharmacy/sales/${s.id}`}>{s.number}</Link></TableCell><TableCell>{s.who}</TableCell><TableCell>{dateTimeIn(s.createdAt, branch.timezone)}</TableCell><TableCell className="text-right">{s.pharmacySaleLines.length}</TableCell><TableCell className="text-right">{rupees(s.total)}</TableCell><TableCell><span className="flex gap-1">{s.medicineRequest && <Badge variant="outline">Ward</Badge>}{s._count.saleReturns > 0 && <Badge variant="outline">Returned</Badge>}</span></TableCell></TableRow>)}</TableBody>
          </Table>
        ) : <Empty>No sale yet.</Empty>}
        <Pager page={sales.page} more={sales.more} href={(p) => `/pharmacy/sales?page=${p}`} />
      </Section>
    </>
  );
}

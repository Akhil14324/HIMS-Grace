import type { Metadata } from "next";
import Link from "next/link";

import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoBuying, one, Pager, Section, StoresNav } from "@/modules/stores/components/parts";
import { dateText } from "@/modules/stores/policy";
import { listReceipts, listVendors } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Goods received" };

export default async function ReceiptsPage({ searchParams }: PageProps<"/operations/stores/receipts">) {
  await requireUser();
  const { actor, branch, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Goods received" />;
  const asked = await searchParams, vendorId = one(asked.vendor) ?? "";
  const [receipts, vendors] = await Promise.all([listReceipts(actor, { branchId: branch.id, vendorId, page: one(asked.page) }), listVendors(actor, { all: true, hospitalId: branch.hospital.id })]);
  return (
    <>
      <PageHeader title="Goods received" description={branch.name}>{permits(actor, "stock", "create") && <Button asChild size="sm"><Link href="/operations/stores/receipts/new">Receive goods</Link></Button>}</PageHeader>
      <StoresNav actor={actor} />
      <form className="flex flex-wrap items-end gap-2"><SelectField label="Vendor" name="vendor" defaultValue={vendorId}><option value="">All</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</SelectField><Button type="submit" size="sm" variant="outline">Show</Button></form>
      <Section title="Deliveries">
        {receipts.rows.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Vendor</TableHead><TableHead>Invoice</TableHead><TableHead>Into</TableHead><TableHead>Received</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{receipts.rows.map((r) => (
              <TableRow key={r.id}><TableCell><Link className="underline" href={`/operations/stores/receipts/${r.id}`}>{r.number}</Link></TableCell><TableCell>{r.vendor.name}</TableCell><TableCell>{r.invoiceNumber}, {dateText(r.invoiceDate)}</TableCell><TableCell>{r.store.name}</TableCell><TableCell>{dateTimeIn(r.createdAt, branch.timezone)}</TableCell><TableCell className="text-right">{rupees(r.total)}</TableCell><TableCell>{r.cancelledAt ? <Badge variant="destructive">Cancelled</Badge> : r.cancelReason ? <Badge>Cancellation asked</Badge> : <Badge variant="secondary">Received</Badge>}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        ) : <Empty>Nothing received here yet.</Empty>}
        <Pager page={receipts.page} more={receipts.more} href={(p) => `/operations/stores/receipts?vendor=${vendorId}&page=${p}`} />
      </Section>
    </>
  );
}

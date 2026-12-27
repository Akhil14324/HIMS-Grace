import type { Metadata } from "next";
import Link from "next/link";

import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoBuying, one, Pager, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { dateText, ORDER_LABEL } from "@/modules/stores/policy";
import { listOrders } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Purchase orders" };

export default async function OrdersPage({ searchParams }: PageProps<"/operations/stores/orders">) {
  await requireUser();
  const { actor, branch, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Purchase orders" />;
  const asked = await searchParams, status = one(asked.status) ?? "", orders = await listOrders(actor, { branchId: branch.id, status, page: one(asked.page) });
  return (
    <>
      <PageHeader title="Purchase orders" description={branch.name}>{permits(actor, "stock", "create") && <Button asChild size="sm"><Link href="/operations/stores/orders/new">New order</Link></Button>}</PageHeader>
      <StoresNav actor={actor} />
      <form className="flex flex-wrap items-end gap-2"><SelectField label="Status" name="status" defaultValue={status}><option value="">All</option>{Object.entries(ORDER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField><Button type="submit" size="sm" variant="outline">Show</Button></form>
      <Section title="Orders">
        {orders.rows.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Vendor</TableHead><TableHead>For</TableHead><TableHead>Made</TableHead><TableHead>Expected</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{orders.rows.map((o) => (
              <TableRow key={o.id}><TableCell><Link className="underline" href={`/operations/stores/orders/${o.id}`}>{o.number}</Link></TableCell><TableCell>{o.vendor.name}</TableCell><TableCell>{o.store.name}</TableCell><TableCell>{dateTimeIn(o.createdAt, branch.timezone)}</TableCell><TableCell>{o.expectedOn && dateText(o.expectedOn)}</TableCell><TableCell className="text-right">{o.lines}</TableCell><TableCell className="text-right">{rupees(o.total)}</TableCell><TableCell><Status value={o.status} labels={ORDER_LABEL} /></TableCell></TableRow>
            ))}</TableBody>
          </Table>
        ) : <Empty>No order here yet.</Empty>}
        <Pager page={orders.page} more={orders.more} href={(p) => `/operations/stores/orders?status=${status}&page=${p}`} />
      </Section>
    </>
  );
}

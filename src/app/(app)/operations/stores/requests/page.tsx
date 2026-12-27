import type { Metadata } from "next";
import Link from "next/link";

import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoStores, one, Pager, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { REQUEST_LABEL } from "@/modules/stores/policy";
import { listRequests, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Stock requests" };

export default async function RequestsPage({ searchParams }: PageProps<"/operations/stores/requests">) {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees) return <NoStores title="Stock requests" />;
  const asked = await searchParams, open = one(asked.all) !== "1";
  const [requests, mine] = await Promise.all([listRequests(actor, { branchId: branch.id, open, page: one(asked.page) }), storesFor(actor, "ask", branch.id)]);
  return (
    <>
      <PageHeader title="Stock requests" description="A department asks another store for items">{mine.length > 0 && <Button asChild size="sm"><Link href="/operations/stores/requests/new">New request</Link></Button>}</PageHeader>
      <StoresNav actor={actor} />
      <LiveRefresh topics={["stock"]} branch={branch.id} />
      <nav aria-label="Which requests" className="flex gap-3 text-sm"><Link href="/operations/stores/requests" className={open ? "font-semibold" : "underline"}>Waiting</Link><Link href="/operations/stores/requests?all=1" className={open ? "underline" : "font-semibold"}>All</Link></nav>
      <Section title={open ? "Waiting" : "All requests"}>
        {requests.rows.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>For</TableHead><TableHead>From</TableHead><TableHead>Items</TableHead><TableHead>Asked</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{requests.rows.map((r) => <TableRow key={r.id}><TableCell><Link className="underline" href={`/operations/stores/requests/${r.id}`}>{r.number}</Link></TableCell><TableCell>{r.toStore.name}</TableCell><TableCell>{r.fromStore.name}</TableCell><TableCell>{r._count.stockRequestLines}</TableCell><TableCell>{dateTimeIn(r.createdAt, branch.timezone)}</TableCell><TableCell><Status value={r.status} labels={REQUEST_LABEL} /></TableCell></TableRow>)}</TableBody>
          </Table>
        ) : <Empty>{open ? "No request is waiting." : "No request yet."}</Empty>}
        <Pager page={requests.page} more={requests.more} href={(p) => `/operations/stores/requests?${open ? "" : "all=1&"}page=${p}`} />
      </Section>
    </>
  );
}

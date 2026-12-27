import type { Metadata } from "next";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { startCount } from "@/modules/stores/actions";
import { Empty, here, NoBuying, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { COUNT_LABEL } from "@/modules/stores/policy";
import { listCounts, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Stock counts" };

export default async function CountsPage() {
  await requireUser();
  const { actor, branch, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Stock counts" />;
  const [counts, stores] = await Promise.all([listCounts(actor, branch.id), permits(actor, "stock", "create") ? storesFor(actor, "create", branch.id) : []]);
  return (
    <>
      <PageHeader title="Stock counts" description="Count what is on the shelf. Differences change the stock after the Hospital Admin approves." />
      <StoresNav actor={actor} />
      {stores.length > 0 && <Section title="Start or go on counting"><ActionForm action={startCount} submit="Count"><SelectField label="Store" name="storeId">{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField></ActionForm></Section>}
      <Section title="Counts">
        {counts.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Store</TableHead><TableHead>Started</TableHead><TableHead>Batches</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{counts.map((c) => <TableRow key={c.id}><TableCell><Link className="underline" href={`/operations/stores/counts/${c.id}`}>{c.number}</Link></TableCell><TableCell>{c.store.name}</TableCell><TableCell>{dateTimeIn(c.createdAt, branch.timezone)}</TableCell><TableCell>{c._count.stockCountLines}</TableCell><TableCell><Status value={c.status} labels={COUNT_LABEL} /></TableCell></TableRow>)}</TableBody>
          </Table>
        ) : <Empty>No count yet.</Empty>}
      </Section>
    </>
  );
}

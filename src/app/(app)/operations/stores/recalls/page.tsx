import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { permits } from "@/modules/access/service";
import { sum } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoStores, Section, StoresNav } from "@/modules/stores/components/parts";
import { ItemFinder } from "@/modules/stores/components/item-finder";
import { amount, dateText, itemText } from "@/modules/stores/policy";
import { listRecalls } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Recalls" };

export default async function RecallsPage() {
  await requireUser();
  const { actor, sees } = await here();
  if (!sees) return <NoStores title="Recalls" />;
  const batches = await listRecalls(actor);
  return (
    <>
      <PageHeader title="Recalls" description="A recalled batch cannot be sold, issued or used anywhere" />
      <StoresNav actor={actor} />
      {permits(actor, "stock", "update") && <Section title="Recall a batch" note="Find the item, open the batch, and recall it there."><ItemFinder /></Section>}
      <Section title="Recalled batches">
        {batches.length ? <ul className="divide-y">{batches.map((b) => (
          <li key={b.id} className="flex flex-wrap gap-x-3 py-1.5"><Link className="underline" href={`/operations/stores/batches/${b.id}`}>{itemText(b.item)}, {b.batchNumber}</Link><span className="text-muted-foreground">{dateText(b.recalledAt!)}</span><span>{b.recallReason}</span><span className="ml-auto">{amount(sum(b.stockBalances.map((s) => s.quantity)))} {b.item.unit} still in your stores</span></li>
        ))}</ul> : <Empty>No batch is recalled.</Empty>}
      </Section>
    </>
  );
}

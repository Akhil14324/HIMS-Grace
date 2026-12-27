import type { Metadata } from "next";
import Link from "next/link";

import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoStores, one, Pager, Section, StoreChoice, StoresNav } from "@/modules/stores/components/parts";
import { ItemFinder } from "@/modules/stores/components/item-finder";
import { amount, expiryText, itemText } from "@/modules/stores/policy";
import { listCategories, stockNow, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Stock" };

export default async function StockPage({ searchParams }: PageProps<"/operations/stores/stock">) {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees) return <NoStores title="Stock" />;
  const asked = await searchParams, categoryId = one(asked.category) || undefined;
  const [stores, categories] = await Promise.all([storesFor(actor, "read", branch.id), listCategories(actor)]);
  const store = stores.find((s) => s.id === one(asked.store)) ?? stores[0];
  const stock = store ? await stockNow(actor, store.id, { categoryId, page: one(asked.page) }) : null;
  return (
    <>
      <PageHeader title="Stock" description={`What each store holds now at ${branch.name}`} />
      <StoresNav actor={actor} />
      {!stock ? <Empty>No store of this branch is open to you.</Empty> : (
        <>
          <StoreChoice stores={stores} value={store.id}>
            <SelectField label="Category" name="category" defaultValue={categoryId}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
          </StoreChoice>
          <ItemFinder storeId={store.id} />
          <Section title={store.name} note={`${stock.total} item${stock.total === 1 ? "" : "s"}${stock.value ? `. The whole store is worth ${rupees(stock.value)} at cost.` : ""}`}>
            {stock.rows.length ? (
              <Table>
                <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Held</TableHead><TableHead>Batches</TableHead><TableHead>First to expire</TableHead>{stock.value && <TableHead className="text-right">Value</TableHead>}</TableRow></TableHeader>
                <TableBody>{stock.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell><Link className="underline" href={`/operations/stores/items/${r.id}`}>{itemText(r)}</Link></TableCell>
                    <TableCell className="text-right">{amount(r.held)} {r.unit}{Number(r.unusable) > 0 && <Badge variant="destructive" className="ml-2">{amount(r.unusable)} not usable</Badge>}</TableCell>
                    <TableCell>{r.batches}</TableCell><TableCell>{expiryText(r.soonest)}</TableCell>{r.value && <TableCell className="text-right">{rupees(r.value)}</TableCell>}
                  </TableRow>
                ))}</TableBody>
              </Table>
            ) : <Empty>This store holds nothing{categoryId ? " in this category" : ""}.</Empty>}
            <Pager page={stock.page} more={stock.page < stock.pages} href={(p) => `/operations/stores/stock?store=${store.id}${categoryId ? `&category=${categoryId}` : ""}&page=${p}`} />
          </Section>
        </>
      )}
    </>
  );
}

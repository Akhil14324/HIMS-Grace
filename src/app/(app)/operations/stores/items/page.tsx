import type { Metadata } from "next";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/modules/identity/service";
import { addCategory, changeCategory } from "@/modules/stores/actions";
import { Empty, here, NoStores, one, Pager, Section, StoresNav } from "@/modules/stores/components/parts";
import { ItemFinder } from "@/modules/stores/components/item-finder";
import { amount, itemText, SCHEDULE_LABEL } from "@/modules/stores/policy";
import { listCategories, listItems, mayKeepLists } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Items" };

export default async function ItemsPage({ searchParams }: PageProps<"/operations/stores/items">) {
  await requireUser();
  const { actor, sees } = await here();
  if (!sees) return <NoStores title="Items" />;
  const asked = await searchParams, categoryId = one(asked.category) || undefined, off = one(asked.off) === "1";
  const [items, categories] = await Promise.all([listItems(actor, { categoryId, off, page: one(asked.page) }), listCategories(actor)]), keeps = mayKeepLists(actor);
  return (
    <>
      <PageHeader title="Items" description="Medicines and consumables, one list for every store">
        {keeps && <Button asChild size="sm"><Link href="/operations/stores/items/new">New item</Link></Button>}
      </PageHeader>
      <StoresNav actor={actor} />
      <ItemFinder />
      <form className="flex flex-wrap items-end gap-2">
        <SelectField label="Category" name="category" defaultValue={categoryId}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        <SelectField label="Status" name="off" defaultValue={off ? "1" : ""}><option value="">In use</option><option value="1">Switched off</option></SelectField>
        <Button type="submit" size="sm" variant="outline">Show</Button>
      </form>
      <Section title={`${items.total} item${items.total === 1 ? "" : "s"}`}>
        {items.rows.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Generic</TableHead><TableHead>Form</TableHead><TableHead>Category</TableHead><TableHead className="text-right">Tax</TableHead><TableHead className="text-right">Minimum</TableHead><TableHead>Care</TableHead></TableRow></TableHeader>
            <TableBody>{items.rows.map((i) => (
              <TableRow key={i.id}>
                <TableCell><Link className="underline" href={`/operations/stores/items/${i.id}`}>{itemText(i)}</Link> <span className="font-mono text-xs text-muted-foreground">{i.code}</span></TableCell>
                <TableCell>{i.genericName}</TableCell><TableCell>{i.form}</TableCell><TableCell>{i.category?.name}</TableCell><TableCell className="text-right">{amount(i.taxPercent)}%</TableCell><TableCell className="text-right">{amount(i.minimumQuantity)}</TableCell>
                <TableCell><span className="flex flex-wrap gap-1">{i.schedule !== "NONE" && <Badge variant="outline">{SCHEDULE_LABEL[i.schedule]}</Badge>}{i.isHighRisk && <Badge variant="destructive">High risk</Badge>}{i.keepCold && <Badge variant="outline">Keep cold</Badge>}</span></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        ) : <Empty>No item here yet.</Empty>}
        <Pager page={items.page} more={items.page < items.pages} href={(p) => `/operations/stores/items?${categoryId ? `category=${categoryId}&` : ""}${off ? "off=1&" : ""}page=${p}`} />
      </Section>
      {keeps && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Categories</summary>
          <div className="mt-3 flex flex-col gap-3">
            {categories.map((c) => (
              <ActionForm keep key={c.id} action={changeCategory} hidden={{ id: c.id, version: c.version }} submit="Save" variant="outline">
                <TextField label={`Name (${c._count.items} items)`} name="name" defaultValue={c.name} required maxLength={60} />
                <SelectField label="In use" name="isActive" defaultValue={String(c.isActive)}><option value="true">Yes</option><option value="false">Switched off</option></SelectField>
              </ActionForm>
            ))}
            <ActionForm action={addCategory} submit="Add category"><TextField label="New category" name="name" required maxLength={60} /></ActionForm>
          </div>
        </details>
      )}
    </>
  );
}

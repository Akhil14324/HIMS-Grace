import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, ItemForm, NoStores, one, Pager, Section, StoresNav } from "@/modules/stores/components/parts";
import { amount, dateText, expiryText, ITEM_FLAGS, itemText, MOVEMENT_LABEL, SCHEDULE_LABEL, today } from "@/modules/stores/policy";
import { getItem, itemHistory, itemPurchases, itemStock, listCategories, mayKeepLists } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Item" };

export default async function ItemPage({ params, searchParams }: PageProps<"/operations/stores/items/[id]">) {
  await requireUser();
  const { actor, sees, buys } = await here();
  if (!sees) return <NoStores title="Item" />;
  const { id } = await params, show = one((await searchParams).show), page = one((await searchParams).page);
  const item = await getItem(actor, id);
  if (!item) return <AccessDenied title="Item" needs="There is no such item." />;
  const keeps = mayKeepLists(actor), now = today();
  const [stock, history, purchases, categories] = await Promise.all([
    itemStock(actor, id), show === "history" ? itemHistory(actor, id, page) : null, show === "purchases" && buys ? itemPurchases(actor, id) : null, keeps ? listCategories(actor) : [],
  ]);
  return (
    <>
      <PageHeader title={itemText(item)} description={[item.code, item.genericName, item.form, item.category?.name, item.manufacturer].filter(Boolean).join(" · ")}>{!item.isActive && <Badge variant="outline">Switched off</Badge>}</PageHeader>
      <StoresNav actor={actor} />
      <p className="flex flex-wrap gap-2 text-sm">
        <span>Counted in {item.unit}, {item.packSize} to a pack. Tax {amount(item.taxPercent)}%. Minimum {amount(item.minimumQuantity)}.</span>
        {item.schedule !== "NONE" && <Badge variant="outline">{SCHEDULE_LABEL[item.schedule]}</Badge>}
        {ITEM_FLAGS.filter(([k]) => ["isHighRisk", "isLookAlike", "keepCold", "isRestricted", "isEmergencyStock"].includes(k) && item[k]).map(([k, label]) => <Badge key={k} variant="outline">{label}</Badge>)}
      </p>
      <Section title="In stock">
        {stock.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Store</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead><TableHead className="text-right">Held</TableHead><TableHead className="text-right">MRP</TableHead>{stock[0].value && <TableHead className="text-right">Value</TableHead>}</TableRow></TableHeader>
            <TableBody>{stock.map((s) => (
              <TableRow key={s.id}>
                <TableCell>{s.store.name} <span className="text-muted-foreground">{s.store.branch.name}</span></TableCell>
                <TableCell><Link className="underline" href={`/operations/stores/batches/${s.batchId}`}>{s.batch.batchNumber}</Link></TableCell>
                <TableCell>{expiryText(s.batch.expiry)} {s.batch.recalledAt ? <Badge variant="destructive">Recalled</Badge> : s.batch.expiry && s.batch.expiry < now && <Badge variant="destructive">Expired</Badge>}</TableCell>
                <TableCell className="text-right">{amount(s.quantity)}</TableCell><TableCell className="text-right">{rupees(s.batch.mrp)}</TableCell>{s.value && <TableCell className="text-right">{rupees(s.value)}</TableCell>}
              </TableRow>
            ))}</TableBody>
          </Table>
        ) : <Empty>None in the stores open to you.</Empty>}
      </Section>
      <nav aria-label="More about this item" className="flex gap-4 text-sm">
        <Link scroll={false} className={show === "history" ? "font-semibold" : "underline"} href={`/operations/stores/items/${id}?show=history`}>Movements</Link>
        {buys && <Link scroll={false} className={show === "purchases" ? "font-semibold" : "underline"} href={`/operations/stores/items/${id}?show=purchases`}>Past purchases</Link>}
      </nav>
      {history && (
        <Section title="Movements" note="Newest first. Nothing here can be changed.">
          {history.rows.length ? (
            <Table>
              <TableHeader><TableRow><TableHead>When</TableHead><TableHead>What</TableHead><TableHead>Store</TableHead><TableHead>Batch</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead>By</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
              <TableBody>{history.rows.map((m) => (
                <TableRow key={m.id}><TableCell>{dateTimeIn(m.createdAt, m.store.branch.timezone)}</TableCell><TableCell>{MOVEMENT_LABEL[m.kind]}</TableCell><TableCell>{m.store.name}</TableCell><TableCell>{m.batch.batchNumber}</TableCell><TableCell className="text-right">{Number(m.quantity) > 0 ? "+" : ""}{amount(m.quantity)}</TableCell><TableCell>{m.by}</TableCell><TableCell className="whitespace-normal">{m.reason}</TableCell></TableRow>
              ))}</TableBody>
            </Table>
          ) : <Empty>No movement yet.</Empty>}
          <Pager page={history.page} more={history.more} href={(p) => `/operations/stores/items/${id}?show=history&page=${p}`} />
        </Section>
      )}
      {purchases && (
        <Section title="Past purchases" note="The last 20 deliveries. The unit cost counts discount, tax and free goods.">
          {purchases.length ? (
            <Table>
              <TableHeader><TableRow><TableHead>Invoice date</TableHead><TableHead>Vendor</TableHead><TableHead>Receipt</TableHead><TableHead>Batch</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="text-right">Unit cost</TableHead></TableRow></TableHeader>
              <TableBody>{purchases.map((p) => (
                <TableRow key={p.id}><TableCell>{dateText(p.receipt.invoiceDate)}</TableCell><TableCell>{p.receipt.vendor.name}</TableCell><TableCell><Link className="underline" href={`/operations/stores/receipts/${p.receipt.id}`}>{p.receipt.number}</Link></TableCell><TableCell>{p.batch.batchNumber}</TableCell><TableCell className="text-right">{amount(p.quantity)}{Number(p.freeQuantity) > 0 && ` + ${amount(p.freeQuantity)} free`}</TableCell><TableCell className="text-right">{rupees(p.price)}</TableCell><TableCell className="text-right">{rupees(p.batch.unitCost)}</TableCell></TableRow>
              ))}</TableBody>
            </Table>
          ) : <Empty>Never bought through this system.</Empty>}
        </Section>
      )}
      {keeps && <details className="text-sm"><summary className="cursor-pointer font-medium">Change this item</summary><div className="mt-3"><ItemForm key={item.version} item={JSON.parse(JSON.stringify(item))} categories={categories} /></div></details>}
    </>
  );
}

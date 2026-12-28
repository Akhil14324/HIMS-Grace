import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Links } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { Empty, here, NoStores, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { ItemFinder } from "@/modules/stores/components/item-finder";
import { amount, COUNT_LABEL, expiryText, itemText, REQUEST_LABEL, today } from "@/modules/stores/policy";
import { needsAction } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Hospital Operations" };

export default async function OperationsPage() {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees && branch) {
    if (permits(actor, "staff", "read")) redirect("/operations/staff");
    if (permits(actor, "quality", "read")) redirect("/operations/quality");
  }
  if (!sees) return <NoStores title="Hospital Operations" />;
  const work = await needsAction(actor, branch.id), now = today();
  const approvals = work.orders.length + work.cancellations.length;
  return (
    <>
      <PageHeader title="Hospital Operations: stores" description={`What needs action at ${branch.name}`}><Links label="Operations" links={[permits(actor, "staff", "read") && ["/operations/staff", "Staff"], permits(actor, "quality", "read") && ["/operations/quality", "Quality"]]} /></PageHeader>
      <StoresNav actor={actor} />
      <LiveRefresh topics={["stock"]} branch={branch.id} />
      <ItemFinder />
      {!work.stores.length && <Empty>No store of this branch is open to you.</Empty>}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section title={`Requests to issue (${work.requests.length})`} note="Departments waiting for items.">
          {work.requests.length ? (
            <ul className="divide-y">{work.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5"><Link className="underline" href={`/operations/stores/requests/${r.id}`}>{r.number}</Link><span>{r.toStore.name} asks {r.fromStore.name}</span><Status value={r.status} labels={REQUEST_LABEL} /></li>
            ))}</ul>
          ) : <Empty>Nothing is waiting.</Empty>}
        </Section>
        {work.buys && (
          <Section title={`${work.approves ? "To approve" : "Waiting for approval"} (${approvals + work.counts.filter((c) => c.status === "SUBMITTED").length})`} note="Orders, cancelled deliveries and stock counts.">
            {approvals || work.counts.length ? (
              <ul className="divide-y">
                {work.orders.map((o) => <li key={o.id} className="flex flex-wrap gap-x-3 py-1.5"><Link className="underline" href={`/operations/stores/orders/${o.id}`}>{o.number}</Link><span>Order to {o.vendor.name}</span></li>)}
                {work.cancellations.map((r) => <li key={r.id} className="flex flex-wrap gap-x-3 py-1.5"><Link className="underline" href={`/operations/stores/receipts/${r.id}`}>{r.number}</Link><span>Cancel the delivery from {r.vendor.name}</span></li>)}
                {work.counts.map((c) => <li key={c.id} className="flex flex-wrap gap-x-3 py-1.5"><Link className="underline" href={`/operations/stores/counts/${c.id}`}>{c.number}</Link><span>Count of {c.store.name}</span><Status value={c.status} labels={COUNT_LABEL} /></li>)}
              </ul>
            ) : <Empty>Nothing is waiting.</Empty>}
          </Section>
        )}
        {work.buys && (
          <Section title={`Below the minimum (${work.lowTotal})`} note="Usable stock of the whole branch.">
            {work.low.length ? (
              <ul className="divide-y">{work.low.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 py-1.5"><Link className="underline" href={`/operations/stores/items/${l.id}`}>{l.name}</Link><span className="ml-auto">{amount(l.held)} of {amount(l.minimum)} {l.unit}</span>{Number(l.held) === 0 && <Badge variant="destructive">None left</Badge>}</li>
              ))}</ul>
            ) : <Empty>Every item is above its minimum.</Empty>}
            {work.lowTotal > work.low.length && <Empty>The {work.low.length} lowest are shown.</Empty>}
          </Section>
        )}
        <Section title={`Expiring or recalled (${work.soonTotal})`} note="Give out first, send back, or move to the store that is not for sale.">
          {work.soon.length ? (
            <ul className="divide-y">{work.soon.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 py-1.5">
                <Link className="underline" href={`/operations/stores/batches/${s.batchId}`}>{itemText(s.batch.item)}</Link><span className="text-muted-foreground">{s.batch.batchNumber} · {s.store.name}</span>
                <span className="ml-auto">{amount(s.quantity)} {s.batch.item.unit} · {expiryText(s.batch.expiry)}</span>
                {s.batch.recalledAt ? <Badge variant="destructive">Recalled</Badge> : s.batch.expiry! < now ? <Badge variant="destructive">Expired</Badge> : <Badge variant="outline">Soon</Badge>}
              </li>
            ))}</ul>
          ) : <Empty>Nothing expires soon.</Empty>}
        </Section>
      </div>
    </>
  );
}

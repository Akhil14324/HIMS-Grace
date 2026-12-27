import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/stores/actions";
import { Empty, here, NoStores, one, Section, StoresNav } from "@/modules/stores/components/parts";
import { amount, expiryText, itemText } from "@/modules/stores/policy";
import { getBatch } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Batch" };

export default async function BatchPage({ params, searchParams }: PageProps<"/operations/stores/batches/[id]">) {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees) return <NoStores title="Batch" />;
  const { id } = await params, people = one((await searchParams).people) === "1", batch = await getBatch(actor, id, people);
  if (!batch) return <AccessDenied title="Batch" needs="There is no such batch." />;
  const hidden = batch.people ? batch.sales - batch.people.length : 0;
  return (
    <>
      <PageHeader title={`${itemText(batch.item)}, batch ${batch.batchNumber}`} description={`Expiry ${expiryText(batch.expiry)} · MRP ${rupees(batch.mrp)}${batch.unitCost ? ` · cost ${rupees(batch.unitCost)}` : ""} for one ${batch.item.unit}`}>{batch.recalledAt && <Badge variant="destructive">Recalled</Badge>}</PageHeader>
      <StoresNav actor={actor} />
      <Link className="text-sm underline" href={`/operations/stores/items/${batch.itemId}`}>All batches of this item</Link>
      {batch.recalledAt && <p className="text-sm">Recalled on {dateTimeIn(batch.recalledAt, branch.timezone)}: {batch.recallReason}</p>}
      <Section title="Where it is">{batch.balances.length ? <ul className="divide-y">{batch.balances.map((b) => <li key={b.id} className="flex flex-wrap gap-x-3 py-1"><span>{b.store.name}, {b.store.branch.name}</span><span className="ml-auto">{amount(b.quantity)} {batch.item.unit}</span></li>)}</ul> : <Empty>None in the stores open to you.</Empty>}</Section>
      <Section title={`Given out ${batch.sales} time${batch.sales === 1 ? "" : "s"} in your branches`}>
        {batch.people ? batch.people.length ? (
          <Table>
            <TableHeader><TableRow><TableHead>Who</TableHead><TableHead>Mobile</TableHead><TableHead>When</TableHead><TableHead>Sale</TableHead><TableHead className="text-right">Kept</TableHead></TableRow></TableHeader>
            <TableBody>{batch.people.map((p, i) => <TableRow key={i}><TableCell>{p.name}</TableCell><TableCell>{p.contact}</TableCell><TableCell>{dateTimeIn(p.at, branch.timezone)}</TableCell><TableCell>{permits(actor, "dispensing", "read") ? <Link className="underline" href={`/pharmacy/sales/${p.saleId}`}>{p.number}</Link> : p.number}</TableCell><TableCell className="text-right">{amount(p.quantity)}</TableCell></TableRow>)}</TableBody>
          </Table>
        ) : <Empty>Nobody you may open.</Empty>
          : batch.sales > 0 && (permits(actor, "patient", "read") ? <Link className="underline" href={`/operations/stores/batches/${id}?people=1`}>Show who received it</Link> : <Empty>The Pharmacist and the Hospital Admin can see who received it.</Empty>)}
        {hidden > 0 && <Empty>{hidden} more are patients your role does not open. The Hospital Admin sees everyone.</Empty>}
      </Section>
      {!batch.recalledAt && permits(actor, "stock", "update") && <details className="text-sm"><summary className="cursor-pointer font-medium">Recall this batch</summary><div className="mt-2"><ActionForm action={actions.recallBatch} hidden={{ id }} submit="Recall everywhere"><TextField label="Reason, such as the maker's notice" name="reason" required maxLength={300} className="w-72" /></ActionForm></div></details>}
      {batch.recalledAt && permits(actor, "stock", "approve") && <details className="text-sm"><summary className="cursor-pointer font-medium">Recalled by mistake</summary><div className="mt-2"><ActionForm action={actions.endRecall} hidden={{ id }} submit="End the recall" variant="outline" /></div></details>}
    </>
  );
}

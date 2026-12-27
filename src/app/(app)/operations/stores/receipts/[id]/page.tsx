import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/stores/actions";
import { Decide, here, NoBuying, one, Saved, Section, StoresNav } from "@/modules/stores/components/parts";
import { amount, dateText, expiryText, itemText } from "@/modules/stores/policy";
import { getReceipt } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Goods received" };

export default async function ReceiptPage({ params, searchParams }: PageProps<"/operations/stores/receipts/[id]">) {
  await requireUser();
  const { actor, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Goods received" />;
  const { id } = await params;
  const receipt = await getReceipt(actor, id).catch((e) => { if (e instanceof Invalid || e instanceof Refused) return null; throw e; });
  if (!receipt) return <AccessDenied title="Goods received" needs="This delivery does not exist, or it is of a store that is not open to you." />;
  const zone = receipt.store.branch.timezone, asked = !receipt.cancelledAt && receipt.cancelReason;
  return (
    <>
      <PageHeader title={`Delivery ${receipt.number}`} description={`${receipt.vendor.name} · invoice ${receipt.invoiceNumber} of ${dateText(receipt.invoiceDate)} · into ${receipt.store.name}`}>
        {receipt.cancelledAt ? <Badge variant="destructive">Cancelled</Badge> : asked ? <Badge>Cancellation asked</Badge> : <Badge variant="secondary">Received</Badge>}
      </PageHeader>
      <StoresNav actor={actor} />
      {one((await searchParams).saved) && !receipt.cancelReason && <Saved>Saved. The stock has gone up. <Link className="underline" href="/operations/stores/receipts/new">Receive another delivery</Link></Saved>}
      <p className="text-sm text-muted-foreground">Entered by {receipt.by ?? "—"} on {dateTimeIn(receipt.createdAt, zone)}.{receipt.order && <> For order <Link className="underline" href={`/operations/stores/orders/${receipt.order.id}`}>{receipt.order.number}</Link>.</>}{receipt.cancelReason && <span className="text-foreground"> Reason to cancel: {receipt.cancelReason}</span>}</p>
      {asked && permits(actor, "stock", "approve") && receipt.updatedById !== actor.userId && <Section title="Cancel this delivery?" note="The stock goes down again, if all of it is still in the store."><Decide action={actions.decideReceiptCancel} id={id} version={receipt.version} yes="Cancel delivery" no="Keep it" needsReason={false} /></Section>}
      <Section title="Items" note={`Invoice total ${rupees(receipt.total)}, tax included`}>
        <Table>
          <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Free</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="text-right">Disc.</TableHead><TableHead className="text-right">Tax</TableHead><TableHead className="text-right">MRP</TableHead><TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
          <TableBody>{receipt.lines.map((l) => (
            <TableRow key={l.id}><TableCell>{itemText(l.item)}</TableCell><TableCell><Link className="underline" href={`/operations/stores/batches/${l.batchId}`}>{l.batch.batchNumber}</Link></TableCell><TableCell>{expiryText(l.batch.expiry)}</TableCell><TableCell className="text-right">{amount(l.quantity)} {l.item.unit}</TableCell><TableCell className="text-right">{amount(l.freeQuantity)}</TableCell><TableCell className="text-right">{rupees(l.price)}</TableCell><TableCell className="text-right">{amount(l.discountPercent)}%</TableCell><TableCell className="text-right">{amount(l.taxPercent)}%</TableCell><TableCell className="text-right">{rupees(l.mrp)}</TableCell><TableCell className="text-right">{rupees(l.unitCost)}</TableCell><TableCell className="text-right">{rupees(l.total)}</TableCell></TableRow>
          ))}</TableBody>
        </Table>
      </Section>
      {!receipt.cancelReason && permits(actor, "stock", "update") && (
        <details className="text-sm"><summary className="cursor-pointer font-medium">This delivery was entered wrongly</summary>
          <p className="my-2 text-muted-foreground">Ask to cancel it, then enter it again. The Hospital Admin approves.</p>
          <ActionForm action={actions.askReceiptCancel} hidden={{ id, version: receipt.version }} submit="Ask to cancel" variant="outline"><TextField label="What is wrong" name="reason" required maxLength={300} /></ActionForm>
        </details>
      )}
    </>
  );
}

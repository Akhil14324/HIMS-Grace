import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/stores/actions";
import { LinesForm } from "@/modules/stores/components/lines-form";
import { Decide, here, NoBuying, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { amount, dateText, itemText, ORDER_LABEL } from "@/modules/stores/policy";
import { getOrder, listVendors } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Purchase order" };

export default async function OrderPage({ params }: PageProps<"/operations/stores/orders/[id]">) {
  await requireUser();
  const { actor, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Purchase order" />;
  const { id } = await params;
  const order = await getOrder(actor, id).catch((error) => { if (error instanceof Invalid || error instanceof Refused) return null; throw error; });
  if (!order) return <AccessDenied title="Purchase order" needs="This order does not exist, or it is of a store that is not open to you." />;
  const zone = order.store.branch.timezone, changes = permits(actor, "stock", "update"), decides = permits(actor, "stock", "approve") && order.createdById !== actor.userId && order.updatedById !== actor.userId;
  const vendors = order.status === "DRAFT" && changes ? await listVendors(actor, { hospitalId: order.store.branch.hospitalId }) : [];
  return (
    <>
      <PageHeader title={`Order ${order.number}`} description={`${order.vendor.name} · for ${order.store.name}`}>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Status value={order.status} labels={ORDER_LABEL} />
          <Link prefetch={false} className="underline" href={`/print/stores/orders/${id}`}>Print</Link>
          {order.status === "APPROVED" && changes && <Button asChild size="sm"><Link href={`/operations/stores/receipts/new?order=${id}`}>Receive goods</Link></Button>}
        </div>
      </PageHeader>
      <StoresNav actor={actor} />
      <p className="text-sm text-muted-foreground">
        Made by {order.by ?? "—"} on {dateTimeIn(order.createdAt, zone)}.{order.expectedOn && ` Wanted by ${dateText(order.expectedOn)}.`}{order.approvedAt && ` Approved by ${order.approvedBy} on ${dateTimeIn(order.approvedAt, zone)}.`}
        {order.cancelReason && <span className="text-foreground"> {order.status === "DRAFT" ? "Sent back" : order.status === "CANCELLED" ? "Cancelled" : "Closed"}: {order.cancelReason}</span>}
      </p>
      {order.status === "SUBMITTED" && decides && <Section title="Your decision"><Decide action={actions.decideOrder} id={id} version={order.version} no="Send back" /></Section>}
      {order.status === "DRAFT" && changes ? (
        <Section title="Change the draft">
          <LinesForm
            key={order.version} action={actions.saveOrder} submit="Send for approval" draft="Save draft" total="order" hidden={{ id, version: order.version }}
            columns={[{ name: "quantity", label: "Quantity", number: true }, { name: "price", label: "Price ₹", number: true, from: "price" }]}
            initial={order.lines.map((l) => ({ itemId: l.itemId, name: itemText(l.item), unit: l.item.unit, values: { quantity: String(l.quantity), price: String(l.price) } }))}
          >
            <SelectField label="Vendor" name="vendorId" defaultValue={order.vendorId}>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</SelectField>
            <TextField label="Wanted by" name="expectedOn" type="date" className="w-40" defaultValue={order.expectedOn?.toISOString().slice(0, 10)} />
          </LinesForm>
        </Section>
      ) : (
        <Section title="Items" note={`Total ${rupees(order.total)} before tax`}>
          <Table>
            <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Ordered</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
            <TableBody>{order.lines.map((l) => <TableRow key={l.id}><TableCell>{itemText(l.item)}</TableCell><TableCell className="text-right">{amount(l.quantity)} {l.item.unit}</TableCell><TableCell className="text-right">{amount(l.received)}</TableCell><TableCell className="text-right">{rupees(l.price)}</TableCell><TableCell className="text-right">{rupees(l.amount)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Section>
      )}
      {order.goodsReceipts.length > 0 && <Section title="Deliveries"><ul className="divide-y">{order.goodsReceipts.map((r) => <li key={r.id} className="flex flex-wrap gap-x-3 py-1"><Link className="underline" href={`/operations/stores/receipts/${r.id}`}>{r.number}</Link><span>{dateTimeIn(r.createdAt, zone)}</span><span>{rupees(r.total)}</span>{r.cancelledAt && <span>Cancelled</span>}</li>)}</ul></Section>}
      {changes && ["DRAFT", "SUBMITTED", "APPROVED"].includes(order.status) && (
        <details className="text-sm"><summary className="cursor-pointer font-medium">{order.goodsReceipts.some((r) => !r.cancelledAt) ? "Nothing more will come" : "Cancel this order"}</summary>
          <div className="mt-2"><ActionForm action={actions.cancelOrder} hidden={{ id, version: order.version }} submit={order.goodsReceipts.some((r) => !r.cancelledAt) ? "Close order" : "Cancel order"} variant="outline"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></div>
        </details>
      )}
    </>
  );
}

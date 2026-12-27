import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { receiveGoods } from "@/modules/stores/actions";
import { LinesForm, type Column } from "@/modules/stores/components/lines-form";
import { Empty, here, one, Section, StoresNav } from "@/modules/stores/components/parts";
import { itemText, today } from "@/modules/stores/policy";
import { getOrder, listOrders, listVendors, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Receive goods" };

const COLUMNS: Column[] = [
  { name: "batchNumber", label: "Batch", width: "w-28" }, { name: "expiry", label: "Expiry", width: "w-24", placeholder: "08/2027", optional: true }, { name: "quantity", label: "Received", number: true }, { name: "free", label: "Free", number: true, width: "w-16", start: "0" },
  { name: "price", label: "Price ₹", number: true, from: "price" }, { name: "discount", label: "Disc. %", number: true, width: "w-16", start: "0" }, { name: "tax", label: "Tax %", number: true, width: "w-16", from: "taxPercent" }, { name: "mrp", label: "MRP ₹", number: true, from: "mrp" },
];

export default async function NewReceiptPage({ searchParams }: PageProps<"/operations/stores/receipts/new">) {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees || !permits(actor, "stock", "create")) return <AccessDenied title="Receive goods" needs="Goods are received by the Store Keeper and Pharmacist." />;
  const asked = one((await searchParams).order);
  const order = asked ? await getOrder(actor, asked).catch((e) => { if (e instanceof Invalid || e instanceof Refused) return null; throw e; }) : null;
  if (asked && order?.status !== "APPROVED") return <AccessDenied title="Receive goods" needs="That order is not waiting for goods." />;
  const [stores, vendors, open] = await Promise.all([storesFor(actor, "create", branch.id), listVendors(actor, { hospitalId: branch.hospital.id }), order ? null : listOrders(actor, { branchId: branch.id, status: "APPROVED" })]);
  return (
    <>
      <PageHeader title="Receive goods" description={order ? `Order ${order.number}, filled in from what was ordered` : "Without an order, or choose one below"} />
      <StoresNav actor={actor} />
      {open && open.rows.length > 0 && <Section title="Orders waiting for goods"><ul className="divide-y">{open.rows.slice(0, 10).map((o) => <li key={o.id} className="flex flex-wrap gap-x-3 py-1"><Link className="underline" href={`/operations/stores/receipts/new?order=${o.id}`}>{o.number}</Link><span>{o.vendor.name}</span><span className="text-muted-foreground">{o.lines} items for {o.store.name}</span></li>)}</ul></Section>}
      <Section title="Delivery" note="Quantities, prices and MRP are for one unit, such as one tablet. The stock goes up when you save.">
        {!vendors.length || !stores.length ? <Empty>Add a vendor first.</Empty> : (
          <LinesForm
            key={order?.id ?? "none"} action={receiveGoods} submit="Receive" total="receipt" columns={COLUMNS}
            hidden={{ requestKey: randomUUID(), orderId: order?.id ?? "", ...(order ? { storeId: order.storeId, vendorId: order.vendorId } : {}) }}
            initial={order?.lines.filter((l) => l.quantity.gt(l.received)).map((l) => ({ itemId: l.itemId, name: itemText(l.item), unit: l.item.unit, values: { batchNumber: "", expiry: "", quantity: String(l.quantity.minus(l.received)), free: "0", price: String(l.price), discount: "0", tax: String(l.item.taxPercent), mrp: "" } }))}
          >
            {order ? <p className="text-sm">{order.vendor.name}, into {order.store.name}</p> : (
              <>
                <SelectField label="Into store" name="storeId">{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
                <SelectField label="Vendor" name="vendorId">{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</SelectField>
              </>
            )}
            <TextField label="Invoice number" name="invoiceNumber" required maxLength={40} className="w-40" />
            <TextField label="Invoice date" name="invoiceDate" type="date" required max={today().toISOString().slice(0, 10)} className="w-40" />
          </LinesForm>
        )}
      </Section>
    </>
  );
}

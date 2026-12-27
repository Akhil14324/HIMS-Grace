import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { returnToVendor } from "@/modules/stores/actions";
import { LinesForm } from "@/modules/stores/components/lines-form";
import { Empty, here, NoBuying, one, Saved, Section, StoreChoice, StoresNav } from "@/modules/stores/components/parts";
import { amount, itemText } from "@/modules/stores/policy";
import { listVendorReturns, listVendors, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Vendor returns" };

export default async function VendorReturnsPage({ searchParams }: PageProps<"/operations/stores/vendor-returns">) {
  await requireUser();
  const { actor, branch, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Vendor returns" />;
  const asked = await searchParams, changes = permits(actor, "stock", "update");
  const [rows, stores, vendors] = await Promise.all([listVendorReturns(actor, branch.id), changes ? storesFor(actor, "update", branch.id) : [], listVendors(actor, { hospitalId: branch.hospital.id })]);
  const store = stores.find((s) => s.id === one(asked.store)) ?? stores[0];
  return (
    <>
      <PageHeader title="Vendor returns" description={branch.name} />
      <StoresNav actor={actor} />
      {one(asked.saved) && <Saved>Saved. The stock has gone down and the credit is worked out at cost.</Saved>}
      {store && vendors.length > 0 && (
        <>
          <StoreChoice stores={stores} value={store.id} label="From" />
          <Section title={`Send back from ${store.name}`}>
            <LinesForm key={store.id} action={returnToVendor} submit="Send back" storeId={store.id} batches="all" hidden={{ requestKey: randomUUID(), storeId: store.id }} columns={[{ name: "quantity", label: "Quantity", number: true }]}>
              <SelectField label="Vendor" name="vendorId">{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</SelectField>
              <TextField label="Reason" name="reason" required maxLength={300} className="w-64" />
            </LinesForm>
          </Section>
        </>
      )}
      <Section title="Sent back">
        {rows.length ? <ul className="divide-y">{rows.map((r) => (
          <li key={r.id} className="py-2"><div className="flex flex-wrap gap-x-3"><span className="font-medium">{r.number}</span><span>{r.vendor.name}</span><span className="text-muted-foreground">{r.store.name} · {dateTimeIn(r.createdAt, branch.timezone)}</span><span className="ml-auto">{rupees(r.total)}</span></div>
            <p>{r.vendorReturnLines.map((l) => `${itemText(l.batch.item)}, ${l.batch.batchNumber}: ${amount(l.quantity)} ${l.batch.item.unit}`).join("; ")}. {r.reason}</p></li>
        ))}</ul> : <Empty>Nothing was sent back yet.</Empty>}
      </Section>
    </>
  );
}

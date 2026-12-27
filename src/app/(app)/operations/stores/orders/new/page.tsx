import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { saveOrder } from "@/modules/stores/actions";
import { LinesForm } from "@/modules/stores/components/lines-form";
import { Empty, here, Section, StoresNav } from "@/modules/stores/components/parts";
import { listVendors, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "New purchase order" };

export default async function NewOrderPage() {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees || !permits(actor, "stock", "create")) return <AccessDenied title="New purchase order" needs="Orders are made by the Store Keeper and Pharmacist." />;
  const [stores, vendors] = await Promise.all([storesFor(actor, "create", branch.id), listVendors(actor, { hospitalId: branch.hospital.id })]);
  return (
    <>
      <PageHeader title="New purchase order" description="It goes to the Hospital Admin for approval." />
      <StoresNav actor={actor} />
      <Section title="Order" note="Quantities and prices are for one unit, before tax.">
        {!vendors.length || !stores.length ? <Empty>Add a vendor first.</Empty> : (
          <LinesForm action={saveOrder} submit="Send for approval" draft="Save as draft" total="order" hidden={{ requestKey: randomUUID() }} columns={[{ name: "quantity", label: "Quantity", number: true }, { name: "price", label: "Price ₹", number: true, from: "price" }]}>
            <SelectField label="For store" name="storeId">{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
            <SelectField label="Vendor" name="vendorId">{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</SelectField>
            <TextField label="Wanted by" name="expectedOn" type="date" className="w-40" />
          </LinesForm>
        )}
      </Section>
    </>
  );
}
